import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  shell,
  type IpcMainInvokeEvent,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { isAbort, listModels, testConnection } from './llm';
import { runAnalysis } from './analyze';
import {
  cancelDownload,
  downloadModel,
  getStatus as getLocalModelStatus,
  removeModel,
} from './localModel';
import {
  addHistory,
  clearHistory,
  loadHistory,
  loadSettings,
  removeHistory,
  saveSettings,
} from './store';
import type {
  AnalyzeEvent,
  AnalyzeRequest,
  AppSettings,
  HistoryEntry,
  LlmConfig,
  ModelsResult,
  TestResult,
  ThemeMode,
} from '../shared/types';

const TITLEBAR_HEIGHT = 44;
const isMac = process.platform === 'darwin';

let mainWindow: BrowserWindow | null = null;
const running = new Map<string, AbortController>();

/* -------------------------------------------------------------------------- */
/*                                   主题                                     */
/* -------------------------------------------------------------------------- */

function resolveTheme(mode: ThemeMode): 'light' | 'dark' {
  if (mode === 'system') return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  return mode;
}

function applyWindowTheme(window: BrowserWindow | null, mode: ThemeMode): void {
  if (!window || window.isDestroyed()) return;
  nativeTheme.themeSource = mode;
  const theme = resolveTheme(mode);
  const colors =
    theme === 'dark'
      ? { color: '#14161b', symbolColor: '#e6e8ec' }
      : { color: '#ffffff', symbolColor: '#1b1f27' };
  if (!isMac && typeof window.setTitleBarOverlay === 'function') {
    try {
      window.setTitleBarOverlay({ ...colors, height: TITLEBAR_HEIGHT });
    } catch {
      /* 部分平台不支持，忽略 */
    }
  }
  window.setBackgroundColor(theme === 'dark' ? '#0f1115' : '#f5f6f8');
}

/* -------------------------------------------------------------------------- */
/*                                   窗口                                     */
/* -------------------------------------------------------------------------- */

function createWindow(): void {
  const settings = loadSettings();
  const theme = resolveTheme(settings.theme);
  nativeTheme.themeSource = settings.theme;

  const iconPath = path.join(__dirname, '../../build/icon.png');
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 980,
    minHeight: 660,
    show: false,
    title: 'PromptLens',
    backgroundColor: theme === 'dark' ? '#0f1115' : '#f5f6f8',
    ...(app.isPackaged ? {} : fs.existsSync(iconPath) ? { icon: iconPath } : {}),
    ...(isMac
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 13 } }
      : process.platform === 'win32'
        ? {
            titleBarStyle: 'hidden' as const,
            titleBarOverlay: {
              color: theme === 'dark' ? '#14161b' : '#ffffff',
              symbolColor: theme === 'dark' ? '#e6e8ec' : '#1b1f27',
              height: TITLEBAR_HEIGHT,
            },
          }
        : {}),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void mainWindow.loadURL(devUrl);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../../dist/index.html'));
  }

  mainWindow.once('ready-to-show', () => mainWindow?.show());

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = devUrl ? url.startsWith(devUrl) : url.startsWith('file://');
    if (!allowed) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') {
      mainWindow?.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

/* -------------------------------------------------------------------------- */
/*                                   IPC                                      */
/* -------------------------------------------------------------------------- */

function senderWindow(event: IpcMainInvokeEvent): BrowserWindow | null {
  return BrowserWindow.fromWebContents(event.sender);
}

function registerIpc(): void {
  ipcMain.handle('settings:get', () => loadSettings());

  ipcMain.handle('settings:set', (event, patch: Partial<AppSettings>) => {
    const next = saveSettings(patch);
    if (patch.theme) applyWindowTheme(senderWindow(event), next.theme);
    return next;
  });

  ipcMain.handle('theme:set', (event, mode: ThemeMode) => {
    const next = saveSettings({ theme: mode });
    applyWindowTheme(senderWindow(event), next.theme);
    return next.theme;
  });

  ipcMain.handle('llm:test', async (_event, config: LlmConfig): Promise<TestResult> => {
    const started = Date.now();
    try {
      const model = await testConnection(config);
      return { ok: true, message: `连接成功（${model}）`, ms: Date.now() - started };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, message, ms: Date.now() - started };
    }
  });

  ipcMain.handle('llm:models', async (_event, config: LlmConfig): Promise<ModelsResult> => {
    try {
      return { ok: true, models: await listModels(config) };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, models: [], message };
    }
  });

  ipcMain.handle('analyze:start', async (event, request: AnalyzeRequest) => {
    if (running.has(request.id)) return { ok: false, message: '该任务已在运行' };
    const controller = new AbortController();
    running.set(request.id, controller);

    const send = (payload: AnalyzeEvent) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('analyze:event', { id: request.id, event: payload });
      }
    };

    void (async () => {
      try {
        await runAnalysis(request, { emit: send, signal: controller.signal });
      } catch (error) {
        if (isAbort(error)) {
          send({ type: 'cancelled' });
        } else {
          send({
            type: 'error',
            message: error instanceof Error ? error.message : String(error),
          });
        }
      } finally {
        running.delete(request.id);
      }
    })();

    return { ok: true };
  });

  ipcMain.handle('analyze:cancel', (_event, id: string) => {
    running.get(id)?.abort();
    running.delete(id);
    return { ok: true };
  });

  ipcMain.handle('localModel:status', () => getLocalModelStatus());

  ipcMain.handle('localModel:download', async (event) => {
    const send = (payload: unknown) => {
      if (!event.sender.isDestroyed()) event.sender.send('localModel:progress', payload);
    };
    try {
      await downloadModel((progress) => send(progress));
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      };
    }
  });

  ipcMain.handle('localModel:cancel', () => {
    cancelDownload();
    return { ok: true };
  });

  ipcMain.handle('localModel:remove', () => {
    removeModel();
    return { ok: true };
  });

  ipcMain.handle('history:list', () => loadHistory());
  ipcMain.handle('history:add', (_event, entry: HistoryEntry) => addHistory(entry));
  ipcMain.handle('history:remove', (_event, id: string) => removeHistory(id));
  ipcMain.handle('history:clear', () => clearHistory());

  ipcMain.handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    packaged: app.isPackaged,
  }));

  ipcMain.handle('shell:open', (_event, url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { ok: true };
  });

  ipcMain.handle('clipboard:write', (_event, text: string) => {
    clipboard.writeText(String(text ?? ''));
    return { ok: true };
  });

  ipcMain.handle(
    'dialog:saveText',
    async (event, payload: { defaultName: string; content: string }) => {
      const window = senderWindow(event);
      const result = window
        ? await dialog.showSaveDialog(window, {
            title: '导出',
            defaultPath: payload.defaultName,
            filters: [
              { name: 'Markdown', extensions: ['md'] },
              { name: 'JSON', extensions: ['json'] },
              { name: '文本', extensions: ['txt'] },
            ],
          })
        : await dialog.showSaveDialog({ defaultPath: payload.defaultName });
      if (result.canceled || !result.filePath) return { ok: false };
      await fs.promises.writeFile(result.filePath, payload.content, 'utf8');
      return { ok: true, path: result.filePath };
    },
  );
}

/* -------------------------------------------------------------------------- */
/*                                   生命周期                                 */
/* -------------------------------------------------------------------------- */

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  app.setAppUserModelId('com.promptlens.app');

  void app.whenReady().then(() => {
    if (!isMac) Menu.setApplicationMenu(null);
    registerIpc();
    createWindow();

    nativeTheme.on('updated', () => {
      applyWindowTheme(mainWindow, loadSettings().theme);
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });

  app.on('before-quit', () => {
    for (const controller of running.values()) controller.abort();
    running.clear();
  });
}

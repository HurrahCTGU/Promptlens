import { contextBridge, ipcRenderer } from 'electron';
import type {
  AnalyzeEvent,
  AnalyzeRequest,
  AppSettings,
  HistoryEntry,
  LlmConfig,
  LocalModelProgress,
  LocalModelStatus,
  ModelsResult,
  TestResult,
  ThemeMode,
} from '../shared/types';

export interface AnalyzeEventPayload {
  id: string;
  event: AnalyzeEvent;
}

const api = {
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  setSettings: (patch: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:set', patch),
  setTheme: (mode: ThemeMode): Promise<ThemeMode> => ipcRenderer.invoke('theme:set', mode),

  testConnection: (config: LlmConfig): Promise<TestResult> =>
    ipcRenderer.invoke('llm:test', config),
  listModels: (config: LlmConfig): Promise<ModelsResult> =>
    ipcRenderer.invoke('llm:models', config),

  startAnalyze: (request: AnalyzeRequest): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('analyze:start', request),
  cancelAnalyze: (id: string): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('analyze:cancel', id),
  onAnalyzeEvent: (handler: (payload: AnalyzeEventPayload) => void): (() => void) => {
    const listener = (_event: unknown, payload: AnalyzeEventPayload) => handler(payload);
    ipcRenderer.on('analyze:event', listener);
    return () => ipcRenderer.removeListener('analyze:event', listener);
  },

  localModelStatus: (): Promise<LocalModelStatus> => ipcRenderer.invoke('localModel:status'),
  downloadLocalModel: (): Promise<{ ok: boolean; message?: string }> =>
    ipcRenderer.invoke('localModel:download'),
  cancelLocalModelDownload: (): Promise<{ ok: boolean }> =>
    ipcRenderer.invoke('localModel:cancel'),
  removeLocalModel: (): Promise<{ ok: boolean }> => ipcRenderer.invoke('localModel:remove'),
  onLocalModelProgress: (handler: (progress: LocalModelProgress) => void): (() => void) => {
    const listener = (_event: unknown, progress: LocalModelProgress) => handler(progress);
    ipcRenderer.on('localModel:progress', listener);
    return () => ipcRenderer.removeListener('localModel:progress', listener);
  },

  listHistory: (): Promise<HistoryEntry[]> => ipcRenderer.invoke('history:list'),
  addHistory: (entry: HistoryEntry): Promise<HistoryEntry[]> =>
    ipcRenderer.invoke('history:add', entry),
  removeHistory: (id: string): Promise<HistoryEntry[]> => ipcRenderer.invoke('history:remove', id),
  clearHistory: (): Promise<HistoryEntry[]> => ipcRenderer.invoke('history:clear'),

  appInfo: (): Promise<{ version: string; platform: string; packaged: boolean }> =>
    ipcRenderer.invoke('app:info'),
  openExternal: (url: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('shell:open', url),
  copyText: (text: string): Promise<{ ok: boolean }> => ipcRenderer.invoke('clipboard:write', text),
  saveText: (
    defaultName: string,
    content: string,
  ): Promise<{ ok: boolean; path?: string }> =>
    ipcRenderer.invoke('dialog:saveText', { defaultName, content }),
};

export type PromptLensApi = typeof api;

contextBridge.exposeInMainWorld('api', api);

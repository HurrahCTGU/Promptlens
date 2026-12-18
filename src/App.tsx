import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { getTarget } from '@shared/catalog';
import { parseLoose } from '@shared/json';
import { normalizeResult } from '@shared/normalize';
import type {
  AnalyzeOptions,
  AnalyzeResult,
  AppSettings,
  HistoryEntry,
  ThemeMode,
  VisionReport,
} from '@shared/types';
import { loadImageFile, type LoadedImage } from '@/lib/image';
import { measureImage } from '@/lib/vision';
import { TitleBar } from './components/TitleBar';
import { ImagePanel } from './components/ImagePanel';
import { OptionsPanel, AnalyzeButton } from './components/OptionsPanel';
import { ResultView } from './components/ResultView';
import { HistoryDrawer } from './components/HistoryDrawer';
import { SettingsModal } from './components/SettingsModal';

type Status = 'idle' | 'running' | 'done' | 'error';

interface Toast {
  id: number;
  message: string;
  tone: 'ok' | 'error';
}

const EMPTY_TEXTS = { 1: '', 2: '' };

function isLocalEndpoint(baseUrl: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(baseUrl.trim());
}

function sameOptions(a: AnalyzeOptions, b: AnalyzeOptions): boolean {
  return (
    a.mode === b.mode &&
    a.target === b.target &&
    a.language === b.language &&
    a.detail === b.detail &&
    a.negative === b.negative &&
    a.deep === b.deep &&
    a.subject === b.subject &&
    a.extra === b.extra
  );
}

export function App() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [options, setOptions] = useState<AnalyzeOptions | null>(null);
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [status, setStatus] = useState<Status>('idle');
  const [stage, setStage] = useState<1 | 2>(1);
  const [stageLabel, setStageLabel] = useState('');
  const [texts, setTexts] = useState<{ 1: string; 2: string }>(EMPTY_TEXTS);
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [report, setReport] = useState<VisionReport | null>(null);
  const [resultVersion, setResultVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [version, setVersion] = useState('');
  const [platform, setPlatform] = useState('win32');
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false,
  );

  const runIdRef = useRef<string | null>(null);
  const startedAtRef = useRef(0);
  const imageRef = useRef<LoadedImage | null>(null);
  const optionsRef = useRef<AnalyzeOptions | null>(null);
  const settingsRef = useRef<AppSettings | null>(null);
  const savedOptionsRef = useRef<AnalyzeOptions | null>(null);
  const toastIdRef = useRef(0);

  imageRef.current = image;
  optionsRef.current = options;
  settingsRef.current = settings;

  const toast = useCallback((message: string, tone: 'ok' | 'error' = 'ok') => {
    const id = ++toastIdRef.current;
    setToasts((current) => [...current, { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((item) => item.id !== id));
    }, 2600);
  }, []);

  /* ------------------------------ 初始化 ------------------------------ */

  useEffect(() => {
    void (async () => {
      const [loaded, list, info] = await Promise.all([
        window.api.getSettings(),
        window.api.listHistory(),
        window.api.appInfo(),
      ]);
      setSettings(loaded);
      setOptions(loaded.options);
      savedOptionsRef.current = loaded.options;
      setHistory(list);
      setVersion(info.version);
      setPlatform(info.platform);
    })();
  }, []);

  useEffect(() => {
    const media = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!media) return;
    const listener = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener('change', listener);
    return () => media.removeEventListener('change', listener);
  }, []);

  const theme: 'light' | 'dark' =
    settings?.theme === 'dark' || (settings?.theme === 'system' && systemDark)
      ? 'dark'
      : 'light';

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  /* ------------------------------ 选项持久化 ------------------------------ */

  useEffect(() => {
    if (!options || !savedOptionsRef.current) return;
    if (sameOptions(savedOptionsRef.current, options)) return;
    const timer = window.setTimeout(() => {
      savedOptionsRef.current = options;
      void window.api.setSettings({ options });
    }, 600);
    return () => window.clearTimeout(timer);
  }, [options]);

  /* ------------------------------ 分析事件 ------------------------------ */

  const handleEvent = useCallback(
    (payload: { id: string; event: import('@shared/types').AnalyzeEvent }) => {
      const { id, event } = payload;
      if (id !== runIdRef.current) return;

      switch (event.type) {
        case 'stage':
          setStage(event.stage);
          setStageLabel(event.label);
          break;
        case 'delta':
          setTexts((current) => ({
            ...current,
            [event.stage]: current[event.stage] + event.text,
          }));
          break;
        case 'stage-done':
          setTexts((current) => ({ ...current, [event.stage]: event.text }));
          break;
        case 'done': {
          setResult(event.result);
          setDurationMs(event.durationMs);
          setStatus('done');
          setResultVersion((value) => value + 1);
          const currentImage = imageRef.current;
          const currentOptions = optionsRef.current;
          const currentSettings = settingsRef.current;
          if (currentImage && currentOptions && currentSettings) {
            const entry: HistoryEntry = {
              id,
              createdAt: Date.now(),
              thumb: currentImage.thumb,
              meta: currentImage.meta,
              options: currentOptions,
              model: currentSettings.model,
              provider: currentSettings.provider,
              durationMs: event.durationMs,
              result: event.result,
            };
            void window.api.addHistory(entry).then(setHistory);
          }
          break;
        }
        case 'error':
          setError(event.message);
          setStatus('error');
          break;
        case 'cancelled':
          setStatus('idle');
          toast('已停止分析');
          break;
      }
    },
    [toast],
  );

  useEffect(() => window.api.onAnalyzeEvent(handleEvent), [handleEvent]);

  useEffect(() => {
    if (status !== 'running') return;
    const timer = window.setInterval(() => {
      setElapsed(Date.now() - startedAtRef.current);
    }, 200);
    return () => window.clearInterval(timer);
  }, [status]);

  /* ------------------------------ 操作 ------------------------------ */

  const handleFile = useCallback(
    async (file: File) => {
      try {
        const loaded = await loadImageFile(file);
        setImage(loaded);
        setStatus('idle');
        setResult(null);
        setReport(null);
        setError(null);
        setTexts(EMPTY_TEXTS);
      } catch (err) {
        toast(err instanceof Error ? err.message : '读取图片失败', 'error');
      }
    },
    [toast],
  );

  const startAnalyze = useCallback(async () => {
    const currentImage = imageRef.current;
    const currentSettings = settingsRef.current;
    const currentOptions = optionsRef.current;
    if (!currentImage || !currentSettings || !currentOptions) return;

    const needsKey = !isLocalEndpoint(currentSettings.baseUrl);
    if (currentOptions.mode === 'ai' && needsKey && !currentSettings.apiKey) {
      toast('AI 增强需要先在设置中填写 API Key', 'error');
      setShowSettings(true);
      return;
    }

    const id = crypto.randomUUID();
    runIdRef.current = id;
    startedAtRef.current = Date.now();
    setElapsed(0);
    setTexts(EMPTY_TEXTS);
    setStage(1);
    setStageLabel('本地测量');
    setError(null);
    setResult(null);
    setReport(null);
    setDurationMs(null);
    setStatus('running');

    // 先在本地把能测的都测出来：不联网，AI 模式下也作为事实约束交给模型
    let measured: VisionReport;
    try {
      measured = await measureImage(currentImage.dataUrl);
    } catch (err) {
      runIdRef.current = null;
      setError(err instanceof Error ? err.message : '本地测量失败');
      setStatus('error');
      return;
    }
    setReport(measured);

    const response = await window.api.startAnalyze({
      id,
      config: {
        provider: currentSettings.provider,
        baseUrl: currentSettings.baseUrl,
        apiKey: currentSettings.apiKey,
        model: currentSettings.model,
      },
      image: currentImage.dataUrl,
      meta: currentImage.meta,
      options: currentOptions,
      report: measured,
    });

    if (!response.ok) {
      setError(response.message ?? '无法启动分析');
      setStatus('error');
    }
  }, [toast]);

  const cancelAnalyze = useCallback(() => {
    const id = runIdRef.current;
    if (!id) return;
    runIdRef.current = null;
    void window.api.cancelAnalyze(id);
    setStatus('idle');
    toast('已停止分析');
  }, [toast]);

  const openHistoryEntry = useCallback((entry: HistoryEntry) => {
    runIdRef.current = null;
    setImage({
      dataUrl: entry.thumb,
      thumb: entry.thumb,
      meta: entry.meta,
      name: '历史图片（缩略图）',
    });
    setOptions(entry.options);
    setResult(entry.result);
    setReport(entry.result.report ?? null);
    setDurationMs(entry.durationMs);
    setError(null);
    setStatus('done');
    setResultVersion((value) => value + 1);
    setShowHistory(false);
  }, []);

  const updateOptions = useCallback((patch: Partial<AnalyzeOptions>) => {
    setOptions((current) => (current ? { ...current, ...patch } : current));
  }, []);

  const toggleTheme = useCallback(async () => {
    if (!settings) return;
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    const updated = await window.api.setTheme(next);
    setSettings((current) => (current ? { ...current, theme: updated } : current));
  }, [settings, theme]);

  const saveSettings = useCallback(
    async (patch: Partial<AppSettings>) => {
      const updated = await window.api.setSettings(patch);
      setSettings(updated);
      if (patch.options) {
        savedOptionsRef.current = patch.options;
      }
      toast('设置已保存');
    },
    [toast],
  );

  /* ------------------------------ 快捷键与粘贴 ------------------------------ */

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            void handleFile(file);
            return;
          }
        }
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        if (status !== 'running') void startAnalyze();
      }
      if (event.key === 'Escape') {
        setShowHistory(false);
        setShowSettings(false);
      }
    };

    const preventDrop = (event: DragEvent) => event.preventDefault();

    window.addEventListener('paste', onPaste);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('dragover', preventDrop);
    window.addEventListener('drop', preventDrop);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('dragover', preventDrop);
      window.removeEventListener('drop', preventDrop);
    };
  }, [handleFile, startAnalyze, status]);

  /* ------------------------------ 实时结果 ------------------------------ */

  const liveResult = useMemo<AnalyzeResult | null>(() => {
    if (status !== 'running' || !options) return null;
    if (options.deep) {
      const inventory = parseLoose(texts[1]);
      const prompt = parseLoose(texts[2]);
      if (!inventory && !prompt) return null;
      return normalizeResult({ inventory: inventory ?? {}, prompt: prompt ?? {} });
    }
    const raw = parseLoose(texts[1]);
    return raw ? normalizeResult(raw) : null;
  }, [status, options, texts]);

  if (!settings || !options) {
    return <div className="boot" />;
  }

  const displayed = status === 'running' ? liveResult : result;
  const running = status === 'running';
  const needsKey =
    options.mode === 'ai' && !isLocalEndpoint(settings.baseUrl) && !settings.apiKey;
  const target = getTarget(options.target);

  return (
    <div className="app">
      <TitleBar
        theme={theme}
        isMac={platform === 'darwin'}
        historyCount={history.length}
        onToggleTheme={() => void toggleTheme()}
        onOpenHistory={() => setShowHistory(true)}
        onOpenSettings={() => setShowSettings(true)}
      />

      <main className="workspace">
        <aside className="sidebar">
          <div className="sidebar__scroll">
            <ImagePanel
              image={image}
              disabled={running}
              onFile={(file) => void handleFile(file)}
              onClear={() => {
                setImage(null);
                setResult(null);
                setReport(null);
                setError(null);
                setStatus('idle');
              }}
            />

            <OptionsPanel
              options={options}
              onChange={updateOptions}
              disabled={running}
            />
          </div>

          <div className="sidebar__action">
            {needsKey && (
              <button className="notice notice--action" onClick={() => setShowSettings(true)}>
                <KeyRound size={14} />
                <span>尚未配置 API Key，点击前往设置</span>
              </button>
            )}

            <AnalyzeButton
              running={running}
              stageLabel={stageLabel}
              elapsedMs={elapsed}
              canAnalyze={Boolean(image)}
              mode={options.mode}
              onAnalyze={() => void startAnalyze()}
              onCancel={cancelAnalyze}
            />

            <p className="sidebar__foot">
              {options.mode === 'local'
                ? '本地测量 · 不联网'
                : options.mode === 'model'
                  ? '内置模型 · 不联网'
                  : `${settings.model || '未选择模型'} · ${target.name}`}
            </p>
          </div>
        </aside>

        <section className="content">
          <ResultView
            key={resultVersion}
            result={displayed}
            report={report}
            running={running}
            stage={stage}
            options={options}
            meta={image?.meta ?? null}
            model={settings.model}
            durationMs={durationMs}
            error={status === 'error' ? error : null}
            onToast={toast}
            onRetry={() => void startAnalyze()}
            onOpenSettings={() => setShowSettings(true)}
          />
        </section>
      </main>

      <HistoryDrawer
        open={showHistory}
        entries={history}
        onClose={() => setShowHistory(false)}
        onSelect={openHistoryEntry}
        onRemove={(id) => void window.api.removeHistory(id).then(setHistory)}
        onClear={() => void window.api.clearHistory().then(setHistory)}
      />

      <SettingsModal
        open={showSettings}
        settings={settings}
        version={version}
        historyCount={history.length}
        onClose={() => setShowSettings(false)}
        onSave={saveSettings}
        onClearHistory={() => {
          void window.api.clearHistory().then(setHistory);
          toast('历史记录已清空');
        }}
      />

      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((item) => (
          <div key={item.id} className={`toast ${item.tone === 'error' ? 'toast--error' : ''}`}>
            {item.message}
          </div>
        ))}
      </div>
    </div>
  );
}

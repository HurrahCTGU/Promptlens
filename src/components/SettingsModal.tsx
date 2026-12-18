import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  ExternalLink,
  Loader2,
  RefreshCw,
  Trash2,
  X,
  AlertCircle,
} from 'lucide-react';
import { PROVIDER_PRESETS, type ProviderPreset } from '@shared/catalog';
import type {
  AppSettings,
  LocalModelProgress,
  LocalModelStatus,
  ProviderId,
  ThemeMode,
} from '@shared/types';

interface Props {
  open: boolean;
  settings: AppSettings;
  version: string;
  historyCount: number;
  onClose: () => void;
  onSave: (patch: Partial<AppSettings>) => Promise<void>;
  onClearHistory: () => void;
}

const THEMES: Array<{ id: ThemeMode; label: string }> = [
  { id: 'system', label: '跟随系统' },
  { id: 'light', label: '浅色' },
  { id: 'dark', label: '深色' },
];

export function SettingsModal({
  open,
  settings,
  version,
  historyCount,
  onClose,
  onSave,
  onClearHistory,
}: Props) {
  const [provider, setProvider] = useState<ProviderId>(settings.provider);
  const [baseUrl, setBaseUrl] = useState(settings.baseUrl);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [model, setModel] = useState(settings.model);
  const [theme, setTheme] = useState<ThemeMode>(settings.theme);
  const [modelStatus, setModelStatus] = useState<LocalModelStatus | null>(null);
  const [modelProgress, setModelProgress] = useState<LocalModelProgress | null>(null);
  const [modelBusy, setModelBusy] = useState(false);
  const [modelMessage, setModelMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [presetId, setPresetId] = useState<string>('');
  const [showKey, setShowKey] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testMessage, setTestMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsMessage, setModelsMessage] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProvider(settings.provider);
    setBaseUrl(settings.baseUrl);
    setApiKey(settings.apiKey);
    setModel(settings.model);
    setTheme(settings.theme);
    setModelMessage(null);
    setModelProgress(null);
    setConfirmRemove(false);
    void refreshModelStatus();
    const off = window.api.onLocalModelProgress((progress) => setModelProgress(progress));
    return off;
    const matched = PROVIDER_PRESETS.find(
      (preset) => preset.provider === settings.provider && preset.baseUrl === settings.baseUrl,
    );
    setPresetId(matched?.id ?? 'custom');
    setTestMessage(null);
    setModelsMessage(null);
    setConfirmClear(false);
  }, [open, settings]);

  if (!open) return null;

  const preset: ProviderPreset | undefined = PROVIDER_PRESETS.find(
    (item) => item.id === presetId,
  );

  const applyPreset = (id: string) => {
    setPresetId(id);
    setTestMessage(null);
    setModelsMessage(null);
    const next = PROVIDER_PRESETS.find((item) => item.id === id);
    if (!next) return;
    setProvider(next.provider);
    setBaseUrl(next.baseUrl);
    if (next.model) setModel(next.model);
    else setModel('');
  };

  const config = { provider, baseUrl: baseUrl.trim(), apiKey: apiKey.trim(), model: model.trim() };
  const canSubmit = Boolean(config.baseUrl && config.model);

  const handleTest = async () => {
    setTesting(true);
    setTestMessage(null);
    try {
      const result = await window.api.testConnection(config);
      setTestMessage({
        ok: result.ok,
        text: result.ok ? `${result.message} · ${result.ms}ms` : result.message,
      });
    } finally {
      setTesting(false);
    }
  };

  const handleLoadModels = async () => {
    setLoadingModels(true);
    setModelsMessage(null);
    try {
      const result = await window.api.listModels(config);
      if (result.ok) {
        setModels(result.models);
        setModelsMessage(
          result.models.length ? `共 ${result.models.length} 个模型` : '接口没有返回模型列表',
        );
      } else {
        setModels([]);
        setModelsMessage(result.message ?? '获取失败');
      }
    } finally {
      setLoadingModels(false);
    }
  };

  const refreshModelStatus = async () => {
    try {
      setModelStatus(await window.api.localModelStatus());
    } catch {
      setModelStatus(null);
    }
  };

  const handleDownloadModel = async () => {
    setModelBusy(true);
    setModelMessage(null);
    setModelProgress(null);
    try {
      const result = await window.api.downloadLocalModel();
      if (result.ok) {
        setModelMessage({ ok: true, text: '模型下载完成，可以使用了' });
      } else {
        setModelMessage({ ok: false, text: result.message ?? '下载失败' });
      }
    } finally {
      setModelBusy(false);
      setModelProgress(null);
      await refreshModelStatus();
    }
  };

  const handleCancelDownload = async () => {
    await window.api.cancelLocalModelDownload();
    setModelBusy(false);
    setModelProgress(null);
    setModelMessage({ ok: false, text: '已取消下载' });
    await refreshModelStatus();
  };

  const handleRemoveModel = async () => {
    if (!confirmRemove) {
      setConfirmRemove(true);
      return;
    }
    setModelBusy(true);
    try {
      await window.api.removeLocalModel();
      setModelMessage({ ok: true, text: '模型已删除' });
    } finally {
      setModelBusy(false);
      setConfirmRemove(false);
      await refreshModelStatus();
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({ ...config, theme });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="overlay overlay--center" onMouseDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="modal__head">
          <h2 className="modal__title">设置</h2>
          <button className="icon-btn" onClick={onClose} title="关闭">
            <X size={16} />
          </button>
        </header>

        <div className="modal__body">
          <section className="modal__section">
            <h3 className="modal__section-title">模型服务</h3>

            <div className="field">
              <label className="field__label" htmlFor="preset-select">
                服务商
              </label>
              <select
                id="preset-select"
                className="select"
                value={presetId}
                onChange={(event) => applyPreset(event.target.value)}
              >
                {PROVIDER_PRESETS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label className="field__label" htmlFor="base-url">
                接口地址
              </label>
              <input
                id="base-url"
                className="input"
                value={baseUrl}
                placeholder="https://api.openai.com/v1"
                spellCheck={false}
                onChange={(event) => setBaseUrl(event.target.value)}
              />
            </div>

            <div className="field">
              <label className="field__label" htmlFor="api-key">
                API Key
                {preset?.keyOptional && <span className="field__optional">本地服务可留空</span>}
                {preset?.keyUrl && (
                  <button
                    type="button"
                    className="field__link"
                    onClick={() => void window.api.openExternal(preset.keyUrl!)}
                  >
                    获取 Key
                    <ExternalLink size={11} />
                  </button>
                )}
              </label>
              <div className="input-group">
                <input
                  id="api-key"
                  className="input"
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  placeholder="sk-..."
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(event) => setApiKey(event.target.value)}
                />
                <button
                  type="button"
                  className="icon-btn icon-btn--inside"
                  onClick={() => setShowKey((value) => !value)}
                  title={showKey ? '隐藏' : '显示'}
                >
                  {showKey ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
              <p className="field__hint">
                Key 只保存在本机（可用系统凭据加密），不会上传到任何第三方。
              </p>
            </div>

            <div className="field">
              <label className="field__label" htmlFor="model-input">
                模型
              </label>
              <div className="input-group">
                <input
                  id="model-input"
                  className="input"
                  list="model-options"
                  value={model}
                  placeholder="填写支持图片输入的模型名称"
                  spellCheck={false}
                  onChange={(event) => setModel(event.target.value)}
                />
                <datalist id="model-options">
                  {models.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
                <button
                  type="button"
                  className="btn btn--ghost btn--inside"
                  onClick={() => void handleLoadModels()}
                  disabled={!config.baseUrl || loadingModels}
                  title="从接口获取可用模型列表"
                >
                  {loadingModels ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                  获取列表
                </button>
              </div>
              {modelsMessage && <p className="field__hint">{modelsMessage}</p>}
            </div>

            {preset?.note && <p className="note">{preset.note}</p>}

            <div className="modal__row">
              <button
                className="btn btn--ghost"
                onClick={() => void handleTest()}
                disabled={!canSubmit || testing}
              >
                {testing ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}
                测试连接
              </button>
              {testMessage && (
                <span className={`inline-status ${testMessage.ok ? 'ok' : 'bad'}`}>
                  {testMessage.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                  {testMessage.text}
                </span>
              )}
            </div>
          </section>

          <section className="modal__section">
            <h3 className="modal__section-title">内置模型（离线）</h3>
            <p className="note">
              自己训练的视觉模型，直接在软件内运行：模型负责"看懂画面"，本地测量负责"不许写偏"。
              不联网、不需要 API Key。模型包约 310 MB，首次使用时下载到本机。
            </p>

            <div className="model-pack">
              <div className="model-pack__row">
                <span className="model-pack__label">状态</span>
                <span className="model-pack__value">
                  {modelStatus?.ready ? (
                    <span className="inline-status ok">
                      <CheckCircle2 size={14} />
                      已就绪（{(modelStatus.downloadedBytes / 1e6).toFixed(0)} MB）
                    </span>
                  ) : modelStatus ? (
                    <span className="inline-status bad">
                      <AlertCircle size={14} />
                      未下载
                    </span>
                  ) : (
                    '检查中…'
                  )}
                </span>
              </div>

              {modelProgress && (
                <div className="model-pack__row">
                  <span className="model-pack__label">进度</span>
                  <span className="model-pack__value">
                    <span className="progress">
                      <span
                        className="progress__bar"
                        style={{ width: `${Math.round(modelProgress.overall * 100)}%` }}
                      />
                    </span>
                    <span className="model-pack__percent">
                      {Math.round(modelProgress.overall * 100)}%
                    </span>
                  </span>
                </div>
              )}
            </div>

            <div className="modal__row">
              {modelStatus?.ready ? (
                <button
                  className="btn btn--ghost"
                  onClick={() => void handleRemoveModel()}
                  disabled={modelBusy}
                >
                  <Trash2 size={14} />
                  {confirmRemove ? '再点一次确认删除' : '删除模型'}
                </button>
              ) : modelBusy ? (
                <button className="btn btn--ghost" onClick={() => void handleCancelDownload()}>
                  <X size={14} />
                  取消下载
                </button>
              ) : (
                <button
                  className="btn btn--primary"
                  onClick={() => void handleDownloadModel()}
                  disabled={modelBusy}
                >
                  {modelBusy ? <Loader2 size={14} className="spin" /> : <Download size={14} />}
                  下载模型
                </button>
              )}

              {modelMessage && (
                <span className={`inline-status ${modelMessage.ok ? 'ok' : 'bad'}`}>
                  {modelMessage.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                  {modelMessage.text}
                </span>
              )}
            </div>
          </section>

          <section className="modal__section">
            <h3 className="modal__section-title">外观</h3>
            <div className="seg seg--inline">
              {THEMES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`seg__item ${theme === item.id ? 'seg__item--on' : ''}`}
                  onClick={() => setTheme(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </section>

          <section className="modal__section">
            <h3 className="modal__section-title">数据</h3>
            <div className="modal__row">
              <button
                className={`btn ${confirmClear ? 'btn--danger' : 'btn--ghost'}`}
                onClick={() => {
                  if (confirmClear) {
                    onClearHistory();
                    setConfirmClear(false);
                  } else {
                    setConfirmClear(true);
                  }
                }}
                disabled={historyCount === 0}
              >
                <Trash2 size={14} />
                {confirmClear ? `确认清空 ${historyCount} 条记录` : '清空历史记录'}
              </button>
              <span className="muted">历史记录与缩略图仅保存在本机。</span>
            </div>
          </section>

          <section className="modal__section">
            <h3 className="modal__section-title">关于</h3>
            <p className="muted">
              PromptLens {version ? `v${version}` : ''} · 快捷键：Ctrl+Enter 分析，Ctrl+V 粘贴图片，
              F12 开发者工具。
            </p>
          </section>
        </div>

        <footer className="modal__foot">
          <button className="btn btn--ghost" onClick={onClose}>
            取消
          </button>
          <button
            className="btn btn--primary"
            onClick={() => void handleSave()}
            disabled={!canSubmit || saving}
          >
            {saving ? <Loader2 size={14} className="spin" /> : null}
            保存
          </button>
        </footer>
      </div>
    </div>
  );
}

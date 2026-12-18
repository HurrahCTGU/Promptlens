import { Loader2, Sparkles, Square } from 'lucide-react';
import { getTarget, TARGETS } from '@shared/catalog';
import type { AnalyzeOptions, DetailLevel, TargetId } from '@shared/types';
import { formatDuration } from '@/lib/format';

interface Props {
  options: AnalyzeOptions;
  onChange: (patch: Partial<AnalyzeOptions>) => void;
  disabled: boolean;
}

const DETAILS: Array<{ id: DetailLevel; label: string; hint: string }> = [
  { id: 'concise', label: '简洁', hint: '只保留最关键的信息' },
  { id: 'standard', label: '标准', hint: '主体、构图、光线、风格' },
  { id: 'detailed', label: '详尽', hint: '把清点出的细节全部写进提示词' },
];

interface SwitchProps {
  checked: boolean;
  disabled?: boolean;
  label: string;
  hint: string;
  onChange: (value: boolean) => void;
}

function Switch({ checked, disabled, label, hint, onChange }: SwitchProps) {
  return (
    <label className={`switch ${disabled ? 'switch--disabled' : ''}`}>
      <span className="switch__text">
        <span className="switch__label">{label}</span>
        <span className="switch__hint">{hint}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        className={`switch__track ${checked ? 'switch__track--on' : ''}`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
      >
        <span className="switch__thumb" />
      </button>
    </label>
  );
}

export function OptionsPanel({ options, onChange, disabled }: Props) {
  const target = getTarget(options.target);

  return (
    <section className="panel">
      <div className="panel__head">
        <h2 className="panel__title">生成设置</h2>
      </div>

      <div className="field">
        <span className="field__label">分析方式</span>
        <div className="seg">
          {(
            [
              ['local', '本地测量'],
              ['model', '内置模型'],
              ['ai', 'AI 增强'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={`seg__item ${options.mode === value ? 'seg__item--on' : ''}`}
              disabled={disabled}
              onClick={() => onChange({ mode: value })}
            >
              {label}
            </button>
          ))}
        </div>
        <p className="field__hint">
          {options.mode === 'local'
            ? '不联网、不调用模型：量出色彩、曝光、构图、光线与质感；画面内容需要你补一句。'
            : options.mode === 'model'
              ? '用软件内置的自训练模型：模型看懂画面，测量值负责不许写偏。不联网、不需要 API Key，输出为英文。'
              : '把本地测量结果作为硬约束交给大模型，由模型补主体、材质与氛围。'}
        </p>
      </div>

      <div className="field">
        <label className="field__label" htmlFor="subject-input">
          主体描述
          <span className="field__optional">
            {options.mode === 'local'
              ? '本地测量必填'
              : options.mode === 'model'
                ? '可留空，模型会自动生成'
                : '可选'}
          </span>
        </label>
        <textarea
          id="subject-input"
          className="textarea"
          rows={2}
          placeholder={
            options.mode === 'local'
              ? '例如：一位年轻女性站在城市天台，披着米白色针织开衫'
              : options.mode === 'model'
                ? '留空则由内置模型生成；填写的内容会接在模型结果后面'
                : '留空则由模型识别；填写后会作为提示词的起点'
          }
          value={options.subject}
          disabled={disabled}
          onChange={(event) => onChange({ subject: event.target.value })}
        />
      </div>

      <div className="field">
        <label className="field__label" htmlFor="target-select">
          目标模型
        </label>
        <select
          id="target-select"
          className="select"
          value={options.target}
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value as TargetId;
            const spec = getTarget(next);
            onChange({
              target: next,
              ...(spec.forceEnglish ? { language: 'en' } : {}),
              ...(spec.supportsNegative ? {} : { negative: false }),
            });
          }}
        >
          {TARGETS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
            </option>
          ))}
        </select>
        <p className="field__hint">{target.hint}</p>
      </div>

      <div className="field">
        <span className="field__label">提示词语言</span>
        <div className={`seg ${target.forceEnglish ? 'seg--locked' : ''}`}>
          <button
            type="button"
            className={`seg__item ${!target.forceEnglish && options.language === 'zh' ? 'seg__item--on' : ''}`}
            disabled={disabled || target.forceEnglish}
            onClick={() => onChange({ language: 'zh' })}
          >
            中文
          </button>
          <button
            type="button"
            className={`seg__item ${target.forceEnglish || options.language === 'en' ? 'seg__item--on' : ''}`}
            disabled={disabled}
            onClick={() => onChange({ language: 'en' })}
          >
            English
          </button>
        </div>
        {target.forceEnglish && (
          <p className="field__hint">{target.name} 对英文响应最好，提示词固定使用英文。</p>
        )}
      </div>

      {options.mode === 'ai' && (
        <>
          <div className="field">
            <span className="field__label">详尽度</span>
            <div className="seg">
              {DETAILS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  title={item.hint}
                  className={`seg__item ${options.detail === item.id ? 'seg__item--on' : ''}`}
                  disabled={disabled}
                  onClick={() => onChange({ detail: item.id })}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="field field--tight">
            <Switch
              checked={options.deep}
              disabled={disabled}
              label="深度分析"
              hint="先逐项清点画面，再合成提示词；精度更高"
              onChange={(value) => onChange({ deep: value })}
            />
            <Switch
              checked={options.negative && target.supportsNegative}
              disabled={disabled || !target.supportsNegative}
              label="负面提示词"
              hint={
                target.supportsNegative
                  ? '同时给出需要规避的内容'
                  : `${target.name} 不支持负面提示词`
              }
              onChange={(value) => onChange({ negative: value })}
            />
          </div>
        </>
      )}

      <div className="field">
        <label className="field__label" htmlFor="extra-input">
          额外要求
          <span className="field__optional">可选</span>
        </label>
        <textarea
          id="extra-input"
          className="textarea"
          rows={2}
          placeholder="例如：强调材质细节；把背景改成纯白；忽略画面中的水印"
          value={options.extra}
          disabled={disabled}
          onChange={(event) => onChange({ extra: event.target.value })}
        />
      </div>
    </section>
  );
}

interface ActionProps {
  running: boolean;
  stageLabel: string;
  elapsedMs: number;
  canAnalyze: boolean;
  mode: 'local' | 'model' | 'ai';
  onAnalyze: () => void;
  onCancel: () => void;
}

/** 主操作按钮：固定在侧栏底部，不随内容滚动 */
export function AnalyzeButton({
  running,
  stageLabel,
  elapsedMs,
  canAnalyze,
  mode,
  onAnalyze,
  onCancel,
}: ActionProps) {
  if (running) {
    return (
      <button className="btn btn--primary btn--block btn--running" onClick={onCancel}>
        <Loader2 size={15} className="spin" />
        <span className="btn__label">
          {stageLabel || '分析中'} · {formatDuration(elapsedMs)}
        </span>
        <span className="btn__sub">
          <Square size={10} />
          停止
        </span>
      </button>
    );
  }

  return (
    <button
      className="btn btn--primary btn--block"
      onClick={onAnalyze}
      disabled={!canAnalyze}
      title="Ctrl + Enter"
    >
      <Sparkles size={15} />
      {mode === 'local'
        ? '本地测量并生成提示词'
        : mode === 'model'
          ? '用内置模型生成提示词'
          : '分析并生成提示词'}
      <kbd className="kbd">Ctrl ↵</kbd>
    </button>
  );
}

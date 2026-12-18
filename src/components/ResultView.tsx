import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Lightbulb,
  Pencil,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Terminal,
} from 'lucide-react';
import { getTarget } from '@shared/catalog';
import type { AnalyzeOptions, AnalyzeResult, ImageMeta, VisionReport } from '@shared/types';
import { countUnits, formatDuration, toJson, toMarkdown } from '@/lib/format';
import { InventoryView } from './InventoryView';
import { ReportView } from './ReportView';

interface Props {
  result: AnalyzeResult | null;
  report: VisionReport | null;
  running: boolean;
  stage: 1 | 2;
  options: AnalyzeOptions;
  meta: ImageMeta | null;
  model: string;
  durationMs: number | null;
  error: string | null;
  onToast: (message: string, tone?: 'ok' | 'error') => void;
  onRetry: () => void;
  onOpenSettings: () => void;
}

const DETAIL_LABEL = { concise: '简洁', standard: '标准', detailed: '详尽' } as const;

export function ResultView({
  result,
  report,
  running,
  stage,
  options,
  meta,
  model,
  durationMs,
  error,
  onToast,
  onRetry,
  onOpenSettings,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const promptText = draft ?? result?.prompt.prompt ?? '';
  const target = getTarget(options.target);

  useEffect(() => {
    if (!editing) return;
    const timer = window.setTimeout(() => {
      const el = document.getElementById('prompt-editor') as HTMLTextAreaElement | null;
      if (el) {
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [editing]);

  const copy = async (text: string, message: string, key?: string) => {
    if (!text) return;
    await window.api.copyText(text);
    if (key) {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 1400);
    }
    onToast(message);
  };

  const withDraft = (value: AnalyzeResult): AnalyzeResult =>
    draft === null
      ? value
      : { ...value, prompt: { ...value.prompt, prompt: draft } };

  const exportFile = async (kind: 'md' | 'json') => {
    if (!result || !meta) return;
    const base = (meta.aspect || 'image').replace(/[^\w:-]/g, '-');
    const content =
      kind === 'md'
        ? toMarkdown(withDraft(result), options, meta, model)
        : toJson(withDraft(result), options, meta, model);
    const saved = await window.api.saveText(`promptlens-${base}.${kind}`, content);
    if (saved.ok) onToast('已导出');
  };

  if (error) {
    return (
      <div className="state">
        <div className="state__icon state__icon--error">
          <AlertCircle size={22} />
        </div>
        <h3 className="state__title">分析没有完成</h3>
        <p className="state__text">{error}</p>
        <div className="state__actions">
          <button className="btn btn--primary" onClick={onRetry}>
            <RefreshCw size={14} />
            重试
          </button>
          <button className="btn btn--ghost" onClick={onOpenSettings}>
            <Settings2 size={14} />
            检查模型设置
          </button>
        </div>
      </div>
    );
  }

  if (!result && !running) {
    return (
      <div className="state">
        <div className="state__icon">
          <Lightbulb size={22} />
        </div>
        <h3 className="state__title">还没有结果</h3>
        <p className="state__text">
          放一张图片进来，选好分析方式。本地测量不联网、不花钱，直接量出色彩、曝光、构图、光线与质感；
          AI 增强再把测量值当硬约束，补上主体、材质与氛围。
        </p>
        <ul className="state__list">
          <li>本地测量：颜色带色值、清晰区域与景深、曝光分布、颗粒与暗角</li>
          <li>AI 增强：模型负责"看懂画面"，测量值负责"不许写偏"</li>
          <li>结果自动保存到历史记录，可导出 Markdown / JSON</li>
        </ul>
      </div>
    );
  }

  const { inventory, prompt } = result ?? {
    inventory: null,
    prompt: null,
  };

  const fullCommand =
    options.target === 'midjourney' && promptText
      ? [
          promptText,
          prompt?.parameters.style_params ?? '',
          prompt?.negative_prompt ? `--no ${prompt.negative_prompt}` : '',
        ]
          .filter(Boolean)
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
      : '';

  const summary = inventory?.summary || (running ? '正在分析画面…' : '分析结果');
  const hasParams =
    prompt &&
    (prompt.parameters.aspect_ratio ||
      prompt.parameters.style_params ||
      prompt.parameters.notes);

  return (
    <div className="result">
      {running && (
        <div className="steps">
          {options.mode === 'local' ? (
            <div className="step step--active">
              <span className="step__dot" />
              本地测量（不联网）
            </div>
          ) : options.mode === 'model' ? (
            <div className="step step--active">
              <span className="step__dot" />
              内置模型生成（不联网）
            </div>
          ) : options.deep ? (
            <>
              <div className={`step ${stage === 1 ? 'step--active' : 'step--done'}`}>
                <span className="step__dot" />
                ① 清点画面细节
              </div>
              <div className={`step ${stage === 2 ? 'step--active' : ''}`}>
                <span className="step__dot" />
                ② 合成提示词
              </div>
            </>
          ) : (
            <div className="step step--active">
              <span className="step__dot" />
              分析画面并生成提示词
            </div>
          )}
        </div>
      )}

      <header className="result__head">
        <h2 className="result__summary">{summary}</h2>
        <div className="result__chips">
          <span className="tag tag--mode">
            {options.mode === 'local'
              ? '本地测量'
              : options.mode === 'model'
                ? '内置模型'
                : 'AI 增强'}
          </span>
          <span className="tag">{target.name}</span>
          <span className="tag">
            {target.forceEnglish || options.language === 'en' ? '英文' : '中文'}
          </span>
          {options.mode === 'ai' && <span className="tag">{DETAIL_LABEL[options.detail]}</span>}
          {options.mode === 'ai' && model && <span className="tag tag--mono">{model}</span>}
          {durationMs !== null && !running && (
            <span className="tag tag--muted">{formatDuration(durationMs)}</span>
          )}
        </div>
      </header>

      <section className="card">
        <div className="card__head">
          <h3 className="card__title">
            提示词
            {promptText && <span className="card__count">{countUnits(promptText)}</span>}
          </h3>
          <div className="card__actions">
            <button
              className="btn btn--ghost btn--sm"
              onClick={() => {
                if (editing) setEditing(false);
                else {
                  setDraft(promptText);
                  setEditing(true);
                }
              }}
              disabled={!promptText && !editing}
            >
              <Pencil size={13} />
              {editing ? '完成' : '编辑'}
            </button>
            <button
              className="btn btn--ghost btn--sm"
              onClick={() => exportFile('md')}
              disabled={!result || !meta}
              title="导出为 Markdown"
            >
              <Download size={13} />
              MD
            </button>
            <button
              className="btn btn--ghost btn--sm"
              onClick={() => exportFile('json')}
              disabled={!result || !meta}
              title="导出为 JSON"
            >
              <Download size={13} />
              JSON
            </button>
            <button
              className="btn btn--primary btn--sm"
              onClick={() => copy(promptText, '提示词已复制', 'prompt')}
              disabled={!promptText}
            >
              {copiedKey === 'prompt' ? <Check size={13} /> : <Copy size={13} />}
              复制
            </button>
          </div>
        </div>

        {editing ? (
          <textarea
            id="prompt-editor"
            className="prompt-editor"
            value={draft ?? ''}
            onChange={(event) => setDraft(event.target.value)}
            spellCheck={false}
          />
        ) : promptText ? (
          <p className="prompt-text">{promptText}</p>
        ) : (
          <div className="skeleton">
            <span style={{ width: '92%' }} />
            <span style={{ width: '78%' }} />
            <span style={{ width: '84%' }} />
          </div>
        )}
        {draft !== null && !editing && (
          <p className="card__note">已在原结果基础上手动修改。</p>
        )}
      </section>

      {fullCommand && (
        <section className="card card--subtle">
          <div className="card__head">
            <h3 className="card__title">
              <Terminal size={14} />
              完整命令
            </h3>
            <div className="card__actions">
              <button
                className="btn btn--ghost btn--sm"
                onClick={() => copy(fullCommand, '完整命令已复制', 'command')}
              >
                {copiedKey === 'command' ? <Check size={13} /> : <Copy size={13} />}
                复制
              </button>
            </div>
          </div>
          <p className="prompt-text prompt-text--dim">{fullCommand}</p>
        </section>
      )}

      {report && (
        <section className="result__section">
          <h3 className="section-title">本地测量</h3>
          <div className="card">
            <ReportView report={report} />
          </div>
          {options.mode === 'local' && !options.subject.trim() && (
            <p className="card__note">
              还没有填主体描述，提示词目前只有客观测量段。在左侧补一句画面内容，复现度会明显提高。
            </p>
          )}
        </section>
      )}

      {prompt?.negative_prompt && (
        <section className="card">
          <div className="card__head">
            <h3 className="card__title">负面提示词</h3>
            <div className="card__actions">
              <button
                className="btn btn--ghost btn--sm"
                onClick={() =>
                  copy(prompt.negative_prompt, '负面提示词已复制', 'negative')
                }
              >
                {copiedKey === 'negative' ? <Check size={13} /> : <Copy size={13} />}
                复制
              </button>
            </div>
          </div>
          <p className="prompt-text prompt-text--dim">{prompt.negative_prompt}</p>
        </section>
      )}

      {hasParams && prompt && (
        <section className="card">
          <div className="card__head">
            <h3 className="card__title">参数建议</h3>
          </div>
          <div className="params">
            {prompt.parameters.aspect_ratio && (
              <div className="param">
                <span className="param__key">宽高比</span>
                <span className="param__value">{prompt.parameters.aspect_ratio}</span>
              </div>
            )}
            {prompt.parameters.style_params && (
              <div className="param">
                <span className="param__key">模型参数</span>
                <button
                  className="param__value param__value--mono"
                  title="点击复制"
                  onClick={() =>
                    copy(prompt.parameters.style_params, '参数已复制', 'params')
                  }
                >
                  {prompt.parameters.style_params}
                </button>
              </div>
            )}
            {prompt.parameters.notes && (
              <div className="param">
                <span className="param__key">说明</span>
                <span className="param__value">{prompt.parameters.notes}</span>
              </div>
            )}
          </div>
        </section>
      )}

      {prompt && prompt.tags.length > 0 && (
        <section className="card card--subtle">
          <div className="card__head">
            <h3 className="card__title">关键词</h3>
            <div className="card__actions">
              <button
                className="btn btn--ghost btn--sm"
                onClick={() => copy(prompt.tags.join(', '), '关键词已复制', 'tags')}
              >
                {copiedKey === 'tags' ? <Check size={13} /> : <Copy size={13} />}
                复制
              </button>
            </div>
          </div>
          <div className="chips">
            {prompt.tags.map((tag, index) => (
              <button
                className="chip chip--button"
                key={index}
                onClick={() => copy(tag, `已复制「${tag}」`)}
                title="点击复制"
              >
                {tag}
              </button>
            ))}
          </div>
        </section>
      )}

      {inventory && (
        <section className="result__section">
          <h3 className="section-title">画面拆解</h3>
          <InventoryView
            inventory={inventory}
            onCopy={(text, message) => void copy(text, message)}
          />
        </section>
      )}

      {prompt && (prompt.reproduction_tips.length > 0 || prompt.fidelity_notes.length > 0) && (
        <section className="result__section">
          <div className="inventory">
            {prompt.reproduction_tips.length > 0 && (
              <article className="card card--flat">
                <h4 className="card__title">
                  <Lightbulb size={14} />
                  复现建议
                </h4>
                <div className="card__body">
                  <ul className="bullets">
                    {prompt.reproduction_tips.map((tip, index) => (
                      <li key={index}>{tip}</li>
                    ))}
                  </ul>
                </div>
              </article>
            )}
            {prompt.fidelity_notes.length > 0 && (
              <article className="card card--flat card--warn">
                <h4 className="card__title">
                  <ShieldAlert size={14} />
                  容易丢失的部分
                </h4>
                <div className="card__body">
                  <ul className="bullets">
                    {prompt.fidelity_notes.map((note, index) => (
                      <li key={index}>{note}</li>
                    ))}
                  </ul>
                </div>
              </article>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

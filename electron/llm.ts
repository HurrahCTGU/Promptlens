import type { LlmConfig } from '../shared/types';
import type { PromptMessage } from './prompts';

export interface StreamOptions {
  signal?: AbortSignal;
  onDelta?: (text: string) => void;
  maxTokens?: number;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT = 240_000;

/* -------------------------------------------------------------------------- */
/*                                   工具函数                                 */
/* -------------------------------------------------------------------------- */

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '');
}

function joinUrl(base: string, path: string): string {
  return trimSlash(base) + (path.startsWith('/') ? path : `/${path}`);
}

function splitDataUrl(dataUrl: string): { mime: string; base64: string } {
  const match = /^data:([^;,]+);base64,([\s\S]+)$/.exec(dataUrl);
  if (!match) throw new Error('图片数据格式不正确');
  return { mime: match[1], base64: match[2] };
}

function buildSignal(user?: AbortSignal, timeoutMs = DEFAULT_TIMEOUT): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return user ? AbortSignal.any([user, timeout]) : timeout;
}

export function isAbort(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

async function readErrorBody(res: Response): Promise<string> {
  let raw = '';
  try {
    raw = await res.text();
  } catch {
    return '';
  }
  try {
    const json = JSON.parse(raw);
    const msg =
      json?.error?.message ??
      json?.error?.msg ??
      json?.message ??
      (typeof json?.error === 'string' ? json.error : '');
    if (msg) return String(msg);
  } catch {
    /* 不是 JSON，按原文返回 */
  }
  return raw.slice(0, 400);
}

async function ensureOk(res: Response): Promise<void> {
  if (res.ok) return;
  const detail = await readErrorBody(res);
  const hint =
    res.status === 401 || res.status === 403
      ? '（请检查 API Key 与接口地址）'
      : res.status === 404
        ? '（接口地址或模型名称可能不正确）'
        : res.status === 429
          ? '（请求过于频繁或额度不足）'
          : '';
  throw new Error(`HTTP ${res.status} ${res.statusText}${hint}${detail ? `：${detail}` : ''}`);
}

/** 读取 SSE 流，逐条回调 data 载荷 */
async function readSSE(
  res: Response,
  onData: (payload: string) => void,
): Promise<void> {
  if (!res.body) {
    const text = await res.text();
    if (text.trim()) onData(text.trim());
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  const handleLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith(':')) return;
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (payload === '[DONE]') return;
    onData(payload);
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      handleLine(line);
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) {
    for (const line of buffer.split('\n')) handleLine(line);
  }
}

function safeJson(payload: string): any {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

function authHeaders(cfg: LlmConfig): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  return headers;
}

/* -------------------------------------------------------------------------- */
/*                              OpenAI 兼容协议                               */
/* -------------------------------------------------------------------------- */

function openAiMessages(messages: PromptMessage[]) {
  return messages.map((m) => {
    if (!m.image) return { role: m.role, content: m.text };
    return {
      role: m.role,
      content: [
        { type: 'text', text: m.text },
        { type: 'image_url', image_url: { url: m.image, detail: 'high' } },
      ],
    };
  });
}

function openAiDelta(json: any): string {
  const choice = json?.choices?.[0];
  if (!choice) return '';
  if (choice.delta) {
    const content = choice.delta.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content.map((part: any) => part?.text ?? '').join('');
    }
    return '';
  }
  // 某些服务忽略 stream 参数，返回完整响应
  const message = choice.message?.content;
  if (typeof message === 'string') return message;
  if (Array.isArray(message)) return message.map((p: any) => p?.text ?? '').join('');
  return '';
}

async function streamOpenAI(
  cfg: LlmConfig,
  messages: PromptMessage[],
  opts: StreamOptions,
): Promise<string> {
  const url = joinUrl(cfg.baseUrl, '/chat/completions');
  const baseBody: Record<string, unknown> = {
    model: cfg.model,
    stream: true,
    messages: openAiMessages(messages),
  };

  const send = (body: Record<string, unknown>) =>
    fetch(url, {
      method: 'POST',
      headers: authHeaders(cfg),
      body: JSON.stringify(body),
      signal: buildSignal(opts.signal, opts.timeoutMs),
    });

  let res = await send(opts.maxTokens ? { ...baseBody, max_tokens: opts.maxTokens } : baseBody);

  // 部分模型/网关不接受 max_tokens（或要求 max_completion_tokens），去掉后重试一次
  if (res.status === 400 && opts.maxTokens) {
    const detail = await readErrorBody(res);
    if (/max_tokens|max_completion_tokens|unsupported|unknown field/i.test(detail)) {
      res = await send(baseBody);
    } else {
      throw new Error(`HTTP 400 Bad Request：${detail}`);
    }
  }

  await ensureOk(res);

  let text = '';
  await readSSE(res, (payload) => {
    const json = safeJson(payload);
    if (!json) return;
    if (json.error) throw new Error(String(json.error.message ?? json.error));
    const delta = openAiDelta(json);
    if (delta) {
      text += delta;
      opts.onDelta?.(delta);
    }
  });
  return text;
}

/* -------------------------------------------------------------------------- */
/*                                 Anthropic                                  */
/* -------------------------------------------------------------------------- */

function anthropicHeaders(cfg: LlmConfig): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    'x-api-key': cfg.apiKey,
    'anthropic-version': '2023-06-01',
  };
}

function anthropicBody(
  cfg: LlmConfig,
  messages: PromptMessage[],
  maxTokens: number,
  stream: boolean,
): Record<string, unknown> {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.text).join('\n\n');
  const turns = messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      const content: unknown[] = [];
      if (m.image) {
        const { mime, base64 } = splitDataUrl(m.image);
        content.push({ type: 'image', source: { type: 'base64', media_type: mime, data: base64 } });
      }
      content.push({ type: 'text', text: m.text });
      return { role: 'user', content };
    });
  return {
    model: cfg.model,
    max_tokens: maxTokens,
    stream,
    ...(system ? { system } : {}),
    messages: turns,
  };
}

async function streamAnthropic(
  cfg: LlmConfig,
  messages: PromptMessage[],
  opts: StreamOptions,
): Promise<string> {
  const res = await fetch(joinUrl(cfg.baseUrl, '/v1/messages'), {
    method: 'POST',
    headers: anthropicHeaders(cfg),
    body: JSON.stringify(anthropicBody(cfg, messages, opts.maxTokens ?? 8192, true)),
    signal: buildSignal(opts.signal, opts.timeoutMs),
  });
  await ensureOk(res);

  let text = '';
  await readSSE(res, (payload) => {
    const json = safeJson(payload);
    if (!json) return;
    if (json.type === 'error') {
      throw new Error(String(json.error?.message ?? '接口返回错误'));
    }
    if (json.type === 'content_block_delta' && json.delta?.type === 'text_delta') {
      const delta = String(json.delta.text ?? '');
      if (delta) {
        text += delta;
        opts.onDelta?.(delta);
      }
    }
  });
  return text;
}

/* -------------------------------------------------------------------------- */
/*                                   Gemini                                   */
/* -------------------------------------------------------------------------- */

function geminiBody(messages: PromptMessage[], maxTokens?: number): Record<string, unknown> {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.text).join('\n\n');
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => {
      const parts: unknown[] = [];
      if (m.image) {
        const { mime, base64 } = splitDataUrl(m.image);
        parts.push({ inline_data: { mime_type: mime, data: base64 } });
      }
      parts.push({ text: m.text });
      return { role: 'user', parts };
    });
  return {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents,
    // 注意：新一代 Gemini 通用模型已不支持 temperature / topP，故不发送这些参数
    ...(maxTokens ? { generationConfig: { maxOutputTokens: maxTokens } } : {}),
  };
}

function geminiText(json: any): string {
  const parts = json?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts)) return '';
  return parts
    .filter((p: any) => p && !p.thought && typeof p.text === 'string')
    .map((p: any) => p.text)
    .join('');
}

function geminiHeaders(cfg: LlmConfig): Record<string, string> {
  return { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.apiKey };
}

async function streamGemini(
  cfg: LlmConfig,
  messages: PromptMessage[],
  opts: StreamOptions,
): Promise<string> {
  const url = `${joinUrl(cfg.baseUrl, '/v1beta/models')}/${encodeURIComponent(cfg.model)}:streamGenerateContent?alt=sse`;
  const res = await fetch(url, {
    method: 'POST',
    headers: geminiHeaders(cfg),
    body: JSON.stringify(geminiBody(messages, opts.maxTokens)),
    signal: buildSignal(opts.signal, opts.timeoutMs),
  });
  await ensureOk(res);

  let text = '';
  await readSSE(res, (payload) => {
    const json = safeJson(payload);
    if (!json) return;
    const block = json.promptFeedback?.blockReason;
    if (block) throw new Error(`请求被拦截：${block}`);
    const delta = geminiText(json);
    if (delta) {
      text += delta;
      opts.onDelta?.(delta);
    }
  });
  return text;
}

/* -------------------------------------------------------------------------- */
/*                                   对外接口                                 */
/* -------------------------------------------------------------------------- */

export async function streamChat(
  cfg: LlmConfig,
  messages: PromptMessage[],
  opts: StreamOptions = {},
): Promise<string> {
  if (!cfg.baseUrl.trim()) throw new Error('未配置接口地址');
  if (!cfg.model.trim()) throw new Error('未配置模型名称');

  switch (cfg.provider) {
    case 'anthropic':
      return streamAnthropic(cfg, messages, opts);
    case 'gemini':
      return streamGemini(cfg, messages, opts);
    case 'openai':
    default:
      return streamOpenAI(cfg, messages, opts);
  }
}

/** 连通性测试：发一句极短的文本请求 */
export async function testConnection(cfg: LlmConfig): Promise<string> {
  const ping: PromptMessage[] = [{ role: 'user', text: 'ping' }];
  const opts: StreamOptions = { timeoutMs: 45_000 };
  switch (cfg.provider) {
    case 'anthropic':
      await streamAnthropic(cfg, ping, { ...opts, maxTokens: 16 });
      break;
    case 'gemini':
      await streamGemini(cfg, ping, { ...opts, maxTokens: 16 });
      break;
    default:
      await streamOpenAI(cfg, ping, opts);
  }
  return cfg.model;
}

export async function listModels(cfg: LlmConfig): Promise<string[]> {
  const signal = buildSignal(undefined, 30_000);
  if (cfg.provider === 'anthropic') {
    const res = await fetch(joinUrl(cfg.baseUrl, '/v1/models?limit=100'), {
      headers: anthropicHeaders(cfg),
      signal,
    });
    await ensureOk(res);
    const json = (await res.json()) as any;
    return (json?.data ?? []).map((m: any) => String(m.id)).filter(Boolean);
  }
  if (cfg.provider === 'gemini') {
    const res = await fetch(joinUrl(cfg.baseUrl, '/v1beta/models?pageSize=200'), {
      headers: geminiHeaders(cfg),
      signal,
    });
    await ensureOk(res);
    const json = (await res.json()) as any;
    return (json?.models ?? [])
      .filter((m: any) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
      .map((m: any) => String(m.name).replace(/^models\//, ''))
      .filter(Boolean);
  }
  const res = await fetch(joinUrl(cfg.baseUrl, '/models'), {
    headers: authHeaders(cfg),
    signal,
  });
  await ensureOk(res);
  const json = (await res.json()) as any;
  const list = json?.data ?? json?.models ?? [];
  return list.map((m: any) => String(m.id ?? m.name)).filter(Boolean).sort();
}

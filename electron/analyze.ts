import { isAbort, streamChat } from './llm';
import { generatePrompt, getStatus as getModelStatus } from './localModel';
import {
  buildInventoryMessages,
  buildPromptMessages,
  buildSingleMessages,
} from './prompts';
import { parseLoose } from '../shared/json';
import { isResultUsable, normalizeResult } from '../shared/normalize';
import { buildLocalResult } from '../shared/vision';
import type { AnalyzeEvent, AnalyzeRequest, AnalyzeResult } from '../shared/types';

export interface RunContext {
  emit: (event: AnalyzeEvent) => void;
  signal: AbortSignal;
}

/** 画师署名类片段：模型很爱罗列一长串，最多保留两个 */
const CREDIT_PATTERN = /^(by|art by|artwork by|painted by|photo by|render by|in the style of)\b/i;

/** 去掉小模型常见的重复片段，并限制长度（它喜欢罗列一长串画师名） */
function dedupeSegments(text: string, maxSegments = 16, maxChars = 420): string {
  const parts = text
    .replace(/\s+/g, ' ')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  const seen = new Set<string>();
  const kept: string[] = [];
  let inCredits = false;
  let creditTail = 0;

  for (const part of parts) {
    const key = part.toLowerCase();
    if (seen.has(key)) continue;

    if (!inCredits && CREDIT_PATTERN.test(part)) {
      inCredits = true;
    } else if (inCredits) {
      // 画师署名一旦开始，后面通常是一长串名字，最多再留两个就收尾
      if (creditTail >= 2) break;
      creditTail += 1;
    }

    seen.add(key);
    kept.push(part);
  }

  const joined = kept.slice(0, maxSegments).join(', ');
  if (joined.length <= maxChars) return joined;
  const cut = joined.lastIndexOf(',', maxChars);
  return cut > 0 ? joined.slice(0, cut) : joined.slice(0, maxChars);
}

/**
 * 一次完整的图片分析。
 *
 * 本地测量（mode = local）：只用像素测量，不联网、不调用任何模型。
 *
 * 本地模型（mode = model）：在主进程里直接跑自己训练的 ONNX 模型，模型负责"看懂画面"，
 * 测量值负责"不许写偏"，全程不联网、不需要任何外部服务。
 *
 * AI 模式（mode = ai）：把本地测量结果作为事实约束交给大模型，再由模型补语义。
 * 深度模式下分两步：
 *   1. 逐项清点画面细节，得到结构化的"清点单"；
 *   2. 依据清点单合成提示词，同时把原图再发给模型做一次核对。
 * 这样做的目的是让模型"先看清楚再写"，避免提示词只描述大概。
 */
export async function runAnalysis(req: AnalyzeRequest, ctx: RunContext): Promise<void> {
  const started = Date.now();
  const { config, options, meta, image, report } = req;
  const { emit, signal } = ctx;

  if (options.mode === 'local') {
    if (!report) throw new Error('缺少本地测量结果');
    emit({ type: 'stage', stage: 1, label: '本地测量' });
    const result = buildLocalResult(report, {
      target: options.target,
      language: options.language,
      subject: options.subject,
    });
    emit({ type: 'stage-done', stage: 1, text: '' });
    emit({ type: 'done', result, durationMs: Date.now() - started });
    return;
  }

  if (options.mode === 'model') {
    if (!report) throw new Error('缺少本地测量结果');
    const status = getModelStatus();
    if (!status.ready) {
      throw new Error('本地模型尚未下载，请先在设置中下载模型包');
    }

    emit({ type: 'stage', stage: 1, label: '本地模型生成提示词' });

    let text: string;
    try {
      text = await generatePrompt(image, signal);
    } catch (error) {
      if (isAbort(error)) throw error;
      throw new Error(
        '本地模型推理失败。\n' + (error instanceof Error ? error.message : String(error)),
      );
    }

    const subject = dedupeSegments(text);
    if (!subject) throw new Error('本地模型没有返回内容，请重试');

    const result = buildLocalResult(report, {
      target: options.target,
      // 自训练模型是在英文提示词上训的，输出固定为英文，测量段也用英文以免中英混杂
      language: 'en',
      subject,
    });
    const head = subject.split(',')[0] ?? '';
    result.inventory.summary = `内置模型：${head}${head.length < subject.length ? '…' : ''}（${report.aspect}，${report.brightness.keyLabel}，${report.focus.dofLabel}）`;
    emit({ type: 'stage-done', stage: 1, text });
    emit({ type: 'done', result, durationMs: Date.now() - started });
    return;
  }

  const stream = async (
    stage: 1 | 2,
    messages: ReturnType<typeof buildSingleMessages>,
  ): Promise<string> =>
    streamChat(config, messages, {
      signal,
      maxTokens: 4096,
      onDelta: (text) => emit({ type: 'delta', stage, text }),
    });

  let result: AnalyzeResult;

  if (options.deep) {
    emit({ type: 'stage', stage: 1, label: '逐项清点画面细节' });
    const inventoryText = await stream(
      1,
      buildInventoryMessages(options, meta, image, report),
    );
    emit({ type: 'stage-done', stage: 1, text: inventoryText });

    const inventoryRaw = parseLoose(inventoryText);
    if (!inventoryRaw) {
      throw new Error('模型没有返回可解析的画面清点结果，请重试或更换模型');
    }

    emit({ type: 'stage', stage: 2, label: '合成提示词' });
    const promptText = await stream(
      2,
      buildPromptMessages(options, meta, image, JSON.stringify(inventoryRaw), report),
    );
    emit({ type: 'stage-done', stage: 2, text: promptText });

    const promptRaw = parseLoose(promptText);
    if (!promptRaw) {
      throw new Error('模型没有返回可解析的提示词，请重试或更换模型');
    }

    result = normalizeResult({ inventory: inventoryRaw, prompt: promptRaw });
  } else {
    emit({ type: 'stage', stage: 1, label: '分析画面并生成提示词' });
    const text = await stream(1, buildSingleMessages(options, meta, image, report));
    emit({ type: 'stage-done', stage: 1, text });

    const raw = parseLoose(text);
    if (!raw) {
      throw new Error('模型没有返回可解析的结果，请重试或更换模型');
    }
    result = normalizeResult(raw);
  }

  if (!isResultUsable(result)) {
    throw new Error('模型返回的结果为空，请重试或更换模型');
  }

  emit({ type: 'done', result: { ...result, report }, durationMs: Date.now() - started });
}

export { isAbort };

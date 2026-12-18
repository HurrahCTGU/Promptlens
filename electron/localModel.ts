/**
 * 内置本地模型：在主进程里直接跑 ONNX，不需要 Python、不需要联网。
 *
 * 模型是自己用 LoRA 微调的 SmolVLM-500M，训练与导出流程见 training/。
 * 权重不塞进安装包（310MB），首次使用时从 GitHub Release 下载到用户目录。
 */

import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

/** 模型包的版本号，与 training/ 导出的产物对应；换模型时递增 */
export const MODEL_VERSION = 'v1';

/**
 * 模型包的下载地址（GitHub Release 资产）。
 *
 * 可用环境变量 PROMPTLENS_MODEL_URL 覆盖：国内网络访问 GitHub 慢时，
 * 可以把模型包放到任意静态文件服务上，再指向它。
 */
export const MODEL_BASE_URL =
  process.env.PROMPTLENS_MODEL_URL ??
  'https://github.com/HurrahCTGU/Promptlens/releases/download/model-v1';

/**
 * 模型包的文件清单。
 *
 * path 是下载到本机后的相对路径（transformers.js 要求 onnx 权重在 onnx/ 子目录），
 * asset 是发布到 GitHub Release 上的资产名——Release 资产不允许带目录，所以用扁平命名。
 */
export const MODEL_FILES: Array<{ path: string; asset: string; size: number }> = [
  { path: 'config.json', asset: 'config.json', size: 7339 },
  { path: 'generation_config.json', asset: 'generation_config.json', size: 136 },
  { path: 'preprocessor_config.json', asset: 'preprocessor_config.json', size: 486 },
  { path: 'processor_config.json', asset: 'processor_config.json', size: 68 },
  { path: 'tokenizer.json', asset: 'tokenizer.json', size: 3548256 },
  { path: 'tokenizer_config.json', asset: 'tokenizer_config.json', size: 28336 },
  { path: 'special_tokens_map.json', asset: 'special_tokens_map.json', size: 1069 },
  { path: 'added_tokens.json', asset: 'added_tokens.json', size: 4739 },
  { path: 'vocab.json', asset: 'vocab.json', size: 800662 },
  { path: 'merges.txt', asset: 'merges.txt', size: 466391 },
  { path: 'chat_template.json', asset: 'chat_template.json', size: 516 },
  {
    path: 'onnx/vision_encoder_q4.onnx',
    asset: 'onnx-vision_encoder_q4.onnx',
    size: 57667387,
  },
  {
    path: 'onnx/decoder_model_merged_q4.onnx',
    asset: 'onnx-decoder_model_merged_q4.onnx',
    size: 205229660,
  },
  {
    path: 'onnx/embed_tokens_quantized.onnx',
    asset: 'onnx-embed_tokens_quantized.onnx',
    size: 47309240,
  },
];

/** 训练时使用的指令，推理必须保持一致 */
const INSTRUCTION =
  'Write a detailed text-to-image prompt that would reproduce this image. ' +
  'Describe the subject, its appearance and materials, the scene, the composition, ' +
  'the lighting and the style. Output only the prompt.';

export interface ModelStatus {
  /** 模型包是否完整可用 */
  ready: boolean;
  /** 已下载的字节数 */
  downloadedBytes: number;
  /** 模型包总字节数（未知时为 0） */
  totalBytes: number;
  /** 缺失的文件 */
  missing: string[];
  /** 模型所在目录 */
  directory: string;
  /** 是否正在下载 */
  downloading: boolean;
}

export interface DownloadProgress {
  file: string;
  received: number;
  total: number;
  /** 整体进度 0–1 */
  overall: number;
}

/* -------------------------------------------------------------------------- */
/*                                   路径                                     */
/* -------------------------------------------------------------------------- */

export function modelDirectory(): string {
  return path.join(app.getPath('userData'), 'models', `promptlens-${MODEL_VERSION}`);
}

function fileSize(target: string): number {
  try {
    return fs.statSync(target).size;
  } catch {
    return 0;
  }
}

/** 检查模型包是否完整 */
export function getStatus(): ModelStatus {
  const directory = modelDirectory();
  const missing: string[] = [];
  let downloadedBytes = 0;

  for (const file of MODEL_FILES) {
    const target = path.join(directory, file.path);
    const size = fileSize(target);
    if (size <= 0 || (file.size > 0 && size !== file.size)) {
      missing.push(file.path);
    } else {
      downloadedBytes += size;
    }
  }

  return {
    ready: missing.length === 0,
    downloadedBytes,
    totalBytes: MODEL_FILES.reduce((sum, file) => sum + file.size, 0),
    missing,
    directory,
    downloading: false,
  };
}

/* -------------------------------------------------------------------------- */
/*                                   下载                                     */
/* -------------------------------------------------------------------------- */

let downloadController: AbortController | null = null;

export function cancelDownload(): void {
  downloadController?.abort();
  downloadController = null;
}

/**
 * 下载模型包到用户目录。
 *
 * 逐个文件下载并写入临时文件，完整后才改名，避免中断留下半个文件被误判为可用。
 */
export async function downloadModel(
  onProgress: (progress: DownloadProgress) => void,
  baseUrl = MODEL_BASE_URL,
): Promise<void> {
  if (downloadController) throw new Error('模型正在下载中');
  const controller = new AbortController();
  downloadController = controller;

  const directory = modelDirectory();
  fs.mkdirSync(path.join(directory, 'onnx'), { recursive: true });

  const totalBytes = MODEL_FILES.reduce((sum, file) => sum + file.size, 0);
  let completedBytes = 0;

  try {
    for (const file of MODEL_FILES) {
      const target = path.join(directory, file.path);
      if (fileSize(target) > 0) {
        completedBytes += fileSize(target);
        continue;
      }

      fs.mkdirSync(path.dirname(target), { recursive: true });
      const temp = `${target}.part`;

      const response = await fetch(`${baseUrl}/${file.asset}`, { signal: controller.signal });
      if (!response.ok || !response.body) {
        throw new Error(`下载 ${file.path} 失败（HTTP ${response.status}）`);
      }

      const fileTotal = Number(response.headers.get('content-length') ?? 0) || file.size;
      const expected = file.size || fileTotal;
      let received = 0;

      const stream = fs.createWriteStream(temp);
      const reader = response.body.getReader();

      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            stream.write(value);
            received += value.byteLength;
            const knownTotal = totalBytes || fileTotal;
            onProgress({
              file: file.path,
              received,
              total: fileTotal,
              overall: knownTotal ? (completedBytes + received) / knownTotal : 0,
            });
          }
        }
      } finally {
        await new Promise<void>((resolve, reject) => {
          stream.end((error?: Error | null) => (error ? reject(error) : resolve()));
        });
      }

      if (received < expected) {
        fs.rmSync(temp, { force: true });
        throw new Error(`${file.path} 下载不完整（${received}/${expected}）`);
      }

      fs.renameSync(temp, target);
      completedBytes += received;
    }
  } finally {
    downloadController = null;
  }

  const status = getStatus();
  if (!status.ready) {
    throw new Error(`模型文件不完整，缺少：${status.missing.join('、')}`);
  }
}

/** 删除已下载的模型包 */
export function removeModel(): void {
  fs.rmSync(modelDirectory(), { recursive: true, force: true });
  loaded = null;
}

/* -------------------------------------------------------------------------- */
/*                                   推理                                     */
/* -------------------------------------------------------------------------- */

interface LoadedModel {
  processor: any;
  tokenizer: any;
  model: any;
}

let loaded: LoadedModel | null = null;
let loading: Promise<LoadedModel> | null = null;

async function load(): Promise<LoadedModel> {
  if (loaded) return loaded;
  if (loading) return loading;

  const status = getStatus();
  if (!status.ready) {
    throw new Error('本地模型尚未下载，请先在设置中下载模型包');
  }

  loading = (async () => {
    // 动态引入：模型模块体积大且含原生依赖，延后加载可加快启动
    const transformers: any = await import('@huggingface/transformers');
    const { AutoProcessor, AutoTokenizer, SmolVLMForConditionalGeneration, env } = transformers;

    const directory = modelDirectory();
    env.localModelPath = path.dirname(directory) + path.sep;
    env.allowRemoteModels = false;
    env.allowLocalModels = true;

    const modelId = path.basename(directory);

    const processor = await AutoProcessor.from_pretrained(modelId);
    const tokenizer = await AutoTokenizer.from_pretrained(modelId);
    const model = await SmolVLMForConditionalGeneration.from_pretrained(modelId, {
      dtype: {
        embed_tokens: 'q8',
        vision_encoder: 'q4',
        decoder_model_merged: 'q4',
      },
      device: 'cpu',
    });

    // 与训练时保持一致：不切分、固定 512×512
    const imageProcessor = processor.image_processor;
    if (imageProcessor?.config) {
      imageProcessor.config.do_image_splitting = false;
      imageProcessor.config.size = { height: 512, width: 512 };
      if (imageProcessor.config.max_image_size) {
        imageProcessor.config.max_image_size = { longest_edge: 512 };
      }
    }

    loaded = { processor, tokenizer, model };
    return loaded;
  })();

  try {
    return await loading;
  } finally {
    loading = null;
  }
}

/** 预热模型（首次加载约 1–2 秒） */
export async function warmUp(): Promise<void> {
  await load();
}

/** 把 data URL 解成 Blob——RawImage.read 不认 data: 协议 */
function dataUrlToBlob(dataUrl: string): Blob {
  const match = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(dataUrl);
  if (!match) throw new Error('图片数据格式无法识别');

  const mime = match[1] || 'image/png';
  const payload = match[3] ?? '';
  const buffer = match[2]
    ? Buffer.from(payload, 'base64')
    : Buffer.from(decodeURIComponent(payload), 'utf8');

  return new Blob([buffer], { type: mime });
}

/**
 * 用本地模型看图写提示词。
 *
 * @param imageDataUrl 图片的 data URL
 * @param signal 用于取消
 */
export async function generatePrompt(imageDataUrl: string, signal?: AbortSignal): Promise<string> {
  const { processor, tokenizer, model } = await load();

  if (signal?.aborted) throw new Error('已取消');

  const { RawImage } = await import('@huggingface/transformers');
  const image = await RawImage.fromBlob(dataUrlToBlob(imageDataUrl));

  const messages = [
    {
      role: 'user',
      content: [{ type: 'image' }, { type: 'text', text: INSTRUCTION }],
    },
  ];

  const text = processor.apply_chat_template(messages, { add_generation_prompt: true });
  const inputs = await processor(text, [image]);

  if (signal?.aborted) throw new Error('已取消');

  const generated = await model.generate({
    ...inputs,
    max_new_tokens: 160,
    do_sample: false,
    // 小模型贪心解码容易陷入重复循环，这两项能明显改善
    no_repeat_ngram_size: 4,
    repetition_penalty: 1.1,
  });

  if (signal?.aborted) throw new Error('已取消');

  const promptLength = inputs.input_ids.dims[1];
  const sequences: number[][] = generated.tolist();
  const decoded: string[] = tokenizer.batch_decode(
    sequences.map((sequence) => sequence.slice(promptLength)),
    { skip_special_tokens: true },
  );

  return decoded[0]?.trim() ?? '';
}

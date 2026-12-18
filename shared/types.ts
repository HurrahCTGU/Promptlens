/**
 * 主进程与渲染进程共享的类型定义（仅类型，无运行时代码）。
 */

export type ProviderId = 'openai' | 'anthropic' | 'gemini';

/** 生图目标模型（决定提示词的写法与参数） */
export type TargetId = 'generic' | 'midjourney' | 'sd' | 'flux' | 'gptimage';

export type DetailLevel = 'concise' | 'standard' | 'detailed';

export type ThemeMode = 'system' | 'light' | 'dark';

export interface LlmConfig {
  provider: ProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AnalyzeOptions {
  /** local：纯本地测量；model：本地自训练模型；ai：云端/本地大模型接口 */
  mode: 'local' | 'model' | 'ai';
  target: TargetId;
  /** 提示词语言；部分目标模型强制英文 */
  language: 'zh' | 'en';
  detail: DetailLevel;
  /** 是否生成负面提示词 */
  negative: boolean;
  /** 深度模式：先逐项清点画面，再合成提示词 */
  deep: boolean;
  /** 用户手动补充的主体描述 */
  subject: string;
  /** 用户的额外要求 */
  extra: string;
}

export interface ImageMeta {
  width: number;
  height: number;
  /** 规范化后的宽高比，如 "3:4" */
  aspect: string;
  mime: string;
  bytes: number;
}

/* ------------------------------ 画面清点（阶段一） ------------------------------ */

export interface ColorSwatch {
  name: string;
  hex: string;
  role: string;
}

export interface Inventory {
  summary: string;
  subject: {
    main: string;
    details: string[];
    materials: string[];
    text_in_image: string;
  };
  environment: {
    scene: string;
    background: string;
    foreground: string;
    props: string[];
    time_weather: string;
  };
  composition: {
    shot_size: string;
    angle: string;
    placement: string;
    depth: string;
    lines: string;
  };
  lighting: {
    type: string;
    direction: string;
    quality: string;
    highlights_shadows: string;
    color_temperature: string;
  };
  color: {
    palette: ColorSwatch[];
    saturation: string;
    contrast: string;
    grading: string;
  };
  camera: {
    lens: string;
    focus: string;
    exposure_motion: string;
    texture: string;
  };
  style: {
    medium: string;
    genre: string;
    references: string;
    post_processing: string;
  };
  mood: string;
  uncertainties: string[];
}

/* ------------------------------ 提示词（阶段二） ------------------------------ */

export interface PromptResult {
  prompt: string;
  negative_prompt: string;
  tags: string[];
  parameters: {
    aspect_ratio: string;
    style_params: string;
    notes: string;
  };
  reproduction_tips: string[];
  fidelity_notes: string[];
}

export interface AnalyzeResult {
  inventory: Inventory;
  prompt: PromptResult;
  /** 本地图像测量结果（不依赖任何模型） */
  report?: VisionReport;
}

/* ------------------------------ 本地测量 ------------------------------ */

export interface PaletteEntry {
  hex: string;
  name: string;
  /** 英文色名，用于英文提示词 */
  nameEn?: string;
  /** 占比 0–1 */
  share: number;
  role: string;
}

export type Level3 = 'low' | 'medium' | 'high';

export interface VisionReport {
  width: number;
  height: number;
  aspect: string;
  orientation: 'landscape' | 'portrait' | 'square';
  palette: PaletteEntry[];
  brightness: {
    mean: number;
    shadows: number;
    midtones: number;
    highlights: number;
    key: Level3;
    keyLabel: string;
  };
  contrast: { rms: number; level: Level3; label: string };
  saturation: { mean: number; level: Level3; label: string };
  temperature: { value: number; label: 'warm' | 'neutral' | 'cool'; text: string };
  focus: {
    region: string;
    regionEn: string;
    sharpShare: number;
    blurShare: number;
    dof: Level3;
    dofLabel: string;
    dofEn: string;
  };
  composition: {
    edgeCentroid: string;
    edgeCentroidEn: string;
    symmetry: number;
    symmetric: boolean;
    negativeSpace: number;
    label: string;
  };
  light: { highlightRegion: string; highlightRegionEn: string; direction: string; directionEn: string };
  texture: { grain: number; grainLabel: string; grainEn: string; vignette: number; vignetteLabel: string };
  flags: string[];
}

/* ------------------------------ 运行时事件 ------------------------------ */

export type AnalyzeEvent =
  | { type: 'stage'; stage: 1 | 2; label: string }
  | { type: 'delta'; stage: 1 | 2; text: string }
  | { type: 'stage-done'; stage: 1 | 2; text: string }
  | { type: 'done'; result: AnalyzeResult; durationMs: number }
  | { type: 'error'; message: string; stage?: 1 | 2 }
  | { type: 'cancelled' };

export interface AnalyzeRequest {
  id: string;
  config: LlmConfig;
  /** 形如 data:image/jpeg;base64,... */
  image: string;
  meta: ImageMeta;
  options: AnalyzeOptions;
  /** 渲染进程算好的本地测量结果 */
  report?: VisionReport;
}

/** 内置本地模型包的状态 */
export interface LocalModelStatus {
  ready: boolean;
  downloadedBytes: number;
  totalBytes: number;
  missing: string[];
  directory: string;
  downloading: boolean;
}

/** 模型包下载进度 */
export interface LocalModelProgress {
  file: string;
  received: number;
  total: number;
  overall: number;
}

export interface TestResult {
  ok: boolean;
  message: string;
  ms: number;
}

export interface ModelsResult {
  ok: boolean;
  models: string[];
  message?: string;
}

/* ------------------------------ 设置与历史 ------------------------------ */

export interface AppSettings {
  provider: ProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  theme: ThemeMode;
  options: AnalyzeOptions;
}

export interface HistoryEntry {
  id: string;
  createdAt: number;
  /** 缩略图 data URL */
  thumb: string;
  meta: ImageMeta;
  options: AnalyzeOptions;
  model: string;
  provider: ProviderId;
  durationMs: number;
  result: AnalyzeResult;
}

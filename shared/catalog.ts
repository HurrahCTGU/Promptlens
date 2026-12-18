import type { ProviderId, TargetId } from './types';

export interface TargetSpec {
  id: TargetId;
  name: string;
  /** 简短说明，展示在选择器里 */
  hint: string;
  /** 目标模型是否只接受英文提示词 */
  forceEnglish: boolean;
  /** 是否支持负面提示词 */
  supportsNegative: boolean;
}

export const TARGETS: TargetSpec[] = [
  {
    id: 'generic',
    name: '通用',
    hint: '自然语言描述，适配多数文生图模型',
    forceEnglish: false,
    supportsNegative: true,
  },
  {
    id: 'midjourney',
    name: 'Midjourney',
    hint: '逗号短语 + --ar 等参数',
    forceEnglish: true,
    supportsNegative: true,
  },
  {
    id: 'sd',
    name: 'Stable Diffusion',
    hint: 'Tag 堆叠 + 权重 + 负面提示词',
    forceEnglish: true,
    supportsNegative: true,
  },
  {
    id: 'flux',
    name: 'Flux',
    hint: '连贯长句描述，不支持负面提示词',
    forceEnglish: true,
    supportsNegative: false,
  },
  {
    id: 'gptimage',
    name: 'GPT Image / DALL·E',
    hint: '段落式描述，含画面文字内容',
    forceEnglish: true,
    supportsNegative: true,
  },
];

export function getTarget(id: TargetId): TargetSpec {
  return TARGETS.find((t) => t.id === id) ?? TARGETS[0];
}

export interface ProviderPreset {
  id: string;
  name: string;
  provider: ProviderId;
  baseUrl: string;
  model: string;
  /** 申请 API Key 的页面 */
  keyUrl?: string;
  /** 本地服务无需 Key */
  keyOptional?: boolean;
  note?: string;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1',
    keyUrl: 'https://platform.openai.com/api-keys',
    note: '追求更高精度可改用 gpt-5.4 / gpt-6-astra 等更强的视觉模型',
  },
  {
    id: 'anthropic',
    name: 'Anthropic Claude',
    provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    model: 'claude-sonnet-5-5',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    note: '画面细节描述最强的选择之一；更高精度可用 claude-opus-5-5',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    model: 'gemini-3.8-flash',
    keyUrl: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'siliconflow',
    name: '硅基流动',
    provider: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-VL-72B-Instruct',
    keyUrl: 'https://cloud.siliconflow.cn/account/ak',
  },
  {
    id: 'dashscope',
    name: '阿里云百炼',
    provider: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-vl-max',
    keyUrl: 'https://bailian.console.aliyun.com/',
  },
  {
    id: 'zhipu',
    name: '智谱 GLM',
    provider: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4v-plus',
    keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
  },
  {
    id: 'ark',
    name: '火山方舟（豆包）',
    provider: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: '',
    keyUrl: 'https://console.volcengine.com/ark',
    note: '模型一栏填写你在方舟创建的推理接入点 ID（ep-xxxx），而非模型名',
  },
  {
    id: 'moonshot',
    name: 'Moonshot Kimi',
    provider: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k-vision-preview',
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
  },
  {
    id: 'ollama',
    name: 'Ollama（本地）',
    provider: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5vl:7b',
    keyOptional: true,
    note: '完全离线，图片不出本机；需先 ollama pull 一个视觉模型',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio（本地）',
    provider: 'openai',
    baseUrl: 'http://localhost:1234/v1',
    model: '',
    keyOptional: true,
    note: '在 LM Studio 中加载视觉模型并启动本地服务',
  },
  {
    id: 'custom',
    name: '自定义（OpenAI 兼容）',
    provider: 'openai',
    baseUrl: '',
    model: '',
    note: '任何兼容 /chat/completions 且支持图片输入的接口',
  },
];

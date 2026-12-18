import { getTarget } from '../shared/catalog';
import { describeReportForModel } from '../shared/vision';
import type { AnalyzeOptions, ImageMeta, VisionReport } from '../shared/types';

/** 一条聊天消息；image 为 data URL（可选） */
export interface PromptMessage {
  role: 'system' | 'user';
  text: string;
  image?: string;
}

/* -------------------------------------------------------------------------- */
/*                                   JSON 结构                                 */
/* -------------------------------------------------------------------------- */

export const INVENTORY_SCHEMA = `{
  "summary": "一句话说明画面内容与整体风格",
  "subject": {
    "main": "主体是什么、数量、姿态、朝向、在画面中的位置与占比",
    "details": ["逐条列出可见细节：外貌/服装/配件/形状/状态，每条一个要点"],
    "materials": ["材质与质感，如：磨砂金属、湿润反光、粗糙水泥、细密织物纹理"],
    "text_in_image": "画面中的文字/标志/水印，逐字转写并说明位置与字体风格；没有则填空字符串"
  },
  "environment": {
    "scene": "所处场景或空间类型",
    "background": "背景内容与层次",
    "foreground": "前景元素",
    "props": ["道具与陈设"],
    "time_weather": "时间、天气、季节等可见线索"
  },
  "composition": {
    "shot_size": "景别（特写/近景/中景/全景/远景）",
    "angle": "机位角度与视角（平视/俯拍/仰拍/鸟瞰/斜角）",
    "placement": "主体在九宫格中的位置、留白方向与面积占比",
    "depth": "前景/中景/背景的纵深关系与虚实",
    "lines": "引导线、对称、三分、框架等构图手法"
  },
  "lighting": {
    "type": "光源类型（自然光/人造光/混合）",
    "direction": "光位（顺光/侧光/逆光/顶光/底光/伦勃朗光等）与大致方位",
    "quality": "硬光/柔光、对比强弱",
    "highlights_shadows": "高光与阴影的具体落点",
    "color_temperature": "色温倾向（暖/冷/混合）"
  },
  "color": {
    "palette": [{ "name": "色名", "hex": "#RRGGBB", "role": "主色/辅色/点缀/背景" }],
    "saturation": "饱和度",
    "contrast": "对比度",
    "grading": "调色与色调风格"
  },
  "camera": {
    "lens": "估计焦段与视角特征，并给出判断依据",
    "focus": "对焦点与景深",
    "exposure_motion": "曝光与运动模糊",
    "texture": "颗粒、噪点、锐度、压缩痕迹"
  },
  "style": {
    "medium": "媒介（照片/3D 渲染/油画/水彩/插画/像素/UI 截图等）",
    "genre": "题材与流派",
    "references": "可类比的风格、流派、艺术家或渲染引擎（仅在有把握时填写）",
    "post_processing": "后期痕迹（暗角、胶片色、HDR、锐化、柔焦等）"
  },
  "mood": "情绪与氛围",
  "uncertainties": ["无法确认或只能推测的细节"]
}`;

export const PROMPT_SCHEMA = `{
  "prompt": "主提示词",
  "negative_prompt": "负面提示词；不需要则填空字符串",
  "tags": ["8-15 个检索关键词"],
  "parameters": {
    "aspect_ratio": "最接近原图的宽高比，如 3:4",
    "style_params": "模型专属参数的原样字符串，如 --v 6.1 --s 250；没有则填空字符串",
    "notes": "参数使用说明，一句话"
  },
  "reproduction_tips": ["1-3 条提升复现度的建议，如参考图、风格权重、局部重绘"],
  "fidelity_notes": ["提示词中哪些部分最容易在生成时丢失或偏移，以及如何补救"]
}`;

/* -------------------------------------------------------------------------- */
/*                                   规则片段                                 */
/* -------------------------------------------------------------------------- */

const INVENTORY_RULES = `清点原则：
1. 只写画面中确实可见的内容。看不到的、靠猜的，一律写进 uncertainties，绝不脑补。
2. 精确优先于文采。写"钴蓝色粗针织开衫，麻花纹理，袖口卷至小臂中部"，不要写"穿着蓝色毛衣"。
3. 颜色给出近似色名并尽量附 HEX（如 #2F4F8F），主色、辅色、点缀色分别标注。
4. 数量、位置、朝向、比例、遮挡关系必须明确；位置用九宫格描述（如"主体位于画面左中，约占画幅三分之一"）。
5. 画面中出现的文字、标志、水印逐字转写，并说明位置与字体风格。
6. 材质与质感单独列出（磨砂、镜面、织物纹理、皮肤质感、水珠、灰尘等）。
7. 禁止使用评价性词汇：漂亮、惊艳、高质量、细节丰富、完美构图等。
8. 估计镜头参数时给出判断依据（如"背景明显虚化且无畸变，判断为 85mm 左右"），不确定就写进 uncertainties。`;

const PROMPT_RULES = `铁律（违反任何一条都算失败）：
1. 不遗漏：清点单里每一条可见细节都必须落到提示词中。禁止用"等""各种""若干"概括。
2. 不空泛：禁止出现不可验证的词——beautiful、masterpiece、best quality、8k、highly detailed、stunning、好看、精致、细节丰富、质感高级等。除非目标模型的格式另有要求。
3. 具体：颜色写具体色名（必要时附 HEX）；数量、位置、朝向、大小比例写明；材质写清；光线写明方向与性质。
4. 有顺序：按权重从高到低排列——主体 → 细节与动作 → 环境与背景 → 构图与机位 → 光线 → 色彩 → 材质 → 风格与媒介 → 镜头参数 → 氛围。
5. 可复现：每句话都应能改变生成结果。自检——删掉这句话，画面是否会明显偏离？不会，就删掉。
6. 忠于原图：不要添加清点单里没有的内容，不要"优化"画面，不要加入个人审美偏好。
7. 画面中的文字必须写明内容、字体风格、位置与大小。`;

const OUTPUT_RULES = `输出要求：
- 只输出一个 JSON 对象，不要任何解释文字，不要 Markdown 代码块。
- 字段名与结构必须与给定结构完全一致；没有内容的字段填空字符串或空数组，不要省略字段。
- JSON 字符串内的换行请用 \\n 转义，不要输出原始换行；不要使用注释或尾随逗号。`;

const TARGET_RULES: Record<string, string> = {
  generic: `- prompt 用自然语言描述，由逗号分隔的短语或完整分句组成，按权重从高到低排列。
- 不要使用任何模型专属参数；style_params 填空字符串。`,
  midjourney: `- prompt 必须是英文，用逗号分隔的短语，不要写完整句子；关键要素放在最前面。
- 不要在 prompt 正文里写 --no，负面内容放在 negative_prompt 字段。
- style_params 给出可直接拼在 prompt 末尾的参数，例如 "--ar 3:4 --v 6.1 --s 250 --style raw"。`,
  sd: `- prompt 必须是英文 tag 堆叠，逗号分隔；重要元素用 (tag:1.2) 形式加权，权重范围 1.1–1.4，不要滥用。
- negative_prompt 必须写满：通用低质量项 + 本图需要规避的易错项。
- style_params 给出建议的采样参数，例如 "steps 30, CFG 6, sampler DPM++ 2M Karras"。`,
  flux: `- prompt 必须是英文自然语言长段落，语句连贯，像给摄影师写拍摄说明；不要 tag 堆叠，不要权重括号。
- 该模型不支持负面提示词，negative_prompt 必须填空字符串。
- style_params 填空字符串。`,
  gptimage: `- prompt 必须是英文自然语言，1–3 段，按"主体与细节 → 构图与机位 → 光线与色彩 → 风格与镜头"组织。
- 若画面含文字，必须写明文字内容、字体风格、位置与大小。
- style_params 填空字符串。`,
};

const LENGTH_RULES: Record<string, string> = {
  concise: 'prompt 控制在 60 词以内（中文 90 字以内），只保留对画面影响最大的信息。',
  standard: 'prompt 控制在 100–150 词（中文 130–200 字）。',
  detailed: 'prompt 控制在 180–300 词（中文 260–420 字），把清点单中的细节全部写入，宁可信息密度高，也不要凑字数。',
};

function targetBlock(opts: AnalyzeOptions): string {
  const spec = getTarget(opts.target);
  return `【目标模型：${spec.name}】\n${TARGET_RULES[opts.target] ?? TARGET_RULES.generic}`;
}

function negativeBlock(opts: AnalyzeOptions): string {
  const spec = getTarget(opts.target);
  if (!spec.supportsNegative || !opts.negative) {
    return '【负面提示词】不需要，negative_prompt 填空字符串。';
  }
  return `【负面提示词】negative_prompt 需包含三部分，用逗号分隔的短词写成：
1) 本图容易生成错的点（如多余的手指、错误的文字、变形的肢体）；
2) 与画面风格相反的元素（写实照片则排除 cartoon、illustration、painting 等）；
3) 通用低质量项。`;
}

function languageBlock(opts: AnalyzeOptions): string {
  const spec = getTarget(opts.target);
  const lang = spec.forceEnglish ? 'en' : opts.language;
  return lang === 'en'
    ? '【语言】prompt、negative_prompt、tags 使用英文；其余说明性字段使用中文。'
    : '【语言】prompt、negative_prompt、tags 使用中文（颜色、镜头参数等专有名词可保留英文）；其余说明性字段也使用中文。';
}

function extraBlock(opts: AnalyzeOptions): string {
  const extra = opts.extra.trim();
  return extra ? `\n【用户额外要求（必须满足）】\n${extra}\n` : '';
}

function subjectBlock(opts: AnalyzeOptions): string {
  const subject = opts.subject.trim();
  return subject
    ? `\n【用户给出的主体描述（以此为起点，不要改变其含义）】\n${subject}\n`
    : '';
}

function metaLine(meta: ImageMeta): string {
  return `图片实际尺寸 ${meta.width}×${meta.height}，宽高比 ${meta.aspect}。`;
}

/** 本地测量结果：作为不可违背的事实约束交给模型 */
function reportBlock(report?: VisionReport): string {
  if (!report) return '';
  return `\n【本地图像测量结果（客观数据，必须如实遵守）】\n${describeReportForModel(report)}\n
要求：颜色使用上面给出的色名与 HEX；主体位置、景深、曝光与光线按测量值描述；不要写出与测量结果矛盾的内容。\n`;
}

/* -------------------------------------------------------------------------- */
/*                                   对外接口                                 */
/* -------------------------------------------------------------------------- */

/** 阶段一：逐项清点画面 */
export function buildInventoryMessages(
  opts: AnalyzeOptions,
  meta: ImageMeta,
  image: string,
  report?: VisionReport,
): PromptMessage[] {
  const system = `你是一位极其严谨的视觉分析专家。你的任务是把一张图片拆解成一份可复现的视觉清单，像给美术指导、摄影师和后期师写拆解单一样精确。

${INVENTORY_RULES}

${OUTPUT_RULES}

JSON 结构：
${INVENTORY_SCHEMA}`;

  const user = `请对这张图片做逐项清点。${metaLine(meta)}${reportBlock(report)}${subjectBlock(opts)}${extraBlock(opts)}
严格按给定 JSON 结构输出，所有字符串使用中文。`;

  return [
    { role: 'system', text: system },
    { role: 'user', text: user, image },
  ];
}

/** 阶段二：依据清点单合成提示词 */
export function buildPromptMessages(
  opts: AnalyzeOptions,
  meta: ImageMeta,
  image: string,
  inventoryJson: string,
  report?: VisionReport,
): PromptMessage[] {
  const system = `你是一位资深的 AI 绘画提示词工程师。你的任务是：根据一份画面清点单，写出能让文生图模型生成高度相似画面的提示词。

${PROMPT_RULES}

${targetBlock(opts)}

【长度】${LENGTH_RULES[opts.detail] ?? LENGTH_RULES.standard}

${negativeBlock(opts)}

${languageBlock(opts)}

${OUTPUT_RULES}

JSON 结构：
${PROMPT_SCHEMA}`;

  const user = `以下是对目标图片的逐项清点结果（JSON）：

${inventoryJson}

${metaLine(meta)}${reportBlock(report)}${subjectBlock(opts)}${extraBlock(opts)}
请据此写出提示词。同时对照你看到的原图核对清点单，若清点单与画面不符，以画面为准。`;

  return [
    { role: 'system', text: system },
    { role: 'user', text: user, image },
  ];
}

/** 快速模式：一次调用同时产出清点单与提示词 */
export function buildSingleMessages(
  opts: AnalyzeOptions,
  meta: ImageMeta,
  image: string,
  report?: VisionReport,
): PromptMessage[] {
  const system = `你是一位极其严谨的视觉分析专家，同时是资深的 AI 绘画提示词工程师。请对用户给出的图片：先在内部逐项清点所有可复现的视觉信息，再据此写出能让文生图模型生成高度相似画面的提示词。

${INVENTORY_RULES}

${PROMPT_RULES}

${targetBlock(opts)}

【长度】${LENGTH_RULES[opts.detail] ?? LENGTH_RULES.standard}

${negativeBlock(opts)}

${languageBlock(opts)}

${OUTPUT_RULES}

输出一个 JSON 对象，结构为：
{
  "inventory": ${INVENTORY_SCHEMA.split('\n').join('\n  ')},
  "prompt": ${PROMPT_SCHEMA.split('\n').join('\n  ')}
}`;

  const user = `请分析这张图片并给出提示词。${metaLine(meta)}${reportBlock(report)}${subjectBlock(opts)}${extraBlock(opts)}`;

  return [
    { role: 'system', text: system },
    { role: 'user', text: user, image },
  ];
}

import { getTarget } from '@shared/catalog';
import { describeReportForModel } from '@shared/vision';
import type { AnalyzeOptions, AnalyzeResult, ImageMeta } from '@shared/types';

export function formatTime(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) return `今天 ${time}`;
  const sameYear = date.getFullYear() === now.getFullYear();
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return sameYear ? `${day} ${time}` : `${date.getFullYear()}-${day} ${time}`;
}

export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/** 统计信息量：中文按字、英文按词 */
export function countUnits(text: string): string {
  if (!text) return '0';
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const words = (text.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9][\w'’-]*/g) ?? []).length;
  if (cjk > words) return `${cjk} 字`;
  return `${words} 词`;
}

export function countUnitsNumber(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const words = (text.replace(/[\u4e00-\u9fff]/g, ' ').match(/[A-Za-z0-9][\w'’-]*/g) ?? []).length;
  return cjk > words ? cjk : words;
}

function pushList(lines: string[], title: string, items: string[]): void {
  if (!items.length) return;
  lines.push('', `### ${title}`, '');
  for (const item of items) lines.push(`- ${item}`);
}

export function toMarkdown(
  result: AnalyzeResult,
  options: AnalyzeOptions,
  meta: ImageMeta,
  model: string,
): string {
  const { inventory, prompt } = result;
  const target = getTarget(options.target);
  const lines: string[] = ['# PromptLens 分析结果', ''];

  lines.push(`- 目标模型：${target.name}`);
  lines.push(`- 分析方式：${options.mode === 'local' ? '本地测量（不联网）' : 'AI 增强'}`);
  lines.push(`- 提示词语言：${target.forceEnglish || options.language === 'en' ? '英文' : '中文'}`);
  lines.push(`- 详尽度：${{ concise: '简洁', standard: '标准', detailed: '详尽' }[options.detail]}`);
  lines.push(`- 分析模型：${options.mode === 'local' ? '无（本地测量）' : model}`);
  lines.push(`- 图片：${meta.width}×${meta.height}（${meta.aspect}）`);
  lines.push(`- 时间：${new Date().toLocaleString('zh-CN')}`);

  lines.push('', '## 提示词', '', prompt.prompt || '（空）');

  if (prompt.negative_prompt) {
    lines.push('', '## 负面提示词', '', prompt.negative_prompt);
  }

  lines.push('', '## 参数建议', '');
  lines.push(`- 宽高比：${prompt.parameters.aspect_ratio || meta.aspect}`);
  if (prompt.parameters.style_params) lines.push(`- 模型参数：${prompt.parameters.style_params}`);
  if (prompt.parameters.notes) lines.push(`- 说明：${prompt.parameters.notes}`);

  if (prompt.tags.length) {
    lines.push('', '## 关键词', '', prompt.tags.join('、'));
  }

  if (result.report) {
    lines.push('', '## 本地测量', '', describeReportForModel(result.report));
  }

  lines.push('', '## 画面拆解', '');
  if (inventory.summary) lines.push(inventory.summary, '');

  const section = (title: string, pairs: Array<[string, string]>) => {
    const rows = pairs.filter(([, value]) => value);
    if (!rows.length) return;
    lines.push(`### ${title}`, '');
    for (const [label, value] of rows) lines.push(`- ${label}：${value}`);
    lines.push('');
  };

  section('主体', [
    ['主体', inventory.subject.main],
    ['画面文字', inventory.subject.text_in_image],
  ]);
  pushList(lines, '主体细节', inventory.subject.details);
  pushList(lines, '材质', inventory.subject.materials);
  section('环境', [
    ['场景', inventory.environment.scene],
    ['背景', inventory.environment.background],
    ['前景', inventory.environment.foreground],
    ['时间/天气', inventory.environment.time_weather],
  ]);
  pushList(lines, '道具', inventory.environment.props);
  section('构图', [
    ['景别', inventory.composition.shot_size],
    ['机位', inventory.composition.angle],
    ['位置', inventory.composition.placement],
    ['纵深', inventory.composition.depth],
    ['手法', inventory.composition.lines],
  ]);
  section('光线', [
    ['类型', inventory.lighting.type],
    ['方向', inventory.lighting.direction],
    ['性质', inventory.lighting.quality],
    ['明暗', inventory.lighting.highlights_shadows],
    ['色温', inventory.lighting.color_temperature],
  ]);
  section('色彩', [
    ['饱和度', inventory.color.saturation],
    ['对比度', inventory.color.contrast],
    ['调色', inventory.color.grading],
  ]);
  if (inventory.color.palette.length) {
    lines.push('### 色板', '');
    for (const swatch of inventory.color.palette) {
      lines.push(`- ${swatch.name || '未命名'} ${swatch.hex}${swatch.role ? `（${swatch.role}）` : ''}`);
    }
    lines.push('');
  }
  section('镜头', [
    ['焦段', inventory.camera.lens],
    ['对焦', inventory.camera.focus],
    ['曝光/运动', inventory.camera.exposure_motion],
    ['质感', inventory.camera.texture],
  ]);
  section('风格', [
    ['媒介', inventory.style.medium],
    ['题材', inventory.style.genre],
    ['参考', inventory.style.references],
    ['后期', inventory.style.post_processing],
  ]);
  section('氛围', [['氛围', inventory.mood]]);

  pushList(lines, '不确定项', inventory.uncertainties);
  pushList(lines, '复现建议', prompt.reproduction_tips);
  pushList(lines, '易丢失的部分', prompt.fidelity_notes);

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

export function toJson(
  result: AnalyzeResult,
  options: AnalyzeOptions,
  meta: ImageMeta,
  model: string,
): string {
  return JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      model,
      target: options.target,
      language: options.language,
      detail: options.detail,
      image: meta,
      ...result,
    },
    null,
    2,
  );
}

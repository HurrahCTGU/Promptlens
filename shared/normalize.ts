import type {
  AnalyzeResult,
  ColorSwatch,
  Inventory,
  PromptResult,
} from './types';

type Dict = Record<string, unknown>;

const asString = (value: unknown): string => {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
};

const asObject = (value: unknown): Dict =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Dict) : {};

const asStringList = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [])
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') {
        const dict = item as Dict;
        return asString(dict.text ?? dict.value ?? dict.name ?? dict.detail);
      }
      return '';
    })
    .filter(Boolean);

function normalizeHex(raw: string): string {
  const match = /#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/.exec(raw);
  if (!match) return '';
  let hex = match[1];
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  return `#${hex.toUpperCase()}`;
}

function asPalette(value: unknown): ColorSwatch[] {
  return (Array.isArray(value) ? value : [])
    .map((item) => {
      if (typeof item === 'string') {
        const hex = normalizeHex(item);
        return { name: item.replace(/#?[0-9a-fA-F]{3,6}\b/, '').trim() || item.trim(), hex, role: '' };
      }
      const dict = asObject(item);
      const hex = normalizeHex(asString(dict.hex ?? dict.color ?? dict.value));
      return {
        name: asString(dict.name ?? dict.label ?? dict.color_name),
        hex,
        role: asString(dict.role ?? dict.usage ?? dict.position),
      };
    })
    .filter((swatch) => swatch.name || swatch.hex);
}

export function normalizeInventory(raw: unknown): Inventory {
  const root = asObject(raw);
  const subject = asObject(root.subject);
  const environment = asObject(root.environment);
  const composition = asObject(root.composition);
  const lighting = asObject(root.lighting);
  const color = asObject(root.color);
  const camera = asObject(root.camera);
  const style = asObject(root.style);

  return {
    summary: asString(root.summary),
    subject: {
      main: asString(subject.main ?? subject.primary ?? subject.description),
      details: asStringList(subject.details ?? subject.detail),
      materials: asStringList(subject.materials ?? subject.material ?? subject.textures),
      text_in_image: asString(subject.text_in_image ?? subject.text ?? subject.texts),
    },
    environment: {
      scene: asString(environment.scene ?? environment.setting),
      background: asString(environment.background),
      foreground: asString(environment.foreground),
      props: asStringList(environment.props ?? environment.objects),
      time_weather: asString(environment.time_weather ?? environment.time ?? environment.weather),
    },
    composition: {
      shot_size: asString(composition.shot_size ?? composition.framing ?? composition.shot),
      angle: asString(composition.angle ?? composition.viewpoint ?? composition.perspective),
      placement: asString(composition.placement ?? composition.position ?? composition.layout),
      depth: asString(composition.depth ?? composition.depth_of_field),
      lines: asString(composition.lines ?? composition.structure ?? composition.technique),
    },
    lighting: {
      type: asString(lighting.type ?? lighting.source),
      direction: asString(lighting.direction),
      quality: asString(lighting.quality ?? lighting.hardness),
      highlights_shadows: asString(lighting.highlights_shadows ?? lighting.shadows ?? lighting.highlights),
      color_temperature: asString(lighting.color_temperature ?? lighting.temperature),
    },
    color: {
      palette: asPalette(color.palette ?? color.colors ?? root.palette),
      saturation: asString(color.saturation),
      contrast: asString(color.contrast),
      grading: asString(color.grading ?? color.tone ?? color.color_grading),
    },
    camera: {
      lens: asString(camera.lens ?? camera.focal_length),
      focus: asString(camera.focus ?? camera.depth_of_field),
      exposure_motion: asString(camera.exposure_motion ?? camera.exposure ?? camera.motion),
      texture: asString(camera.texture ?? camera.grain ?? camera.noise),
    },
    style: {
      medium: asString(style.medium ?? style.media ?? style.type),
      genre: asString(style.genre),
      references: asString(style.references ?? style.reference ?? style.artists),
      post_processing: asString(style.post_processing ?? style.post ?? style.retouching),
    },
    mood: asString(root.mood ?? root.atmosphere),
    uncertainties: asStringList(root.uncertainties ?? root.uncertain ?? root.unknowns),
  };
}

export function normalizePrompt(raw: unknown): PromptResult {
  const root = asObject(raw);
  const parameters = asObject(root.parameters ?? root.params);
  return {
    prompt: asString(root.prompt ?? root.positive_prompt ?? root.main_prompt),
    negative_prompt: asString(root.negative_prompt ?? root.negative ?? root.negatives),
    tags: asStringList(root.tags ?? root.keywords),
    parameters: {
      aspect_ratio: asString(parameters.aspect_ratio ?? parameters.ratio ?? root.aspect_ratio),
      style_params: asString(parameters.style_params ?? parameters.params ?? parameters.settings),
      notes: asString(parameters.notes ?? parameters.note ?? parameters.description),
    },
    reproduction_tips: asStringList(root.reproduction_tips ?? root.tips ?? root.advice),
    fidelity_notes: asStringList(root.fidelity_notes ?? root.fidelity ?? root.risks),
  };
}

/**
 * 把模型输出规整成统一结构。
 * 兼容三种输入：单次调用（{inventory, prompt}）、阶段一（清点单）、阶段二（提示词）。
 */
export function normalizeResult(raw: unknown): AnalyzeResult {
  const root = asObject(raw);
  const hasPromptObject = root.prompt !== null && typeof root.prompt === 'object';
  return {
    inventory: normalizeInventory(hasPromptObject ? root.inventory : root.inventory ?? root),
    prompt: normalizePrompt(hasPromptObject ? root.prompt : root),
  };
}

export function isResultUsable(result: AnalyzeResult): boolean {
  return Boolean(result.prompt.prompt || result.inventory.summary || result.inventory.subject.main);
}

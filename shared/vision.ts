/**
 * 本地图像测量引擎：不依赖任何模型或网络，直接从像素里量出
 * 色彩、曝光、清晰度分布、构图、光线倾向与质感，并据此生成提示词。
 *
 * 这里得到的一切都是测量值而非猜测，因此写进提示词时比模型描述更可靠；
 * 但它无法识别画面"是什么"，语义部分需要用户补充或交给模型。
 */

import { getTarget } from './catalog';
import type {
  AnalyzeResult,
  Inventory,
  Level3,
  PaletteEntry,
  PromptResult,
  TargetId,
  VisionReport,
} from './types';

export interface VisionPatch {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface VisionInput {
  /** RGBA 像素，长边建议不超过 512 */
  data: Uint8ClampedArray;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  /** 原分辨率下的小块样本，用于估计颗粒（缩小会抹掉噪点） */
  patches?: VisionPatch[];
}

/* -------------------------------------------------------------------------- */
/*                                   基础工具                                 */
/* -------------------------------------------------------------------------- */

const STANDARD_RATIOS: Array<[number, string]> = [
  [1, '1:1'],
  [3 / 4, '3:4'],
  [4 / 3, '4:3'],
  [2 / 3, '2:3'],
  [3 / 2, '3:2'],
  [9 / 16, '9:16'],
  [16 / 9, '16:9'],
  [4 / 5, '4:5'],
  [5 / 4, '5:4'],
  [21 / 9, '21:9'],
  [1 / 2, '1:2'],
  [2, '2:1'],
];

export function formatAspect(width: number, height: number): string {
  if (!width || !height) return '1:1';
  const ratio = width / height;
  for (const [value, label] of STANDARD_RATIOS) {
    if (Math.abs(ratio - value) / value < 0.03) return label;
  }
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const divisor = gcd(Math.round(width), Math.round(height));
  const w = Math.round(width) / divisor;
  const h = Math.round(height) / divisor;
  if (w <= 32 && h <= 32) return `${w}:${h}`;
  return `${ratio.toFixed(2)}:1`;
}

function toHex(r: number, g: number, b: number): string {
  const part = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${part(r)}${part(g)}${part(b)}`.toUpperCase();
}

const NAMED_COLORS: Array<[string, string, number, number, number]> = [
  ['纯黑', 'black', 0, 0, 0],
  ['深灰', 'dark gray', 60, 60, 62],
  ['中灰', 'mid gray', 128, 128, 130],
  ['浅灰', 'light gray', 190, 190, 192],
  ['纯白', 'white', 255, 255, 255],
  ['米白', 'off-white', 237, 230, 218],
  ['暖橙', 'warm orange', 232, 147, 90],
  ['橙', 'orange', 240, 140, 40],
  ['杏色', 'apricot', 245, 200, 160],
  ['珊瑚红', 'coral red', 240, 128, 110],
  ['正红', 'red', 214, 48, 48],
  ['深红', 'dark red', 150, 30, 30],
  ['酒红', 'wine red', 100, 20, 35],
  ['粉', 'pink', 240, 170, 190],
  ['玫红', 'rose', 220, 60, 120],
  ['紫', 'purple', 128, 70, 170],
  ['深紫', 'dark purple', 70, 35, 110],
  ['淡紫', 'lavender', 190, 170, 220],
  ['棕', 'brown', 130, 90, 60],
  ['深褐', 'dark brown', 50, 35, 30],
  ['驼色', 'camel', 190, 150, 110],
  ['金', 'gold', 212, 175, 55],
  ['明黄', 'bright yellow', 250, 210, 40],
  ['柠檬黄', 'lemon yellow', 250, 235, 120],
  ['橄榄绿', 'olive green', 120, 130, 60],
  ['草绿', 'grass green', 110, 170, 70],
  ['深绿', 'dark green', 40, 90, 50],
  ['墨绿', 'deep green', 25, 60, 45],
  ['薄荷绿', 'mint green', 170, 220, 200],
  ['青', 'teal', 60, 170, 170],
  ['天蓝', 'sky blue', 120, 180, 230],
  ['湖蓝', 'lake blue', 60, 140, 190],
  ['蓝', 'blue', 50, 90, 200],
  ['深蓝', 'dark blue', 30, 50, 110],
  ['藏青', 'navy', 25, 35, 70],
];

function nameColor(r: number, g: number, b: number): { zh: string; en: string } {
  let zh = NAMED_COLORS[0][0];
  let en = NAMED_COLORS[0][1];
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const [nameZh, nameEn, cr, cg, cb] of NAMED_COLORS) {
    const distance = (r - cr) ** 2 * 0.3 + (g - cg) ** 2 * 0.59 + (b - cb) ** 2 * 0.11;
    if (distance < bestDistance) {
      bestDistance = distance;
      zh = nameZh;
      en = nameEn;
    }
  }
  return { zh, en };
}

function gridLabel(x: number, y: number): { zh: string; en: string } {
  const col = x < 1 / 3 ? 0 : x < 2 / 3 ? 1 : 2;
  const row = y < 1 / 3 ? 0 : y < 2 / 3 ? 1 : 2;
  const zhCol = ['左', '中', '右'][col];
  const zhRow = ['上', '中', '下'][row];
  const enCol = ['left', 'center', 'right'][col];
  const enRow = ['upper', 'middle', 'lower'][row];
  const zh = col === 1 && row === 1 ? '正中' : `${zhCol}${zhRow}`;
  const en = col === 1 && row === 1 ? 'center' : `${enRow}-${enCol}`;
  return { zh, en };
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)));
  return sorted[index];
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  let total = 0;
  for (const value of values) total += value;
  return total / values.length;
}

function histogramPercentile(histogram: Uint32Array, total: number, p: number): number {
  const target = total * p;
  let accumulated = 0;
  for (let i = 0; i < histogram.length; i += 1) {
    accumulated += histogram[i];
    if (accumulated >= target) return i;
  }
  return histogram.length - 1;
}

/* -------------------------------------------------------------------------- */
/*                                   k-means                                   */
/* -------------------------------------------------------------------------- */

function kmeans(samples: number[][], k: number): { centers: number[][]; counts: number[] } {
  let seed = 20261216;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  const distance = (a: number[], b: number[]) =>
    (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

  const centers: number[][] = [samples[Math.floor(rand() * samples.length)].slice()];
  while (centers.length < k) {
    const dists = samples.map((sample) => {
      let best = Number.POSITIVE_INFINITY;
      for (const center of centers) best = Math.min(best, distance(sample, center));
      return best;
    });
    const total = dists.reduce((sum, value) => sum + value, 0);
    let target = rand() * total;
    let index = 0;
    for (let i = 0; i < samples.length; i += 1) {
      target -= dists[i];
      if (target <= 0) {
        index = i;
        break;
      }
    }
    centers.push(samples[index].slice());
  }

  const counts = new Array<number>(k).fill(0);
  for (let iteration = 0; iteration < 10; iteration += 1) {
    const sums = centers.map(() => [0, 0, 0]);
    counts.fill(0);
    for (const sample of samples) {
      let best = 0;
      let bestDistance = Number.POSITIVE_INFINITY;
      for (let c = 0; c < k; c += 1) {
        const d = distance(sample, centers[c]);
        if (d < bestDistance) {
          bestDistance = d;
          best = c;
        }
      }
      sums[best][0] += sample[0];
      sums[best][1] += sample[1];
      sums[best][2] += sample[2];
      counts[best] += 1;
    }
    for (let c = 0; c < k; c += 1) {
      if (counts[c] > 0) {
        centers[c] = [sums[c][0] / counts[c], sums[c][1] / counts[c], sums[c][2] / counts[c]];
      }
    }
  }

  return { centers, counts };
}

/* -------------------------------------------------------------------------- */
/*                                   主流程                                    */
/* -------------------------------------------------------------------------- */

export function analyzeImage(input: VisionInput): VisionReport {
  const { data, width: w, height: h } = input;
  const n = w * h;

  /* ---------- 逐像素统计 ---------- */

  const gray = new Float32Array(n);
  let sumL = 0;
  let sumSq = 0;
  let shadows = 0;
  let mids = 0;
  let highs = 0;
  let sumSat = 0;
  let satCount = 0;
  let warm = 0;
  let cool = 0;
  const histogram = new Uint32Array(256);
  const samples: number[][] = [];
  const step = Math.max(1, Math.floor(Math.sqrt(n / 14000)));

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      const o = i * 4;
      const r = data[o];
      const g = data[o + 1];
      const b = data[o + 2];
      const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      gray[i] = L;
      sumL += L;
      sumSq += L * L;
      histogram[Math.min(255, Math.max(0, Math.round(L)))] += 1;

      if (L < 60) shadows += 1;
      else if (L > 200) highs += 1;
      else mids += 1;

      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max > 32) {
        sumSat += (max - min) / max;
        satCount += 1;
      }

      if (r - b > 18) warm += 1;
      else if (r - b < -18) cool += 1;

      if (x % step === 0 && y % step === 0) samples.push([r, g, b]);
    }
  }

  const meanL = sumL / n;
  const rms = Math.sqrt(Math.max(0, sumSq / n - meanL * meanL));
  const meanSat = satCount ? sumSat / satCount : 0;
  const temperatureValue = (warm - cool) / n;

  /* ---------- 色板 ---------- */

  const k = Math.min(6, Math.max(2, samples.length));
  const { centers, counts } = kmeans(samples, k);
  const totalSamples = counts.reduce((sum, value) => sum + value, 0) || 1;
  const rawPalette = centers
    .map((center, index) => {
      const named = nameColor(center[0], center[1], center[2]);
      return {
        hex: toHex(center[0], center[1], center[2]),
        name: named.zh,
        nameEn: named.en,
        share: counts[index] / totalSamples,
        role: '',
        luminance: 0.2126 * center[0] + 0.7152 * center[1] + 0.0722 * center[2],
      };
    })
    .filter((entry) => entry.share > 0.015)
    .sort((a, b) => b.share - a.share)
    .slice(0, 6);

  // 同名颜色加上深浅前缀，避免提示词里出现两个"棕"
  const seenNames = new Map<string, number>();
  for (const entry of rawPalette) {
    const previous = seenNames.get(entry.name);
    if (previous === undefined) {
      seenNames.set(entry.name, entry.luminance);
      continue;
    }
    const darker = entry.luminance < previous;
    entry.name = `${darker ? '深' : '浅'}${entry.name}`;
    entry.nameEn = `${darker ? 'dark ' : 'light '}${entry.nameEn}`;
  }

  const palette: PaletteEntry[] = rawPalette.map((entry, index) => ({
    hex: entry.hex,
    name: entry.name,
    nameEn: entry.nameEn,
    share: entry.share,
    role: index === 0 ? '主色' : index < 3 ? '辅色' : '点缀',
  }));

  /* ---------- 分块：清晰度 / 边缘 / 亮度 ---------- */

  const block = Math.max(8, Math.round(Math.min(w, h) / 16));
  const cols = Math.ceil(w / block);
  const rows = Math.ceil(h / block);
  const blocks = cols * rows;
  const sharp = new Float32Array(blocks);
  const edge = new Float32Array(blocks);
  const blockL = new Float32Array(blocks);
  const blockCount = new Float32Array(blocks);

  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const i = y * w + x;
      const center = gray[i];
      const laplacian = Math.abs(
        4 * center - gray[i - w] - gray[i + w] - gray[i - 1] - gray[i + 1],
      );
      const gx = gray[i + 1] - gray[i - 1];
      const gy = gray[i + w] - gray[i - w];
      const bi = Math.floor(y / block) * cols + Math.floor(x / block);
      sharp[bi] += laplacian;
      edge[bi] += Math.hypot(gx, gy);
      blockL[bi] += center;
      blockCount[bi] += 1;
    }
  }
  for (let b = 0; b < blocks; b += 1) {
    const count = blockCount[b] || 1;
    sharp[b] /= count;
    edge[b] /= count;
    blockL[b] /= count;
  }

  const sortedSharp = Array.from(sharp).sort((a, b) => b - a);
  const sortedEdge = Array.from(edge).sort((a, b) => b - a);
  const sharpThreshold = percentile(sortedSharp, 0.3);
  const topSharpMean = mean(sortedSharp.slice(0, Math.max(1, Math.floor(blocks * 0.25))));
  const bottomSharpMean = mean(
    sortedSharp.slice(Math.max(0, Math.floor(blocks * 0.6))),
  );
  const maxEdge = sortedEdge[0] || 1;

  /* ---------- 焦点与景深 ---------- */

  let focusX = 0;
  let focusY = 0;
  let focusWeight = 0;
  let sharpBlocks = 0;
  let blurBlocks = 0;
  let focusL = 0;
  for (let b = 0; b < blocks; b += 1) {
    const cx = ((b % cols) + 0.5) / cols;
    const cy = (Math.floor(b / cols) + 0.5) / rows;
    if (sharp[b] >= sharpThreshold && sharp[b] > 0) {
      sharpBlocks += 1;
      focusX += cx * sharp[b];
      focusY += cy * sharp[b];
      focusWeight += sharp[b];
      focusL += blockL[b];
    }
    if (sharp[b] < topSharpMean * 0.35) blurBlocks += 1;
  }
  const focusCentroid = focusWeight
    ? { x: focusX / focusWeight, y: focusY / focusWeight }
    : { x: 0.5, y: 0.5 };
  const focusRegion = gridLabel(focusCentroid.x, focusCentroid.y);
  const focusMeanL = sharpBlocks ? focusL / sharpBlocks : meanL;
  const dofRatio = topSharpMean / Math.max(bottomSharpMean, 0.001);
  const dof: Level3 = dofRatio > 3.5 ? 'high' : dofRatio > 1.8 ? 'medium' : 'low';

  /* ---------- 构图 ---------- */

  let edgeX = 0;
  let edgeY = 0;
  let edgeWeight = 0;
  let flatBlocks = 0;
  for (let b = 0; b < blocks; b += 1) {
    const cx = ((b % cols) + 0.5) / cols;
    const cy = (Math.floor(b / cols) + 0.5) / rows;
    edgeX += cx * edge[b];
    edgeY += cy * edge[b];
    edgeWeight += edge[b];
    if (edge[b] < maxEdge * 0.12) flatBlocks += 1;
  }
  const edgeCentroid = edgeWeight
    ? { x: edgeX / edgeWeight, y: edgeY / edgeWeight }
    : { x: 0.5, y: 0.5 };
  const edgeLabel = gridLabel(edgeCentroid.x, edgeCentroid.y);

  let diff = 0;
  let diffCount = 0;
  const half = Math.floor(w / 2);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < half; x += 1) {
      diff += Math.abs(gray[y * w + x] - gray[y * w + (w - 1 - x)]);
      diffCount += 1;
    }
  }
  const symmetry = 1 - diff / Math.max(1, diffCount) / 255;
  const negativeSpace = flatBlocks / blocks;

  /* ---------- 暗角 ---------- */

  /* ---------- 暗角 ---------- */

  // 暗角是"四角比紧邻的边缘更暗"的平滑衰减；只比中心的话，夜景和渐变天空都会误判
  const cornerRatios: number[] = [];
  for (const [sx, sy] of [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
  ] as Array<[number, number]>) {
    const corner: number[] = [];
    const adjacent: number[] = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const nx = (c + 0.5) / cols;
        const ny = (r + 0.5) / rows;
        const dx = sx === 0 ? nx : 1 - nx;
        const dy = sy === 0 ? ny : 1 - ny;
        if (dx < 0.15 && dy < 0.15) corner.push(blockL[r * cols + c]);
        else if ((dx < 0.12 && dy < 0.4) || (dy < 0.12 && dx < 0.4)) {
          adjacent.push(blockL[r * cols + c]);
        }
      }
    }
    const cornerMean = mean(corner);
    const adjacentMean = mean(adjacent);
    if (corner.length && adjacent.length && adjacentMean > 1) {
      cornerRatios.push(Math.max(0, 1 - cornerMean / adjacentMean));
    }
  }
  cornerRatios.sort((a, b) => a - b);
  const vignette = cornerRatios.length
    ? cornerRatios[Math.floor(cornerRatios.length / 2)]
    : 0;

  /* ---------- 颗粒 ---------- */

  let grain = 0;
  if (input.patches?.length) {
    let flattest = Number.POSITIVE_INFINITY;
    for (const patch of input.patches) {
      const pw = patch.width;
      const ph = patch.height;
      if (pw < 8 || ph < 8) continue;
      let lapSum = 0;
      let edgeSum = 0;
      let lumSum = 0;
      let count = 0;
      for (let y = 1; y < ph - 1; y += 1) {
        for (let x = 1; x < pw - 1; x += 1) {
          const o = (y * pw + x) * 4;
          const up = o - pw * 4;
          const down = o + pw * 4;
          const c = 0.2126 * patch.data[o] + 0.7152 * patch.data[o + 1] + 0.0722 * patch.data[o + 2];
          const lu = 0.2126 * patch.data[up] + 0.7152 * patch.data[up + 1] + 0.0722 * patch.data[up + 2];
          const ld = 0.2126 * patch.data[down] + 0.7152 * patch.data[down + 1] + 0.0722 * patch.data[down + 2];
          const ll = 0.2126 * patch.data[o - 4] + 0.7152 * patch.data[o - 3] + 0.0722 * patch.data[o - 2];
          const lr = 0.2126 * patch.data[o + 4] + 0.7152 * patch.data[o + 5] + 0.0722 * patch.data[o + 6];
          lapSum += Math.abs(4 * c - lu - ld - ll - lr);
          edgeSum += Math.abs(lr - ll) + Math.abs(ld - lu);
          lumSum += c;
          count += 1;
        }
      }
      if (!count) continue;
      const edgeDensity = edgeSum / count;
      if (edgeDensity < flattest) {
        flattest = edgeDensity;
        const lum = lumSum / count;
        grain = lapSum / count / (0.35 + lum / 255);
      }
    }
  }

  /* ---------- 光线倾向 ---------- */

  const brightThreshold = histogramPercentile(histogram, n, 0.92);
  let brightX = 0;
  let brightY = 0;
  let brightSum = 0;
  let brightCount = 0;
  let brightInSubject = 0;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const L = gray[y * w + x];
      if (L < brightThreshold) continue;
      brightX += x;
      brightY += y;
      brightSum += L;
      brightCount += 1;
      const bi = Math.floor(y / block) * cols + Math.floor(x / block);
      if (sharp[bi] >= sharpThreshold) brightInSubject += 1;
    }
  }
  const brightCentroid = brightCount
    ? { x: brightX / brightCount / w, y: brightY / brightCount / h }
    : { x: 0.5, y: 0.5 };
  const brightMean = brightCount ? brightSum / brightCount : meanL;
  const highlightLabel = gridLabel(brightCentroid.x, brightCentroid.y);
  const highlightShare = highs / n;
  // 主体不比画面平均亮（顺光时主体往往更亮）
  const subjectNotBrighter = focusMeanL < meanL * 1.05;
  const brightGap = brightMean - focusMeanL;
  // 逆光的判据：高光基本不落在清晰主体上，且主体明显暗于高光区域
  const brightOnSubject = brightCount ? brightInSubject / brightCount : 1;

  let direction = '光线较均匀';
  let directionEn = 'even lighting';
  if (brightOnSubject < 0.4 && subjectNotBrighter && brightGap > 25) {
    direction = `逆光/侧逆光倾向，高光集中于${highlightLabel.zh}`;
    directionEn = `backlit tendency with highlights in the ${highlightLabel.en}`;
  } else if (highlightShare > 0.35) {
    direction = '高光面积较大，整体偏亮';
    directionEn = 'broad highlights, bright overall exposure';
  } else if (shadows / n > 0.5) {
    direction = '低调布光，暗部为主';
    directionEn = 'low-key lighting with dominant shadows';
  }

  /* ---------- 分级与文案 ---------- */

  const key: Level3 = meanL < 85 ? 'low' : meanL > 170 ? 'high' : 'medium';
  const contrastLevel: Level3 = rms < 40 ? 'low' : rms > 70 ? 'high' : 'medium';
  const saturationLevel: Level3 = meanSat < 0.22 ? 'low' : meanSat > 0.5 ? 'high' : 'medium';
  const temperatureLabel = temperatureValue > 0.08 ? 'warm' : temperatureValue < -0.08 ? 'cool' : 'neutral';

  const flags: string[] = [];
  if (meanSat < 0.05) flags.push('黑白');
  else if (meanSat < 0.25 && temperatureValue > 0.08) flags.push('棕褐调');
  if (key === 'low') flags.push('低调');
  if (key === 'high') flags.push('高调');
  if (contrastLevel === 'high') flags.push('高对比');
  if (contrastLevel === 'low') flags.push('低对比');
  if (saturationLevel === 'high') flags.push('高饱和');
  if (saturationLevel === 'low' && meanSat >= 0.05) flags.push('低饱和');
  if (dof === 'high') flags.push('浅景深');
  if (vignette > 0.12) flags.push('暗角');
  if (grain > 2) flags.push('胶片颗粒');
  if (symmetry > 0.9) flags.push('对称构图');
  if (negativeSpace > 0.45) flags.push('留白较多');

  return {
    width: input.originalWidth,
    height: input.originalHeight,
    aspect: formatAspect(input.originalWidth, input.originalHeight),
    orientation:
      Math.abs(input.originalWidth - input.originalHeight) / Math.max(input.originalWidth, input.originalHeight) < 0.03
        ? 'square'
        : input.originalWidth > input.originalHeight
          ? 'landscape'
          : 'portrait',
    palette,
    brightness: {
      mean: Math.round(meanL),
      shadows: shadows / n,
      midtones: mids / n,
      highlights: highlightShare,
      key,
      keyLabel: { low: '低调', medium: '中间调', high: '高调' }[key],
    },
    contrast: {
      rms: Math.round(rms),
      level: contrastLevel,
      label: { low: '对比度偏低', medium: '对比度适中', high: '对比度偏高' }[contrastLevel],
    },
    saturation: {
      mean: Number(meanSat.toFixed(3)),
      level: saturationLevel,
      label: { low: '饱和度偏低', medium: '饱和度适中', high: '饱和度偏高' }[saturationLevel],
    },
    temperature: {
      value: Number(temperatureValue.toFixed(3)),
      label: temperatureLabel,
      text: { warm: '整体偏暖色温', neutral: '色温中性', cool: '整体偏冷色温' }[temperatureLabel],
    },
    focus: {
      region: focusRegion.zh,
      regionEn: focusRegion.en,
      sharpShare: sharpBlocks / blocks,
      blurShare: blurBlocks / blocks,
      dof,
      dofLabel: { high: '背景明显虚化（浅景深）', medium: '景深适中', low: '全景深，前后都清晰' }[dof],
      dofEn: {
        high: 'shallow depth of field with blurred background',
        medium: 'moderate depth of field',
        low: 'deep focus, everything sharp',
      }[dof],
    },
    composition: {
      edgeCentroid: edgeLabel.zh,
      edgeCentroidEn: edgeLabel.en,
      symmetry: Number(symmetry.toFixed(3)),
      symmetric: symmetry > 0.9,
      negativeSpace: Number(negativeSpace.toFixed(3)),
      label: symmetry > 0.9 ? '左右对称' : negativeSpace > 0.45 ? '留白较多' : '常规构图',
    },
    light: {
      highlightRegion: highlightLabel.zh,
      highlightRegionEn: highlightLabel.en,
      direction,
      directionEn,
    },
    texture: {
      grain: Number(grain.toFixed(2)),
      grainLabel: grain > 5 ? '明显颗粒' : grain > 2 ? '轻微颗粒' : '无明显颗粒',
      grainEn: grain > 5 ? 'pronounced film grain' : grain > 2 ? 'subtle film grain' : 'clean, grain-free',
      vignette: Number(vignette.toFixed(3)),
      vignetteLabel:
        vignette > 0.25 ? '四角明显偏暗（暗角）' : vignette > 0.12 ? '四角略暗' : '四角亮度正常',
    },
    flags,
  };
}

/* -------------------------------------------------------------------------- */
/*                              本地提示词生成                                */
/* -------------------------------------------------------------------------- */

function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

/** 客观测量段的文字描述（不含主体语义） */
export function describeReport(report: VisionReport, language: 'zh' | 'en'): string {
  const orientation =
    report.orientation === 'portrait'
      ? language === 'zh'
        ? '竖构图'
        : 'vertical composition'
      : report.orientation === 'landscape'
        ? language === 'zh'
          ? '横构图'
          : 'horizontal composition'
        : language === 'zh'
          ? '方形构图'
          : 'square composition';

  const palette = report.palette
    .slice(0, 3)
    .map((entry) =>
      language === 'zh'
        ? `${entry.role === '主色' ? '主色' : '辅色'}${entry.name} ${entry.hex}`
        : `${entry.nameEn ?? entry.name} ${entry.hex}`,
    )
    .join(language === 'zh' ? '、' : ', ');

  if (language === 'en') {
    const parts = [
      `${orientation} ${report.aspect}`,
      `sharp area in the ${report.focus.regionEn}`,
      report.focus.dofEn,
      report.light.directionEn,
      `dominant colors ${palette}`,
      report.temperature.label === 'warm'
        ? 'warm color temperature'
        : report.temperature.label === 'cool'
          ? 'cool color temperature'
          : 'neutral color temperature',
      `${{ low: 'low', medium: 'medium', high: 'high' }[report.saturation.level]} saturation`,
      `${{ low: 'low', medium: 'medium', high: 'high' }[report.contrast.level]} contrast`,
    ];
    if (report.texture.grain > 2) parts.push(report.texture.grainEn);
    if (report.texture.vignette > 0.25) parts.push('strong vignette');
    else if (report.texture.vignette > 0.12) parts.push('subtle vignette');
    if (report.composition.symmetric) parts.push('symmetrical composition');
    return parts.join(', ');
  }

  const parts = [
    `${orientation} ${report.aspect}`,
    `清晰区域位于${report.focus.region}`,
    report.focus.dofLabel,
    report.light.direction,
    palette,
    report.temperature.text,
    report.saturation.label,
    report.contrast.label,
  ];
  if (report.texture.grain > 2) parts.push(report.texture.grainLabel);
  if (report.texture.vignette > 0.25) parts.push('明显暗角');
  else if (report.texture.vignette > 0.12) parts.push('轻微暗角');
  if (report.composition.symmetric) parts.push('左右对称构图');
  return parts.join('；');
}

/** 给模型看的测量摘要，作为事实约束 */
export function describeReportForModel(report: VisionReport): string {
  const lines = [
    `- 画幅：${report.aspect}（${report.width}×${report.height}）`,
    `- 清晰区域：${report.focus.region}（占画面 ${percent(report.focus.sharpShare)}），${report.focus.dofLabel}`,
    `- 曝光：${report.brightness.keyLabel}，暗部 ${percent(report.brightness.shadows)}、中间调 ${percent(report.brightness.midtones)}、高光 ${percent(report.brightness.highlights)}`,
    `- 光线：${report.light.direction}`,
    `- 色板：${report.palette.map((entry) => `${entry.name} ${entry.hex}（${entry.role}，${percent(entry.share)}）`).join('、')}`,
    `- 色温：${report.temperature.text}；${report.saturation.label}；${report.contrast.label}`,
    `- 质感：${report.texture.grainLabel}；${report.texture.vignetteLabel}`,
    `- 构图：视觉重心在${report.composition.edgeCentroid}，${report.composition.label}`,
  ];
  return lines.join('\n');
}

export interface LocalPromptInput {
  target: TargetId;
  language: 'zh' | 'en';
  subject: string;
}

/** 纯本地模式下的完整结果：测量段 + 用户补充的主体 */
export function buildLocalResult(report: VisionReport, input: LocalPromptInput): AnalyzeResult {
  const spec = getTarget(input.target);
  const language = spec.forceEnglish ? 'en' : input.language;
  const subject = input.subject.trim();
  const measured = describeReport(report, language);
  const prompt = subject ? `${subject}${language === 'zh' ? '；' : ', '}${measured}` : measured;

  const inventory: Inventory = {
    summary: `本地测量：${report.aspect} ${report.brightness.keyLabel}，${report.temperature.text}，${report.focus.dofLabel}`,
    subject: {
      main: subject || '（本地测量无法识别主体，需手动补充或打开 AI 增强）',
      details: [],
      materials: [],
      text_in_image: '',
    },
    environment: { scene: '', background: '', foreground: '', props: [], time_weather: '' },
    composition: {
      shot_size: '',
      angle: '',
      placement: `清晰区域位于${report.focus.region}，约占画面 ${percent(report.focus.sharpShare)}`,
      depth: report.focus.dofLabel,
      lines: `视觉重心在${report.composition.edgeCentroid}；${report.composition.label}`,
    },
    lighting: {
      type: '',
      direction: report.light.direction,
      quality: report.contrast.label,
      highlights_shadows: `暗部 ${percent(report.brightness.shadows)}、中间调 ${percent(report.brightness.midtones)}、高光 ${percent(report.brightness.highlights)}`,
      color_temperature: report.temperature.text,
    },
    color: {
      palette: report.palette.map((entry) => ({
        name: entry.name,
        hex: entry.hex,
        role: `${entry.role} ${percent(entry.share)}`,
      })),
      saturation: report.saturation.label,
      contrast: report.contrast.label,
      grading: '',
    },
    camera: {
      lens: '',
      focus: `对焦区域在${report.focus.region}`,
      exposure_motion: `${report.brightness.keyLabel}（平均亮度 ${report.brightness.mean}/255）`,
      texture: `${report.texture.grainLabel}；${report.texture.vignetteLabel}`,
    },
    style: {
      medium: report.flags.includes('黑白') ? '黑白影像' : '',
      genre: '',
      references: '',
      post_processing: report.flags.filter((flag) => ['暗角', '胶片颗粒'].includes(flag)).join('、'),
    },
    mood: '',
    uncertainties: [
      '本地测量只覆盖色彩、曝光、构图、光线倾向与质感',
      '主体、材质、姿态与风格无法识别，需要手动补充或打开 AI 增强',
    ],
  };

  const styleParams =
    input.target === 'midjourney' ? `--ar ${report.aspect} --style raw` : '';

  const result: PromptResult = {
    prompt,
    negative_prompt: '',
    tags: [
      report.orientation === 'portrait' ? '竖构图' : report.orientation === 'landscape' ? '横构图' : '方形构图',
      report.aspect,
      ...report.flags,
      report.temperature.label === 'warm' ? '暖色调' : report.temperature.label === 'cool' ? '冷色调' : '中性色调',
    ].filter(Boolean),
    parameters: {
      aspect_ratio: report.aspect,
      style_params: styleParams,
      notes: '参数由本地测量直接给出，未经模型推断',
    },
    reproduction_tips: [
      '把原图作为风格参考图（Midjourney 的 --sref）可以显著贴近色彩与质感',
      '主体与材质部分需要手动补充，补充越具体，复现度越高',
    ],
    fidelity_notes: [
      '颜色与曝光由测量得出，生成时通常能较好还原',
      '画面内容（主体、材质、场景）不在测量范围内，只能靠文字描述近似',
    ],
  };

  return { inventory, prompt: result, report };
}

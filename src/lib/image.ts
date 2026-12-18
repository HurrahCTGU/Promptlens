import type { ImageMeta } from '@shared/types';
import { formatAspect } from '@shared/vision';

export interface LoadedImage {
  /** 供模型分析用的图片（长边不超过 MAX_EDGE） */
  dataUrl: string;
  /** 列表缩略图 */
  thumb: string;
  meta: ImageMeta;
  name: string;
}

/** 送入模型的最大边长 */
const MAX_EDGE = 2048;
/** 超过该体积就重新编码，避免请求体过大 */
const MAX_BYTES = 3 * 1024 * 1024;
const THUMB_EDGE = 360;

export { formatAspect };

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

function loadElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法解码该图片，请换一张试试'));
    img.src = src;
  });
}

function drawScaled(
  img: HTMLImageElement,
  maxEdge: number,
  mime: string,
  quality: number,
  background?: string,
): string {
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持 Canvas');
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, width, height);
  return canvas.toDataURL(mime, quality);
}

function dataUrlBytes(dataUrl: string): number {
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return Math.round((base64.length * 3) / 4);
}

export async function loadImageFile(file: File): Promise<LoadedImage> {
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择图片文件（JPG / PNG / WebP / GIF）');
  }

  const originalUrl = await readFileAsDataUrl(file);
  const img = await loadElement(originalUrl);
  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;
  if (!naturalWidth || !naturalHeight) throw new Error('无法读取图片尺寸');

  const needsResize = Math.max(naturalWidth, naturalHeight) > MAX_EDGE;
  const needsRecode = file.size > MAX_BYTES;
  const keepLossless = file.type === 'image/png' || file.type === 'image/webp';

  let dataUrl = originalUrl;
  if (needsResize || needsRecode) {
    const mime = keepLossless && !needsResize ? 'image/png' : 'image/jpeg';
    dataUrl = drawScaled(
      img,
      MAX_EDGE,
      mime,
      0.92,
      mime === 'image/jpeg' ? '#ffffff' : undefined,
    );
  }

  const mime = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? file.type ?? 'image/jpeg';
  const thumb = drawScaled(img, THUMB_EDGE, 'image/jpeg', 0.82, '#ffffff');

  return {
    dataUrl,
    thumb,
    name: file.name || '未命名图片',
    meta: {
      width: naturalWidth,
      height: naturalHeight,
      aspect: formatAspect(naturalWidth, naturalHeight),
      mime,
      bytes: dataUrlBytes(dataUrl),
    },
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

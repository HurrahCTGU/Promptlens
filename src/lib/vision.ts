import { analyzeImage, type VisionPatch } from '@shared/vision';
import type { VisionReport } from '@shared/types';

/** 分析用的缩小尺寸：够精确，又足够快 */
const MAX_EDGE = 512;
/** 颗粒估计用的原分辨率小块 */
const PATCH = 128;

function loadElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('无法解码图片'));
    img.src = src;
  });
}

function readPixels(
  img: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
): { data: Uint8ClampedArray; width: number; height: number } {
  const canvas = document.createElement('canvas');
  canvas.width = dw;
  canvas.height = dh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('浏览器不支持 Canvas');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, dw, dh);
  const image = ctx.getImageData(0, 0, dw, dh);
  return { data: image.data, width: dw, height: dh };
}

/** 对一张图片做本地测量，全程不联网 */
export async function measureImage(dataUrl: string): Promise<VisionReport> {
  const img = await loadElement(dataUrl);
  const originalWidth = img.naturalWidth || img.width;
  const originalHeight = img.naturalHeight || img.height;
  if (!originalWidth || !originalHeight) throw new Error('无法读取图片尺寸');

  const scale = Math.min(1, MAX_EDGE / Math.max(originalWidth, originalHeight));
  const width = Math.max(16, Math.round(originalWidth * scale));
  const height = Math.max(16, Math.round(originalHeight * scale));
  const main = readPixels(img, 0, 0, originalWidth, originalHeight, width, height);

  const patches: VisionPatch[] = [];
  if (originalWidth >= PATCH * 2 && originalHeight >= PATCH * 2) {
    const spots: Array<[number, number]> = [
      [0.5, 0.5],
      [0.2, 0.25],
      [0.8, 0.25],
      [0.2, 0.8],
      [0.8, 0.8],
    ];
    for (const [fx, fy] of spots) {
      const px = Math.min(originalWidth - PATCH, Math.max(0, Math.round(fx * originalWidth - PATCH / 2)));
      const py = Math.min(originalHeight - PATCH, Math.max(0, Math.round(fy * originalHeight - PATCH / 2)));
      patches.push(readPixels(img, px, py, PATCH, PATCH, PATCH, PATCH));
    }
  }

  return analyzeImage({
    data: main.data,
    width,
    height,
    originalWidth,
    originalHeight,
    patches,
  });
}

/**
 * 生成应用图标（无第三方依赖）。
 *
 * 输出：
 *   build/icon.ico   Windows 安装包与可执行文件图标
 *   build/icon.png   512×512，macOS / Linux 使用
 *
 * 用法：node scripts/make-icon.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'build');

/* ------------------------------ PNG 编码 ------------------------------ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 位深
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ------------------------------ 绘制 ---------------------------------- */

const GRADIENT_START = [47, 107, 255];
const GRADIENT_END = [122, 92, 255];

function roundedRectInside(x, y, radius) {
  const px = Math.abs(x - 0.5) - (0.5 - radius);
  const py = Math.abs(y - 0.5) - (0.5 - radius);
  const outside = Math.hypot(Math.max(px, 0), Math.max(py, 0));
  const inside = Math.min(Math.max(px, py), 0);
  return outside + inside - radius < 0;
}

function sample(x, y) {
  if (!roundedRectInside(x, y, 0.225)) return [0, 0, 0, 0];

  const t = Math.min(1, Math.max(0, (x + y) / 2));
  let r = GRADIENT_START[0] + (GRADIENT_END[0] - GRADIENT_START[0]) * t;
  let g = GRADIENT_START[1] + (GRADIENT_END[1] - GRADIENT_START[1]) * t;
  let b = GRADIENT_START[2] + (GRADIENT_END[2] - GRADIENT_START[2]) * t;
  let a = 255;

  const dx = x - 0.5;
  const dy = y - 0.5;
  const dist = Math.hypot(dx, dy);

  // 镜片：半透明填充
  if (dist < 0.245) {
    r = r * 0.82 + 255 * 0.18;
    g = g * 0.82 + 255 * 0.18;
    b = b * 0.82 + 255 * 0.18;
  }

  // 镜框
  const onRing = Math.abs(dist - 0.275) < 0.036;

  // 四角星
  const star = 0.15;
  const starShape =
    Math.pow(Math.abs(dx) / star, 0.62) + Math.pow(Math.abs(dy) / star, 0.62) <= 1;

  if (onRing || starShape) {
    r = 255;
    g = 255;
    b = 255;
  }

  return [r, g, b, a];
}

function render(size, supersample = 4) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;
      for (let sy = 0; sy < supersample; sy += 1) {
        for (let sx = 0; sx < supersample; sx += 1) {
          const x = (px + (sx + 0.5) / supersample) / size;
          const y = (py + (sy + 0.5) / supersample) / size;
          const [r, g, b, a] = sample(x, y);
          const alpha = a / 255;
          accR += r * alpha;
          accG += g * alpha;
          accB += b * alpha;
          accA += alpha;
        }
      }
      const offset = (py * size + px) * 4;
      if (accA > 0) {
        rgba[offset] = Math.round(accR / accA);
        rgba[offset + 1] = Math.round(accG / accA);
        rgba[offset + 2] = Math.round(accB / accA);
        rgba[offset + 3] = Math.round((accA / (supersample * supersample)) * 255);
      }
    }
  }
  return encodePng(size, size, rgba);
}

function makeIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, data } of images) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = entry[0];
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(entry);
  }

  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

/* ------------------------------ 主流程 -------------------------------- */

fs.mkdirSync(OUT_DIR, { recursive: true });

const sizes = [16, 24, 32, 48, 64, 128, 256];
const images = sizes.map((size) => ({ size, data: render(size) }));
fs.writeFileSync(path.join(OUT_DIR, 'icon.ico'), makeIco(images));
fs.writeFileSync(path.join(OUT_DIR, 'icon.png'), render(512, 3));

console.log(`已生成 build/icon.ico（${sizes.join(', ')}）与 build/icon.png（512）`);

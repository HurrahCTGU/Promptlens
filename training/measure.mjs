/**
 * 给每张训练图片算本地测量值（与 App 里用的是同一份代码：shared/vision.ts 的编译产物）。
 *
 * 用法：node measure.mjs data/pairs.jsonl data/measured.jsonl
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const require = createRequire(import.meta.url);
const vision = require('../promptlens/dist-electron/shared/vision.js');

const pairsPath = process.argv[2] ?? 'data/pairs.jsonl';
const outPath = process.argv[3] ?? 'data/measured.jsonl';
const imageDir = 'data/images';

const pairs = fs
  .readFileSync(pairsPath, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const out = fs.createWriteStream(outPath, { encoding: 'utf8' });
const started = Date.now();
let done = 0;

const SPOTS = [
  [0.5, 0.5],
  [0.2, 0.25],
  [0.8, 0.25],
  [0.2, 0.8],
  [0.8, 0.8],
];

for (const item of pairs) {
  const file = path.join(imageDir, item.image);
  try {
    const meta = await sharp(file).metadata();
    const w0 = meta.width ?? 0;
    const h0 = meta.height ?? 0;
    if (!w0 || !h0) continue;

    const scale = Math.min(1, 512 / Math.max(w0, h0));
    const width = Math.max(16, Math.round(w0 * scale));
    const height = Math.max(16, Math.round(h0 * scale));
    const main = await sharp(file)
      .resize(width, height, { kernel: 'lanczos3' })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const patches = [];
    if (w0 >= 256 && h0 >= 256) {
      for (const [fx, fy] of SPOTS) {
        const left = Math.min(w0 - 128, Math.max(0, Math.round(fx * w0 - 64)));
        const top = Math.min(h0 - 128, Math.max(0, Math.round(fy * h0 - 64)));
        const patch = await sharp(file)
          .extract({ left, top, width: 128, height: 128 })
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        patches.push({ data: patch.data, width: patch.info.width, height: patch.info.height });
      }
    }

    const report = vision.analyzeImage({
      data: main.data,
      width: main.info.width,
      height: main.info.height,
      originalWidth: w0,
      originalHeight: h0,
      patches,
    });

    out.write(
      JSON.stringify({
        image: item.image,
        prompt: item.prompt,
        measurement: vision.describeReportForModel(report),
        report,
      }) + '\n',
    );
  } catch (error) {
    console.error('跳过', item.image, error.message);
  }

  done += 1;
  if (done % 500 === 0) {
    const seconds = (Date.now() - started) / 1000;
    console.log(`${done}/${pairs.length}  ${(done / seconds).toFixed(1)} 张/秒`);
  }
}

out.end();
console.log(`完成：${done} 张，用时 ${((Date.now() - started) / 1000).toFixed(1)}s`);

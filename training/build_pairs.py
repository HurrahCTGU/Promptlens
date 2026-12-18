"""把图片包与元数据配对，生成 (image, prompt) 训练对。

用法：python build_pairs.py data/part-000001.zip data/pairs.jsonl
"""
import json
import sys
import zipfile
from pathlib import Path

import pyarrow.parquet as pq

zip_path = sys.argv[1] if len(sys.argv) > 1 else "data/part-000001.zip"
out_path = sys.argv[2] if len(sys.argv) > 2 else "data/pairs.jsonl"
meta_path = "data/metadata.parquet"
image_dir = Path("data/images")
image_dir.mkdir(parents=True, exist_ok=True)

columns = ["image_name", "prompt", "width", "height", "image_nsfw", "prompt_nsfw"]
table = pq.read_table(meta_path, columns=columns)
rows = table.to_pylist()
print("元数据行数:", len(rows))

by_name = {}
for row in rows:
    name = row.get("image_name")
    if name:
        by_name[Path(str(name)).name] = row

zf = zipfile.ZipFile(zip_path)
entries = [n for n in zf.namelist() if n.lower().endswith((".png", ".jpg", ".jpeg", ".webp"))]
print("压缩包内图片:", len(entries))

written = 0
skipped_nsfw = 0
skipped_short = 0
with open(out_path, "w", encoding="utf-8") as out:
    for entry in entries:
        base = Path(entry).name
        row = by_name.get(base)
        if row is None:
            continue
        if (row.get("image_nsfw") or 0) > 0.2 or (row.get("prompt_nsfw") or 0) > 0.2:
            skipped_nsfw += 1
            continue
        prompt = (row.get("prompt") or "").strip()
        if len(prompt) < 20 or len(prompt) > 600:
            skipped_short += 1
            continue
        target = image_dir / base
        if not target.exists():
            with zf.open(entry) as src, open(target, "wb") as dst:
                dst.write(src.read())
        out.write(json.dumps({"image": base, "prompt": prompt}, ensure_ascii=False) + "\n")
        written += 1

print(f"写入 {written} 对；跳过 NSFW {skipped_nsfw}，跳过长度不合适 {skipped_short}")

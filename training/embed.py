"""用 CLIP 给训练集的图片与提示词算向量，建立检索索引。

用法：
    python embed.py --data data/measured-clean.jsonl --out data/index
"""
import argparse
import json
import os
from pathlib import Path

os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")

import numpy as np
import torch
from PIL import Image
from transformers import CLIPModel, CLIPProcessor


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", default="data/measured-clean.jsonl")
    parser.add_argument("--image-dir", default="data/images")
    parser.add_argument("--model", default="openai/clip-vit-base-patch32")
    parser.add_argument("--out", default="data/index")
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    args = parser.parse_args()

    rows = [json.loads(line) for line in open(args.data, encoding="utf-8")]
    print(f"样本 {len(rows)} 条，设备 {args.device}")

    model = CLIPModel.from_pretrained(args.model).to(args.device).eval()
    processor = CLIPProcessor.from_pretrained(args.model)

    image_vecs = []
    text_vecs = []
    for start in range(0, len(rows), args.batch_size):
        batch = rows[start : start + args.batch_size]
        images = [
            Image.open(Path(args.image_dir) / row["image"]).convert("RGB") for row in batch
        ]
        texts = [row["prompt"] for row in batch]

        with torch.no_grad():
            image_inputs = processor(images=images, return_tensors="pt").to(args.device)
            image_features = model.get_image_features(**image_inputs)
            image_features = image_features / image_features.norm(dim=-1, keepdim=True)

            text_inputs = processor(
                text=texts, return_tensors="pt", padding=True, truncation=True, max_length=77
            ).to(args.device)
            text_features = model.get_text_features(**text_inputs)
            text_features = text_features / text_features.norm(dim=-1, keepdim=True)

        image_vecs.append(image_features.cpu().numpy().astype(np.float16))
        text_vecs.append(text_features.cpu().numpy().astype(np.float16))
        if (start // args.batch_size) % 20 == 0:
            print(f"  {start + len(batch)}/{len(rows)}", flush=True)

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    np.save(out / "image.npy", np.concatenate(image_vecs))
    np.save(out / "text.npy", np.concatenate(text_vecs))
    with open(out / "prompts.jsonl", "w", encoding="utf-8") as f:
        for row in rows:
            f.write(
                json.dumps(
                    {
                        "image": row["image"],
                        "prompt": row["prompt"],
                        "measurement": row.get("measurement", ""),
                    },
                    ensure_ascii=False,
                )
                + "\n"
            )
    print("索引已写入", out)


if __name__ == "__main__":
    main()

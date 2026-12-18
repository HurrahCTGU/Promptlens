"""检索测试 v2：近邻提示词拆成短语，用 CLIP 逐个与原图打分，只保留匹配的。

用法：
    python retrieve2.py --index data/index --image path/to/image.png
"""
import argparse
import json
import re
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from transformers import CLIPModel, CLIPProcessor

STOP = re.compile(
    r"^(?:8k|4k|16k|hd|uhd|ultra hd|high quality|best quality|masterpiece|"
    r"highly detailed|ultra detailed|detailed|sharp focus|artstation|"
    r"trending on \w+|award winning|beautiful|gorgeous|stunning|amazing|"
    r"digital art|render|rendered|photo|photograph)$",
    re.IGNORECASE,
)


def split_segments(prompt: str) -> list[str]:
    return [s.strip() for s in prompt.split(",") if s.strip() and not STOP.match(s.strip())]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", default="data/index")
    parser.add_argument("--image", required=True)
    parser.add_argument("--model", default="models/clip-vit-base-patch32")
    parser.add_argument("--neighbors", type=int, default=8)
    parser.add_argument("--segments", type=int, default=14)
    parser.add_argument("--device", default="cpu")
    args = parser.parse_args()

    index = Path(args.index)
    image_vecs = np.load(index / "image.npy").astype(np.float32)
    rows = [json.loads(line) for line in open(index / "prompts.jsonl", encoding="utf-8")]

    model = CLIPModel.from_pretrained(args.model).to(args.device).eval()
    processor = CLIPProcessor.from_pretrained(args.model)

    image = Image.open(args.image).convert("RGB")
    with torch.no_grad():
        inputs = processor(images=[image], return_tensors="pt").to(args.device)
        query = model.get_image_features(**inputs)
        query = query / query.norm(dim=-1, keepdim=True)
    query = query.cpu().numpy()[0]

    scores = image_vecs @ query
    top = np.argsort(-scores)[: args.neighbors]

    candidates: list[str] = []
    seen = set()
    for i in top:
        for segment in split_segments(rows[i]["prompt"]):
            key = segment.lower()
            if key not in seen:
                seen.add(key)
                candidates.append(segment)

    with torch.no_grad():
        text_inputs = processor(
            text=candidates, return_tensors="pt", padding=True, truncation=True, max_length=77
        ).to(args.device)
        text_features = model.get_text_features(**text_inputs)
        text_features = text_features / text_features.norm(dim=-1, keepdim=True)
    seg_scores = text_features.cpu().numpy() @ query

    order = np.argsort(-seg_scores)[: args.segments]
    chosen = [candidates[i] for i in order]

    print("近邻相似度:", [round(float(scores[i]), 3) for i in top])
    print(f"候选短语 {len(candidates)} 个，保留 {len(chosen)} 个：")
    for i in order:
        print(f"  {seg_scores[i]:.3f}  {candidates[i]}")
    print()
    print("合成提示词:")
    print(", ".join(chosen))


if __name__ == "__main__":
    main()

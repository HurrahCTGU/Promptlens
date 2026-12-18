"""检索测试：给一张图找最相似的样本，并把它们的提示词合成一段。

用法：
    python retrieve.py --index data/index --image path/to/image.png --k 5
"""
import argparse
import json
import re
from collections import Counter
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from transformers import CLIPModel, CLIPProcessor

STOP = re.compile(
    r"^(?:8k|4k|16k|hd|uhd|ultra hd|high quality|best quality|masterpiece|"
    r"highly detailed|ultra detailed|detailed|sharp focus|artstation|"
    r"trending on \w+|award winning|beautiful|gorgeous|stunning|amazing)$",
    re.IGNORECASE,
)


def split_segments(prompt: str) -> list[str]:
    return [s.strip() for s in prompt.split(",") if s.strip() and not STOP.match(s.strip())]


def compose(prompts: list[str], weights: list[float], max_segments: int = 16) -> str:
    """以最相似样本的提示词为骨架，只补充在多个近邻里重复出现的片段。"""
    base = split_segments(prompts[0])
    result = list(base)
    seen = {s.lower() for s in result}

    counter: Counter[str] = Counter()
    display: dict[str, str] = {}
    for prompt, weight in zip(prompts[1:], weights[1:]):
        for segment in set(split_segments(prompt)):
            key = segment.lower()
            counter[key] += weight
            display.setdefault(key, segment)

    for key, _ in counter.most_common():
        if len(result) >= max_segments:
            break
        if key in seen:
            continue
        result.append(display[key])
        seen.add(key)

    return ", ".join(result)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", default="data/index")
    parser.add_argument("--image", required=True)
    parser.add_argument("--model", default="models/clip-vit-base-patch32")
    parser.add_argument("--k", type=int, default=5)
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
    top = np.argsort(-scores)[: args.k]

    prompts = [rows[i]["prompt"] for i in top]
    weights = [float(scores[i]) for i in top]

    print("近邻相似度:", [round(w, 3) for w in weights])
    for rank, i in enumerate(top, 1):
        print(f"  [{rank}] {rows[i]['image']}  {rows[i]['prompt'][:110]}")
    print()
    print("合成提示词:")
    print(compose(prompts, weights))


if __name__ == "__main__":
    main()

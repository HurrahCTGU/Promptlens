"""用微调后的模型给验证集图片生成提示词，人工检查质量。

用法：
    python generate.py --lora runs/smolvlm-lora --n 8
"""
import argparse
import json
import os
from pathlib import Path

os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")

import torch
from PIL import Image
from transformers import AutoProcessor
from peft import PeftModel

try:
    from transformers import AutoModelForImageTextToText as VisionModel
except ImportError:
    from transformers import AutoModelForVision2Seq as VisionModel

INSTRUCTION = (
    "Write a detailed text-to-image prompt that would reproduce this image. "
    "Describe the subject, its appearance and materials, the scene, the composition, "
    "the lighting and the style. Output only the prompt."
)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--lora", default="runs/smolvlm-lora")
    parser.add_argument("--model", default="models/SmolVLM-500M-Instruct")
    parser.add_argument("--data", default="data/measured-clean.jsonl")
    parser.add_argument("--val-samples", type=int, default=200)
    parser.add_argument("--image-dir", default="data/images")
    parser.add_argument("--n", type=int, default=8)
    parser.add_argument("--max-new-tokens", type=int, default=160)
    parser.add_argument("--image-size", type=int, default=512)
    parser.add_argument("--skip", type=int, default=0)
    args = parser.parse_args()

    meta_path = Path(args.lora) / "train_meta.json"
    base_id = args.model
    val_names = None
    if meta_path.exists():
        meta = json.load(open(meta_path, encoding="utf-8"))
        base_id = meta.get("model", args.model)
        val_names = set(meta.get("val", []))

    processor = AutoProcessor.from_pretrained(base_id)
    processor.image_processor.do_image_splitting = False
    processor.image_processor.size = {"height": args.image_size, "width": args.image_size}

    kwargs = {"torch_dtype": torch.bfloat16, "device_map": "cuda"}
    try:
        model = VisionModel.from_pretrained(base_id, use_kernels=False, **kwargs)
    except TypeError:
        model = VisionModel.from_pretrained(base_id, **kwargs)
    model = PeftModel.from_pretrained(model, args.lora)
    model.eval()

    all_rows = [json.loads(line) for line in open(args.data, encoding="utf-8")]
    if val_names is None:
        # 与 train.py 相同的打乱方式，取前 val_samples 条作为验证集
        import random

        random.Random(7).shuffle(all_rows)
        val_names = {row["image"] for row in all_rows[: args.val_samples]}
    rows = [row for row in all_rows if row["image"] in val_names]
    rows = rows[args.skip : args.skip + args.n]

    for row in rows:
        image = Image.open(Path(args.image_dir) / row["image"]).convert("RGB")
        messages = [
            {
                "role": "user",
                "content": [{"type": "image"}, {"type": "text", "text": INSTRUCTION}],
            }
        ]
        text = processor.apply_chat_template(messages, add_generation_prompt=True)
        inputs = processor(text=text, images=[image], return_tensors="pt").to("cuda")
        inputs["pixel_values"] = inputs["pixel_values"].to(torch.bfloat16)
        with torch.no_grad():
            generated = model.generate(
                **inputs,
                max_new_tokens=args.max_new_tokens,
                do_sample=False,
                no_repeat_ngram_size=4,
                repetition_penalty=1.1,
            )
        output = processor.batch_decode(generated, skip_special_tokens=True)[0]
        answer = output.split("Assistant:")[-1].strip()
        print("=" * 70)
        print("图片:", row["image"])
        print("测量:", row["measurement"].replace("\n", " | ")[:220])
        print("原始提示词:", row["prompt"][:300])
        print("模型输出  :", answer[:400])


if __name__ == "__main__":
    main()

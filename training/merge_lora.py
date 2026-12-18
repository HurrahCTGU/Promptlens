"""把 LoRA 合并回基座模型，导出成可直接推理的权重。

用法：
    python merge_lora.py --lora runs/smolvlm-lora --out models/promptlens-merged
"""
import argparse
import json
import os
from pathlib import Path

os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")

import torch
from peft import PeftModel
from transformers import AutoProcessor

try:
    from transformers import AutoModelForImageTextToText as VisionModel
except ImportError:
    from transformers import AutoModelForVision2Seq as VisionModel


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--lora", default="runs/smolvlm-lora")
    parser.add_argument("--out", default="models/promptlens-merged")
    args = parser.parse_args()

    meta = json.load(open(Path(args.lora) / "train_meta.json", encoding="utf-8"))
    base_id = meta["model"]

    kwargs = {"torch_dtype": torch.float32}
    try:
        model = VisionModel.from_pretrained(base_id, use_kernels=False, **kwargs)
    except TypeError:
        model = VisionModel.from_pretrained(base_id, **kwargs)

    model = PeftModel.from_pretrained(model, args.lora)
    model = model.merge_and_unload()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(out_dir, safe_serialization=True)

    processor = AutoProcessor.from_pretrained(args.lora)
    processor.image_processor.do_image_splitting = False
    processor.image_processor.size = {"height": 512, "width": 512}
    processor.save_pretrained(out_dir)

    json.dump(
        {"instruction": meta["instruction"], "base": base_id},
        open(out_dir / "promptlens.json", "w", encoding="utf-8"),
        ensure_ascii=False,
        indent=2,
    )
    print("已合并到", out_dir)


if __name__ == "__main__":
    main()

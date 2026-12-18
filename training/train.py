"""微调一个小型视觉语言模型：图片 → 文生图提示词。

基座：HuggingFaceTB/SmolVLM-500M-Instruct（LoRA 微调，8GB 显存可跑）
数据：measured.jsonl（DiffusionDB 的图 + 原始提示词）

用法：
    python train.py --data data/measured.jsonl --out runs/smolvlm-lora --steps 2000
"""
import argparse
import json
import os
import random
import time
from functools import partial
from pathlib import Path

os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")

import torch
from PIL import Image
from torch.utils.data import DataLoader, Dataset
from transformers import AutoProcessor, get_cosine_schedule_with_warmup
from peft import LoraConfig, get_peft_model

try:  # transformers 5.x 起用这个类名
    from transformers import AutoModelForImageTextToText as VisionModel
except ImportError:  # 旧版本
    from transformers import AutoModelForVision2Seq as VisionModel

INSTRUCTION = (
    "Write a detailed text-to-image prompt that would reproduce this image. "
    "Describe the subject, its appearance and materials, the scene, the composition, "
    "the lighting and the style. Output only the prompt."
)


class PromptDataset(Dataset):
    def __init__(self, rows, image_dir, processor, max_length=1024):
        self.rows = rows
        self.image_dir = Path(image_dir)
        self.processor = processor
        self.max_length = max_length

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        row = self.rows[index]
        image = Image.open(self.image_dir / row["image"]).convert("RGB")
        messages = [
            {"role": "user", "content": [{"type": "image"}, {"type": "text", "text": INSTRUCTION}]},
            {"role": "assistant", "content": [{"type": "text", "text": row["prompt"]}]},
        ]
        full_text = self.processor.apply_chat_template(messages, add_generation_prompt=False)
        prompt_text = self.processor.apply_chat_template(messages[:1], add_generation_prompt=True)

        inputs = self.processor(
            text=full_text, images=[image], return_tensors="pt", truncation=True, max_length=self.max_length
        )
        prompt_len = self.processor(
            text=prompt_text, images=[image], return_tensors="pt", truncation=True, max_length=self.max_length
        )["input_ids"].shape[1]

        labels = inputs["input_ids"].clone()
        labels[:, :prompt_len] = -100
        inputs["labels"] = labels
        return {key: value[0] for key, value in inputs.items()}


def collate(batch, pad_id):
    max_len = max(item["input_ids"].shape[0] for item in batch)
    out = {}
    for key in batch[0]:
        # 图像张量：各样本形状一致，直接堆叠成批
        if key in ("pixel_values", "pixel_attention_mask"):
            out[key] = torch.stack([item[key] for item in batch])
            continue
        padded = []
        for item in batch:
            value = item[key]
            if key == "labels":
                pad = torch.full((max_len - value.shape[0],), -100, dtype=value.dtype)
            else:
                pad = torch.full((max_len - value.shape[0],), pad_id, dtype=value.dtype)
            padded.append(torch.cat([value, pad]))
        out[key] = torch.stack(padded)
    return out


def load_model(model_id: str):
    """加载基座模型；关闭 HF kernels（Windows 上会去找 triton）。"""
    kwargs = {"torch_dtype": torch.bfloat16, "device_map": "cuda"}
    try:
        return VisionModel.from_pretrained(model_id, use_kernels=False, **kwargs)
    except TypeError:
        return VisionModel.from_pretrained(model_id, **kwargs)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--data", default="data/measured.jsonl")
    parser.add_argument("--image-dir", default="data/images")
    parser.add_argument("--model", default="HuggingFaceTB/SmolVLM-500M-Instruct")
    parser.add_argument("--out", default="runs/smolvlm-lora")
    parser.add_argument("--steps", type=int, default=2000)
    parser.add_argument("--batch-size", type=int, default=4)
    parser.add_argument("--grad-accum", type=int, default=4)
    parser.add_argument("--lr", type=float, default=1e-4)
    parser.add_argument("--max-samples", type=int, default=0)
    parser.add_argument("--val-samples", type=int, default=200)
    parser.add_argument("--image-size", type=int, default=512)
    parser.add_argument("--workers", type=int, default=2)
    parser.add_argument("--save-every", type=int, default=400)
    parser.add_argument("--resume", default=None, help="从断点目录继续训练")
    args = parser.parse_args()

    rows = [json.loads(line) for line in open(args.data, encoding="utf-8")]
    random.Random(7).shuffle(rows)
    if args.max_samples:
        rows = rows[: args.max_samples + args.val_samples]
    val_rows = rows[: args.val_samples]
    train_rows = rows[args.val_samples :]
    print(f"训练 {len(train_rows)} 条，验证 {len(val_rows)} 条")

    processor = AutoProcessor.from_pretrained(args.model)
    processor.image_processor.do_image_splitting = False
    # 固定成正方形，批内尺寸一致（不同宽高比无法堆叠）
    processor.image_processor.size = {"height": args.image_size, "width": args.image_size}
    pad_id = processor.tokenizer.pad_token_id

    model = load_model(args.model)
    model.config.use_cache = False
    model.gradient_checkpointing_enable()

    lora = LoraConfig(
        r=16,
        lora_alpha=32,
        lora_dropout=0.05,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    )
    if args.resume:
        from peft import PeftModel

        model = PeftModel.from_pretrained(model, args.resume, is_trainable=True)
        print(f"已从断点恢复：{args.resume}")
    else:
        model = get_peft_model(model, lora)
    model.print_trainable_parameters()

    dataset = PromptDataset(train_rows, args.image_dir, processor)
    loader = DataLoader(
        dataset,
        batch_size=args.batch_size,
        shuffle=True,
        num_workers=args.workers,
        collate_fn=partial(collate, pad_id=pad_id),
        drop_last=True,
        # Windows 下每个 epoch 重建 worker 会死锁，必须让 worker 常驻
        persistent_workers=args.workers > 0,
        timeout=300 if args.workers > 0 else 0,
    )

    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.01)
    scheduler = get_cosine_schedule_with_warmup(
        optimizer, num_warmup_steps=max(10, args.steps // 20), num_training_steps=args.steps
    )

    step = 0
    started = time.time()
    running = 0.0
    model.train()
    while step < args.steps:
        for batch in loader:
            batch = {key: value.to("cuda") for key, value in batch.items()}
            if "pixel_values" in batch:
                batch["pixel_values"] = batch["pixel_values"].to(torch.bfloat16)
            loss = model(**batch).loss / args.grad_accum
            loss.backward()
            running += loss.item()

            if (step + 1) % args.grad_accum == 0:
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                optimizer.step()
                scheduler.step()
                optimizer.zero_grad(set_to_none=True)

            step += 1
            if step % 20 == 0:
                elapsed = time.time() - started
                print(
                    f"step {step}/{args.steps}  loss {running / 20:.4f}  "
                    f"{step / elapsed:.2f} step/s  显存 {torch.cuda.max_memory_allocated() / 1e9:.1f}GB",
                    flush=True,
                )
                running = 0.0
            if args.save_every and step % args.save_every == 0:
                ckpt = Path(args.out) / "checkpoint"
                ckpt.mkdir(parents=True, exist_ok=True)
                model.save_pretrained(ckpt)
                print(f"已保存断点（step {step}）", flush=True)
            if step >= args.steps:
                break

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    model.save_pretrained(out_dir)
    processor.save_pretrained(out_dir)
    json.dump(
        {"model": args.model, "instruction": INSTRUCTION, "val": [r["image"] for r in val_rows]},
        open(out_dir / "train_meta.json", "w", encoding="utf-8"),
        ensure_ascii=False,
        indent=2,
    )
    print("已保存到", out_dir)


if __name__ == "__main__":
    main()

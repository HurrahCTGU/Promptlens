"""把（微调后的）SmolVLM / Idefics3 导出成两个 ONNX 图，供 App 里用 onnxruntime 推理。

    vision.onnx   pixel_values, pixel_attention_mask  ->  image_hidden_states
    decoder.onnx  input_ids, attention_mask, position_ids, image_hidden_states, past_*  ->  logits, present_*

图像特征在解码器图内部完成合并，JS 侧不需要自己拼 embedding。

用法：
    python export_idefics3.py --model models/promptlens-merged --out models/promptlens-onnx
"""
import argparse
import json
import os
from pathlib import Path

os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")

import torch
import torch.nn as nn
from transformers import AutoProcessor
from transformers.cache_utils import DynamicCache

try:
    from transformers import AutoModelForImageTextToText as VisionModel
except ImportError:
    from transformers import AutoModelForVision2Seq as VisionModel


class VisionGraph(nn.Module):
    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, pixel_values):
        # 直接走视觉塔 + 连接器，跳过 get_image_features 里基于 unfold 的掩码计算
        # （推理时图片统一缩放成 512×512，没有黑边，掩码恒为全 1）
        core = self.model.model
        batch, images, channels, height, width = pixel_values.shape
        flat = pixel_values.view(batch * images, channels, height, width)
        hidden = core.vision_model(pixel_values=flat, patch_attention_mask=None)
        return core.connector(hidden.last_hidden_state)


class DecoderGraph(nn.Module):
    """past / present 统一成一个张量 [层数, 2, 批, 头, 序列, 头维]，JS 侧只需要维护一个数组。"""

    def __init__(self, model, num_layers):
        super().__init__()
        self.model = model
        self.num_layers = num_layers

    def forward(self, input_ids, attention_mask, position_ids, image_hidden_states, past):
        cache = None
        if past.shape[-2] > 0:
            cache = DynamicCache.from_legacy_cache(
                tuple((past[i, 0], past[i, 1]) for i in range(self.num_layers))
            )
        out = self.model(
            input_ids=input_ids,
            attention_mask=attention_mask,
            position_ids=position_ids,
            past_key_values=cache,
            image_hidden_states=image_hidden_states,
            use_cache=True,
        )
        legacy = out.past_key_values.to_legacy_cache()
        present = torch.stack([torch.stack([key, value]) for key, value in legacy])
        return out.logits, present


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--out", default="models/promptlens-onnx")
    parser.add_argument("--image-size", type=int, default=512)
    parser.add_argument("--opset", type=int, default=17)
    args = parser.parse_args()

    # eager 注意力更容易被旧版导出器追踪（SDPA 的 autograd 函数会报 unordered_map 错误）
    model = VisionModel.from_pretrained(
        args.model, torch_dtype=torch.float32, attn_implementation="eager"
    ).eval()
    processor = AutoProcessor.from_pretrained(args.model)
    processor.image_processor.do_image_splitting = False
    processor.image_processor.size = {"height": args.image_size, "width": args.image_size}

    text_config = model.config.text_config
    num_layers = text_config.num_hidden_layers
    num_heads = text_config.num_attention_heads
    num_kv_heads = getattr(text_config, "num_key_value_heads", num_heads)
    head_dim = text_config.hidden_size // num_heads

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    # ---------- 视觉塔 ----------
    vision = VisionGraph(model).eval()
    dummy_pixels = torch.randn(1, 1, 3, args.image_size, args.image_size)
    torch.onnx.export(
        vision,
        (dummy_pixels,),
        str(out_dir / "vision.onnx"),
        input_names=["pixel_values"],
        output_names=["image_hidden_states"],
        # 视觉塔内部用了 unfold，动态轴会让旧版导出器失败；推理固定为 1×1×512×512，静态即可
        dynamic_axes=None,
        opset_version=args.opset,
        do_constant_folding=True,
        dynamo=False,
    )
    print("vision.onnx 完成")

    # ---------- 解码器 ----------
    with torch.no_grad():
        image_hidden_states = vision(dummy_pixels)
    image_tokens = image_hidden_states.shape[1]
    print("图像 token 数:", image_tokens, "hidden:", image_hidden_states.shape[-1])

    decoder = DecoderGraph(model, num_layers).eval()
    seq = 8
    dummy_ids = torch.randint(0, 1000, (1, seq))
    dummy_attention = torch.ones(1, seq, dtype=torch.long)
    dummy_positions = torch.arange(seq).unsqueeze(0)
    empty_past = torch.zeros(num_layers, 2, 1, num_kv_heads, 0, head_dim)

    input_names = ["input_ids", "attention_mask", "position_ids", "image_hidden_states", "past"]
    output_names = ["logits", "present"]
    dynamic_axes = {
        "input_ids": {0: "batch", 1: "seq"},
        "attention_mask": {0: "batch", 1: "total_seq"},
        "position_ids": {0: "batch", 1: "seq"},
        "image_hidden_states": {0: "batch", 1: "image_seq"},
        "past": {2: "batch", 4: "past_seq"},
        "logits": {0: "batch", 1: "seq"},
        "present": {2: "batch", 4: "total_seq"},
    }

    from torch.export import Dim

    batch = Dim("batch")
    seq = Dim("seq")
    total = Dim("total_seq")
    image_seq = Dim("image_seq")
    past_seq = Dim("past_seq")
    dynamic_shapes = {
        "input_ids": {0: batch, 1: seq},
        "attention_mask": {0: batch, 1: total},
        "position_ids": {0: batch, 1: seq},
        "image_hidden_states": {0: batch, 1: image_seq},
        "past": {2: batch, 4: past_seq},
    }

    export_args = (dummy_ids, dummy_attention, dummy_positions, image_hidden_states, empty_past)
    try:
        torch.onnx.export(
            decoder,
            export_args,
            str(out_dir / "decoder.onnx"),
            input_names=input_names,
            output_names=output_names,
            dynamic_shapes=dynamic_shapes,
            opset_version=args.opset,
            dynamo=True,
        )
        print("decoder.onnx 完成（dynamo）")
    except Exception as error:  # noqa: BLE001
        print("dynamo 失败，改用旧版导出器：", str(error)[:200])
        torch.onnx.export(
            decoder,
            export_args,
            str(out_dir / "decoder.onnx"),
            input_names=input_names,
            output_names=output_names,
            dynamic_axes=dynamic_axes,
            opset_version=args.opset,
            do_constant_folding=True,
            dynamo=False,
        )
        print("decoder.onnx 完成（旧版）")

    # ---------- 推理所需的元信息 ----------
    tokenizer = processor.tokenizer
    image_token_id = tokenizer.convert_tokens_to_ids("<image>")
    prompt = "<|im_start|>User:<image>{instruction}<end_of_utterance>\nAssistant:"
    instruction = json.load(open(Path(args.model) / "promptlens.json", encoding="utf-8"))[
        "instruction"
    ] if (Path(args.model) / "promptlens.json").exists() else "Describe this image."

    meta = {
        "image_size": args.image_size,
        "image_tokens": int(image_tokens),
        "image_token_id": int(image_token_id),
        "num_layers": num_layers,
        "num_kv_heads": num_kv_heads,
        "head_dim": head_dim,
        "hidden_size": text_config.hidden_size,
        "vocab_size": text_config.vocab_size,
        "eos_token_id": tokenizer.convert_tokens_to_ids("<end_of_utterance>"),
        "instruction": instruction,
        "prompt_template": prompt,
    }
    json.dump(meta, open(out_dir / "model.json", "w", encoding="utf-8"), ensure_ascii=False, indent=2)

    # 前缀与后缀的 token id，JS 侧直接拼
    prefix_ids = tokenizer(
        "<|im_start|>User:<fake_token_around_image><global-img>", add_special_tokens=False
    )["input_ids"]
    suffix_ids = tokenizer(
        "<fake_token_around_image>", add_special_tokens=False
    )["input_ids"]
    tail_ids = tokenizer("<end_of_utterance>\nAssistant:", add_special_tokens=False)["input_ids"]
    instruction_ids = tokenizer(instruction, add_special_tokens=False)["input_ids"]
    json.dump(
        {
            "prefix": prefix_ids,
            "image_wrap": suffix_ids,
            "tail": tail_ids,
            "instruction": instruction_ids,
        },
        open(out_dir / "tokens.json", "w", encoding="utf-8"),
        indent=2,
    )

    # 词表（id -> 文本片段），用于把生成的 id 还原成文字
    vocab = tokenizer.get_vocab()
    id_to_token = {str(v): k for k, v in vocab.items()}
    json.dump(id_to_token, open(out_dir / "vocab.json", "w", encoding="utf-8"), ensure_ascii=False)

    processor.save_pretrained(out_dir / "processor")
    for name in ("vision.onnx", "decoder.onnx"):
        size = (out_dir / name).stat().st_size / 1e6
        print(f"{name}: {size:.0f} MB")


if __name__ == "__main__":
    main()

"""把 CLIP 的视觉塔（含投影层）导出成 ONNX，App 里只需要这一半。

用法：
    python export_clip.py --model models/clip-vit-base-patch32 --out models/clip-vision
"""
import argparse
import json
from pathlib import Path

import torch
import torch.nn as nn
from transformers import CLIPModel


class VisionWithProjection(nn.Module):
    """CLIP 视觉塔 + 线性投影，输出 512 维图像向量。"""

    def __init__(self, clip: CLIPModel):
        super().__init__()
        self.vision = clip.vision_model
        self.projection = clip.visual_projection

    def forward(self, pixel_values: torch.Tensor) -> torch.Tensor:
        output = self.vision(pixel_values=pixel_values)
        return self.projection(output.pooler_output)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="models/clip-vit-base-patch32")
    parser.add_argument("--out", default="models/clip-vision")
    parser.add_argument("--quantize", action="store_true")
    args = parser.parse_args()

    clip = CLIPModel.from_pretrained(args.model).eval()
    wrapper = VisionWithProjection(clip).eval()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    onnx_path = out_dir / "vision.onnx"

    dummy = torch.randn(1, 3, 224, 224)
    torch.onnx.export(
        wrapper,
        (dummy,),
        str(onnx_path),
        input_names=["pixel_values"],
        output_names=["image_embeds"],
        dynamic_axes={"pixel_values": {0: "batch"}, "image_embeds": {0: "batch"}},
        opset_version=17,
        do_constant_folding=True,
    )

    config = {
        "image_size": clip.config.vision_config.image_size,
        "patch_size": clip.config.vision_config.patch_size,
        "projection_dim": clip.config.projection_dim,
        "mean": [0.48145466, 0.4578275, 0.40821073],
        "std": [0.26862954, 0.26130258, 0.27577711],
    }
    json.dump(config, open(out_dir / "clip.json", "w"), indent=2)

    if args.quantize:
        from onnxruntime.quantization import QuantType, quantize_dynamic

        quantized = out_dir / "vision-int8.onnx"
        quantize_dynamic(str(onnx_path), str(quantized), weight_type=QuantType.QInt8)
        print("已量化:", quantized)

    print("导出完成:", onnx_path, f"{onnx_path.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()

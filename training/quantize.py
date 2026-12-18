"""把注入 LoRA 后的 fp32 ONNX 量化成 4-bit，供 App 内直接推理。

实测 int8 动态量化会让这个 500M 小模型的解码器输出退化成重复循环，
4-bit block 量化（MatMulNBits）更稳，官方仓库的 q4 权重也是这种做法。

transformers.js 的 q4 对应文件名后缀 `_q4`。

用法：
    python quantize.py --model models/app-model
"""

from __future__ import annotations

import argparse
from pathlib import Path

import numpy as np
import onnx
from onnx import numpy_helper
from onnxruntime.quantization.matmul_nbits_quantizer import MatMulNBitsQuantizer


def quantize_matmul_4bit(src: Path, dst: Path) -> None:
    quantizer = MatMulNBitsQuantizer(
        model=str(src),
        bits=4,
        block_size=128,
        is_symmetric=True,
        accuracy_level=4,
    )
    quantizer.process()
    quantizer.model.save_model_to_file(str(dst), use_external_data_format=False)


def quantize_embed_tokens(src: Path, dst: Path) -> None:
    """词表只是查表，量化成 int8 + 反量化，体积能降到四分之一。

    官方仓库的 embed_tokens_quantized.onnx 就是这么做的。
    """
    model = onnx.load(str(src))
    graph = model.graph

    target = None
    for init in graph.initializer:
        if init.data_type != onnx.TensorProto.FLOAT:
            continue
        array = numpy_helper.to_array(init)
        if array.ndim == 2 and array.size > 1_000_000:
            target = init
            break
    if target is None:
        raise RuntimeError("未找到词表权重")

    array = numpy_helper.to_array(target)
    max_abs = float(np.abs(array).max()) or 1.0
    scale = max_abs / 127.0

    quantized = np.clip(np.round(array / scale), -127, 127).astype(np.int8)
    scale_array = np.array(scale, dtype=np.float32)

    q_name = f"{target.name}_quantized"
    s_name = f"{target.name}_scale"
    dq_name = f"{target.name}_dequantized"

    graph.initializer.remove(target)
    graph.initializer.append(numpy_helper.from_array(quantized, name=q_name))
    graph.initializer.append(numpy_helper.from_array(scale_array, name=s_name))

    dq_node = onnx.helper.make_node(
        "DequantizeLinear",
        inputs=[q_name, s_name],
        outputs=[dq_name],
        name="EmbedTokensDequantize",
    )

    replaced = False
    for index, node in enumerate(graph.node):
        if target.name in node.input:
            node.input[list(node.input).index(target.name)] = dq_name
            graph.node.insert(index, dq_node)
            replaced = True
            break
    if not replaced:
        raise RuntimeError("词表权重没有被任何节点引用")

    onnx.save(model, str(dst))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="models/app-model")
    args = parser.parse_args()

    onnx_dir = Path(args.model) / "onnx"

    print("量化 decoder（4-bit）…")
    quantize_matmul_4bit(
        onnx_dir / "decoder_model_merged.onnx",
        onnx_dir / "decoder_model_merged_q4.onnx",
    )
    print(f"  -> {(onnx_dir / 'decoder_model_merged_q4.onnx').stat().st_size / 1e6:.0f} MB")

    print("量化 vision encoder（4-bit）…")
    quantize_matmul_4bit(
        onnx_dir / "vision_encoder.onnx",
        onnx_dir / "vision_encoder_q4.onnx",
    )
    print(f"  -> {(onnx_dir / 'vision_encoder_q4.onnx').stat().st_size / 1e6:.0f} MB")

    print("量化词表（int8 查表）…")
    quantize_embed_tokens(
        onnx_dir / "embed_tokens.onnx",
        onnx_dir / "embed_tokens_quantized.onnx",
    )
    print(f"  -> {(onnx_dir / 'embed_tokens_quantized.onnx').stat().st_size / 1e6:.0f} MB")

    total = sum(
        f.stat().st_size
        for f in onnx_dir.glob("*.onnx")
        if f.stem.endswith("_q4") or f.stem.endswith("_quantized")
    )
    print(f"\n模型包总体积：{total / 1e6:.0f} MB")


if __name__ == "__main__":
    main()

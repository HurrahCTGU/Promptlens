"""把 LoRA 微调权重注入官方 ONNX，得到可直接在 App 内推理的模型。

官方 SmolVLM ONNX 的权重与 HuggingFace safetensors 一一对应（ONNX 存的是转置），
因此可以直接把 base 权重换成"base + LoRA 增量"，无需重新导出。

用法：
    python inject_lora.py --base models/onnx-base --lora runs/smolvlm-lora --out models/app-model
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
from pathlib import Path

import numpy as np
import onnx
from onnx import numpy_helper
from safetensors import safe_open


# ONNX 权重名 -> safetensors 权重名 的规则
DECODER_MAP = {
    "attn.q_proj": "self_attn.q_proj",
    "attn.k_proj": "self_attn.k_proj",
    "attn.v_proj": "self_attn.v_proj",
    "attn.o_proj": "self_attn.o_proj",
}


def load_lora(lora_dir: Path) -> tuple[dict[str, np.ndarray], float]:
    """读取 LoRA 的 A/B 矩阵，并按模块路径组织。"""
    config = json.loads((lora_dir / "adapter_config.json").read_text(encoding="utf-8"))
    scaling = config["lora_alpha"] / config["r"]

    pairs: dict[str, dict[str, np.ndarray]] = {}
    with safe_open(str(lora_dir / "adapter_model.safetensors"), "pt") as f:
        for key in f.keys():
            # base_model.model.<模块路径>.lora_A.weight
            if not key.startswith("base_model.model."):
                continue
            body = key[len("base_model.model.") :]
            if ".lora_A.weight" in body:
                module, side = body.replace(".lora_A.weight", ""), "A"
            elif ".lora_B.weight" in body:
                module, side = body.replace(".lora_B.weight", ""), "B"
            else:
                continue
            pairs.setdefault(module, {})[side] = f.get_tensor(key).float().numpy()

    deltas: dict[str, np.ndarray] = {}
    for module, ab in pairs.items():
        if "A" not in ab or "B" not in ab:
            continue
        # W' = W + B @ A * scaling，形状 (out, in)
        # 键名带上 .weight，与 safetensors / ONNX 里的权重名保持一致
        deltas[f"{module}.weight"] = (ab["B"] @ ab["A"]) * scaling

    return deltas, scaling


def build_weight_index(safetensors_path: Path) -> dict[str, np.ndarray]:
    """读取 base 权重，供 ONNX 替换时对照。"""
    weights: dict[str, np.ndarray] = {}
    with safe_open(str(safetensors_path), "pt") as f:
        for key in f.keys():
            weights[key] = f.get_tensor(key).float().numpy()
    return weights


def patch_decoder(
    onnx_path: Path,
    out_path: Path,
    deltas: dict[str, np.ndarray],
    base_weights: dict[str, np.ndarray],
) -> tuple[int, int]:
    """decoder_model_merged：权重名清晰，直接按规则映射。"""
    model = onnx.load(str(onnx_path))
    initializers = {i.name: i for i in model.graph.initializer}

    patched = 0
    missing: list[str] = []

    for name, init in initializers.items():
        # model.layers.N.attn.q_proj.MatMul.weight
        if not name.endswith(".MatMul.weight"):
            continue
        parts = name.split(".")
        if len(parts) < 5 or parts[0] != "model" or parts[1] != "layers":
            continue

        layer = parts[2]
        # 取出 attn.q_proj / mlp.gate_proj 这样的模块名
        module = ".".join(parts[3:-2])  # 去掉末尾的 MatMul.weight
        safetensors_module = module
        for onnx_name, pt_name in DECODER_MAP.items():
            if module == onnx_name:
                safetensors_module = pt_name
                break

        key = f"model.text_model.layers.{layer}.{safetensors_module}.weight"
        delta = deltas.get(key)
        if delta is None:
            missing.append(key)
            continue

        base = base_weights.get(key)
        if base is None:
            missing.append(f"{key} (base 权重缺失)")
            continue

        current = numpy_helper.to_array(init)
        # 校验：ONNX 里的权重必须与 base 权重完全一致，否则说明映射错了
        if _fingerprint(current) != _fingerprint(base.T):
            missing.append(f"{key} 与 base 权重不一致，已跳过")
            continue

        updated = base + delta  # (out, in)
        init.CopyFrom(numpy_helper.from_array(updated.T.astype(current.dtype), name=name))
        patched += 1

    onnx.save(model, str(out_path))
    return patched, len(missing)


def _fingerprint(array: np.ndarray) -> tuple:
    """用形状 + 数据指纹精确标识一个权重，避免靠命名或顺序猜。"""
    contiguous = np.ascontiguousarray(array, dtype=np.float32)
    return contiguous.shape, hashlib.blake2b(contiguous.tobytes(), digest_size=16).digest()


def patch_vision(
    onnx_path: Path,
    out_path: Path,
    deltas: dict[str, np.ndarray],
    base_weights: dict[str, np.ndarray],
) -> tuple[int, int]:
    """vision_encoder：权重名是匿名的 onnx::MatMul_XXXX，靠数值指纹反查。

    官方 ONNX 的权重与 base safetensors 完全相等（已验证误差 0.0），
    所以可以对每个匿名 initializer 做指纹比对，精确找出它对应哪个模块，
    再把 base + LoRA 增量写回去。比按形状/顺序猜测可靠。
    """
    model = onnx.load(str(onnx_path))

    # 指纹 -> 模块名（只登记 LoRA 改过的视觉塔权重）
    lookup: dict[tuple, str] = {}
    targets: dict[str, np.ndarray] = {}
    for key, delta in deltas.items():
        if not key.startswith("model.vision_model."):
            continue
        base = base_weights.get(key)
        if base is None:
            continue
        updated = base + delta  # (out, in)
        targets[key] = updated
        lookup[_fingerprint(base.T)] = key

    patched = 0
    for init in model.graph.initializer:
        array = numpy_helper.to_array(init)
        if array.dtype != np.float32:
            continue
        key = lookup.get(_fingerprint(array))
        if key is None:
            continue
        updated = targets[key]
        init.CopyFrom(
            numpy_helper.from_array(updated.T.astype(array.dtype), name=init.name)
        )
        patched += 1

    onnx.save(model, str(out_path))
    return patched, len(targets) - patched


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default="models/onnx-base")
    parser.add_argument("--lora", default="runs/smolvlm-lora")
    parser.add_argument("--base-weights", default="models/SmolVLM-500M-Instruct/model.safetensors")
    parser.add_argument("--out", default="models/app-model")
    args = parser.parse_args()

    base_dir = Path(args.base)
    lora_dir = Path(args.lora)
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    print("读取 LoRA …")
    deltas, scaling = load_lora(lora_dir)
    print(f"  {len(deltas)} 个模块有增量，scaling = {scaling}")

    print("读取 base 权重 …")
    base_weights = build_weight_index(Path(args.base_weights))
    print(f"  {len(base_weights)} 个张量")

    print("注入 decoder …")
    patched, missing = patch_decoder(
        base_dir / "decoder_model_merged.onnx",
        out_dir / "decoder_model_merged.onnx",
        deltas,
        base_weights,
    )
    print(f"  已注入 {patched} 个，缺失 {missing} 个")

    print("注入 vision encoder …")
    patched_v, unmatched_v = patch_vision(
        base_dir / "vision_encoder.onnx",
        out_dir / "vision_encoder.onnx",
        deltas,
        base_weights,
    )
    print(f"  已注入 {patched_v} 个，未匹配 {unmatched_v} 个")

    # embed_tokens 不含 LoRA 目标模块，直接复制
    shutil.copy2(base_dir / "embed_tokens.onnx", out_dir / "embed_tokens.onnx")

    # 配置文件原样带过去
    for name in [
        "config.json",
        "generation_config.json",
        "preprocessor_config.json",
        "processor_config.json",
        "tokenizer.json",
        "tokenizer_config.json",
        "special_tokens_map.json",
        "added_tokens.json",
        "vocab.json",
        "merges.txt",
        "chat_template.json",
    ]:
        src = base_dir / name
        if src.exists():
            shutil.copy2(src, out_dir / name)

    print(f"完成：{out_dir}")


if __name__ == "__main__":
    main()

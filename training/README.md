# 训练自己的本地模型

这个目录是 PromptLens「内置模型」的全部训练与导出脚本。跑完之后把模型包发到 GitHub Release，
App 里选「内置模型」就能完全离线出提示词——不需要 Python、不需要联网。

模型负责"看懂画面"（主体、材质、场景、风格），App 里的本地测量负责"不许写偏"（颜色带色值、曝光、清晰区域、景深、光线、颗粒）。两者拼成最终提示词。

## 目录

| 文件 | 作用 |
| --- | --- |
| `build_pairs.py` | 把 DiffusionDB 的图片包与元数据配成 (图片, 提示词) |
| `measure.mjs` | 用 App 同一份 `shared/vision.ts` 给每张图算测量值 |
| `clean_prompts.py` | 清洗训练目标，去掉纯画质/平台标签 |
| `train.py` | LoRA 微调 SmolVLM-500M（指令 → 提示词） |
| `generate.py` | 抽样看模型输出质量 |
| `merge_lora.py` | 把 LoRA 合并回基座权重（调试用，导出不需要） |
| `inject_lora.py` | **把 LoRA 增量注入官方 ONNX**，得到 App 内可直接推理的模型 |
| `quantize.py` | 4-bit 量化，2GB → 310MB |
| `test-onnx.mjs` | 用 transformers.js 直接跑导出的模型，验证质量 |
| `build_all.sh` | 一键完成配对 → 测量 → 清洗 |
| `serve.py` | 旧方案：把模型包成 OpenAI 兼容服务（已不需要，留作参考） |
| `embed.py` / `retrieve*.py` | CLIP 检索实验（效果一般，仅供参考） |
| `export_*.py` | 早期 ONNX 导出尝试（解码器受工具链限制，已被 inject_lora 取代） |

## 环境

```bash
python -m venv .venv
./.venv/Scripts/python.exe -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu128
./.venv/Scripts/python.exe -m pip install transformers datasets peft accelerate pyarrow pillow numpy onnxscript
```

注意版本配对：torch 2.9.x 要配 torchvision **0.24.x**（0.26 配的是 torch 2.11，装错会报
`operator torchvision::nms does not exist`）。国内网络建议把 PyPI 换成镜像，例如
`-i https://mirrors.cloud.tencent.com/pypi/simple/`。

## 数据

用的是 ModelScope 上的 `AI-ModelScope/diffusiondb`（Stable Diffusion 生成图 + 原始提示词）：

```bash
# 元数据与图片包（每包约 600MB、1000 张）
curl -L -o data/metadata.parquet \
  "https://www.modelscope.cn/api/v1/datasets/AI-ModelScope/diffusiondb/repo?Revision=master&FilePath=metadata.parquet"
curl -L -o data/part-000001.zip \
  "https://www.modelscope.cn/api/v1/datasets/AI-ModelScope/diffusiondb/repo?Revision=master&FilePath=images/part-000001.zip"

# 配对 → 测量 → 清洗（会处理 data/parts/ 下所有包）
bash build_all.sh
```

`build_pairs.py` 会过滤 NSFW 分数过高的样本；`clean_prompts.py` 会去掉 `8k`、`masterpiece`、
`trending on artstation` 这类不可验证的画质标签——和 App 里的提示词原则一致。

## 训练

```bash
HF_ENDPOINT=https://hf-mirror.com ./.venv/Scripts/python.exe -u train.py \
  --data data/measured-clean.jsonl \
  --model models/SmolVLM-500M-Instruct \
  --out runs/smolvlm-lora \
  --steps 1600 --batch-size 8 --grad-accum 2 --workers 2 --save-every 400
```

- 8GB 显存可跑（实测占 2.6GB），约 0.7 步/秒，1600 步大约 40 分钟。
- Windows 上 DataLoader 必须 `persistent_workers`（每个 epoch 重建 worker 会死锁）。
- 训练时不要并行跑别的占显存的活，会 OOM。
- 断点续训：加 `--resume runs/smolvlm-lora/checkpoint`。

看效果：

```bash
./.venv/Scripts/python.exe generate.py --lora runs/smolvlm-lora --n 4
```

## 导出成 App 内可用的模型

App 用 `@huggingface/transformers`（ONNX Runtime）在进程内推理，模型目录结构是：

```
promptlens-v1/
  config.json  tokenizer.json  preprocessor_config.json  …
  onnx/
    vision_encoder_q4.onnx
    decoder_model_merged_q4.onnx
    embed_tokens_quantized.onnx
```

三步走：

```bash
# 1. 下载官方 SmolVLM 的 fp32 ONNX（约 2GB）
#    https://huggingface.co/HuggingFaceTB/SmolVLM-500M-Instruct/tree/main/onnx
#    放到 models/onnx-base/，并把 tokenizer / config 等文件一并放进去

# 2. 把 LoRA 增量注入官方 ONNX
./.venv/Scripts/python.exe inject_lora.py \
  --base models/onnx-base --lora runs/smolvlm-lora --out models/app-model

# 3. 量化（4-bit）
./.venv/Scripts/python.exe quantize.py --model models/app-model
```

**为什么不用 optimum 重新导出**：Idefics3 的解码器带 KV 缓存时，optimum 的新旧导出器都无法追踪。
但官方仓库本来就带 ONNX 权重，而它与 safetensors 权重一一对应（ONNX 存的是转置，误差 0.0），
所以可以直接把 `base + LoRA 增量` 写回 ONNX 的 initializer——`inject_lora.py` 用权重指纹精确反查
每个匿名权重对应哪个模块，260 个模块全部命中、0 缺失。

**量化踩过的坑**：int8 动态量化会让这个 500M 小模型的解码器输出退化成重复循环；
4-bit block 量化（MatMulNBits）质量无损，体积从 2GB 降到 310MB。

验证：

```bash
node test-onnx.mjs ../.verify/sample.png models/app-model
```

## 发布模型包

App 首次使用时从 GitHub Release 下载模型包。Release 资产不允许带目录，所以权重用扁平命名
（`onnx/vision_encoder_q4.onnx` → 资产名 `onnx-vision_encoder_q4.onnx`），
完整清单见 `electron/localModel.ts` 的 `MODEL_FILES`。

把 `models/app-model/` 里的文件按资产名上传到 Release（tag `model-v1`）即可。
国内网络慢时，可以把同一批文件放到任意静态文件服务，再用环境变量
`PROMPTLENS_MODEL_URL` 指向它。

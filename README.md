# PromptLens

**把一张图片还原成一段可以复现它的 AI 绘画提示词。**  
Analyze an image, get a precise text-to-image prompt back.

![截图](docs/screenshot-result.png)

PromptLens 有三种工作方式：

- **本地测量（默认）**：不联网、不调用任何模型、不需要 API Key。直接从像素里量出色彩、曝光、清晰区域与景深、构图、光线倾向和质感，写成提示词。量出来的值不会"编"，所以这一段比模型描述更可靠。
- **内置模型**：软件里直接跑自己训练的视觉模型，模型负责"看懂画面"（主体、材质、场景、风格），测量值负责"不许写偏"。全程不联网、不需要 API Key，也不需要装 Python。
- **AI 增强（可选）**：把本地测量结果当作硬约束交给视觉大模型，由模型补上画面里"是什么"。

测量值负责"不许写偏"，模型负责"看懂画面"——三种方式都建立在这句话上。

| 本地测量 | 画面拆解 |
| --- | --- |
| ![本地测量](docs/screenshot-local.png) | ![画面拆解](docs/screenshot-inventory.png) |

> 截图用于展示界面：示例图片是合成的，AI 增强的提示词内容来自项目内置的演示接口（`scripts/mock-server.mjs`），并非真实模型输出。

---

## 目录

- [本地测量能测出什么](#本地测量能测出什么)
- [内置模型是怎么来的](#内置模型是怎么来的)
- [AI 增强怎么保证精确](#ai-增强怎么保证精确)
- [功能](#功能)
- [下载](#下载)
- [快速开始](#快速开始)
- [支持的模型服务](#支持的模型服务)
- [输出格式](#输出格式)
- [隐私](#隐私)
- [本地开发](#本地开发)
- [常见问题](#常见问题)
- [许可证](#许可证)

## 本地测量能测出什么

全部在本地完成（`shared/vision.ts`），不需要任何模型：

| 维度 | 测量方式 |
| --- | --- |
| 色板 | k-means 聚类，给出 6 个主色、色名、HEX 与占比 |
| 曝光 | 亮度直方图：暗部 / 中间调 / 高光占比，低调或高调 |
| 色温 | 暖色与冷色像素的比例 |
| 饱和度、对比度 | HSV 饱和度均值、亮度标准差 |
| 清晰区域 | 拉普拉斯能量分块，找出细节最集中的九宫格位置 |
| 景深 | 清晰块与模糊块的能量比，判断浅景深 / 适中 / 全景深 |
| 构图 | 边缘能量重心、左右对称度、留白比例 |
| 光线倾向 | 高光是否落在清晰主体上、主体与高光的亮度差，判断逆光倾向 |
| 质感 | 原分辨率小块的高频残差估计颗粒；四角与相邻边缘的亮度差判断暗角 |

生成的提示词段示例（真实测量输出）：

> 竖构图 3:4；清晰区域位于中下；背景明显虚化（浅景深）；逆光/侧逆光倾向，高光集中于左中；主色暖橙 #E7A978、辅色棕 #665555、辅色浅棕 #896B5E；整体偏暖色温；饱和度适中；对比度适中；轻微暗角

**测不出来的**：画面里是什么（人、猫、建筑）、什么材质、什么姿态、什么情绪、什么艺术风格——这些必须靠"看懂"图片。所以本地模式下，左侧有一个"主体描述"输入框，由你补一句。

## 内置模型是怎么来的

「内置模型」用的是本仓库 `training/` 里训练出来的模型：SmolVLM-500M + LoRA，
在 1.2 万组「图片 → 提示词」上微调，训练、导出、量化脚本都在 `training/` 里。

模型**直接跑在软件进程内**（ONNX Runtime），不需要 Python、不需要联网、不需要 API Key。

| 环节 | 做法 |
| --- | --- |
| 数据 | DiffusionDB（ModelScope 镜像）的图 + 原始提示词，过滤 NSFW，清洗画质标签 |
| 训练 | LoRA r16，只训 1.9% 参数；8GB 显存可跑，1600 步约 1 小时 |
| 导出 | 把 LoRA 增量注入官方 SmolVLM ONNX（按权重指纹精确匹配，260 个模块全部命中） |
| 量化 | 4-bit block 量化，2GB → 310MB，质量无损 |
| 分发 | 模型包作为 GitHub Release 资产，首次使用时下载到本机，不塞进安装包 |

典型输出（模型段 + 测量段）：

> a beautiful anime girl in a pink dress walking through a lush green forest by the sea, a high detail, octane render… ｜ square composition 1:1, sharp area in the center, moderate depth of field, even lighting, dominant colors brown #59566A, mid gray #6A8A84, cool color temperature, pronounced film grain, subtle vignette

首次使用要点一次「设置 → 下载模型」（约 310 MB），之后完全离线。
下载慢时可以设置环境变量 `PROMPTLENS_MODEL_URL` 指向镜像地址。

重新训练或换模型的完整步骤见 [`training/README.md`](training/README.md)。

## AI 增强怎么保证精确

普通做法是让模型"描述这张图并写提示词"，结果往往是一段泛泛的形容。PromptLens 把它拆成两步（"深度分析"，默认开启）：

1. **逐项清点画面**——只写看得见的东西：主体的数量、姿态、朝向、在九宫格中的位置；服装与配件的材质；颜色给出近似色名与 HEX；光源类型、光位、软硬；估计焦段（要给出判断依据）；画面里的文字逐字转写。看不到、只能猜的进"不确定项"，不进提示词。
2. **合成提示词**——把清点单、原图和**本地测量结果**一起交给模型，并强制几条铁律：
   - 清点单里每一条细节都必须落到提示词里，禁止用"等""各种"概括；
   - 禁止出现 `beautiful`、`masterpiece`、`8k`、`细节丰富` 这类不可验证的词；
   - 颜色、数量、位置、比例、材质、光线必须具体，测量给出的色值与曝光要如实写入；
   - 按权重排序：主体 → 细节 → 环境 → 构图 → 光线 → 色彩 → 材质 → 风格 → 镜头 → 氛围；
   - 自检：删掉这句话画面会不会明显偏离？不会就删。

（深度分析会把图片发给模型两次，图片 token 消耗约为两倍；关掉它可以退回一次调用。）

## 功能

- 拖拽、点击选择或 `Ctrl + V` 粘贴图片（JPG / PNG / WebP / GIF）
- 本地测量：秒出结果，不联网、不花钱；结果卡片含曝光分布条、清晰区域九宫格、色板与各项指标
- 内置模型：在软件内直接推理，不联网、不花钱；模型写语义，测量值写精度
- AI 增强：可选，测量值作为硬约束；支持深度分析、详尽度、负面提示词
- 目标模型：通用、Midjourney、Stable Diffusion、Flux、GPT Image / DALL·E
- 提示词语言（中文 / English）
- 输出：提示词（可编辑/复制/导出 MD·JSON）、负面提示词、参数建议、关键词、画面拆解、不确定项、复现建议
- Midjourney 模式自动拼好可直接粘贴的完整命令（含 `--ar` 与 `--no`）
- 历史记录（自动保存，含缩略图）
- 浅色 / 深色外观，可跟随系统

## 下载

在 [Releases](https://github.com/your-name/promptlens/releases) 页面下载：

| 文件 | 说明 |
| --- | --- |
| `PromptLens-x.y.z-x64.exe` | 安装包，可选择安装目录、创建快捷方式 |
| `PromptLens-x.y.z-portable.exe` | 便携版，双击即用，不写注册表 |

Windows 10 / 11（64 位）。首次运行 Windows 可能提示"未知发布者"——应用未做代码签名，点"更多信息 → 仍要运行"即可。

> 本地测量模式完全免费、无需任何账号。AI 增强模式需要调用一个视觉大模型接口，**模型调用费用由对应服务商收取**；想完全离线用 AI 增强，可以接入本机的 [Ollama](#支持的模型服务)。

## 快速开始

1. 打开 PromptLens，把图片拖进左侧区域。
2. **本地测量**（默认）：在"主体描述"里补一句画面内容，点 **本地测量并生成提示词**（或 `Ctrl + Enter`），一秒出结果。
3. **内置模型**：把"分析方式"切到「内置模型」，首次使用会提示下载模型包（约 310 MB），下载完即可离线使用。
4. **AI 增强**（可选）：在"分析方式"里切到 AI 增强，点右上角 **设置** 填 API Key（"测试连接"确认可用后保存），再点分析。模型名称可以点"获取列表"从接口拉取；追求最高精度时建议选该服务商最强的视觉模型。

## 支持的模型服务

只在 AI 增强模式下需要。

| 服务商 | 协议 | 说明 |
| --- | --- | --- |
| OpenAI | OpenAI 兼容 | 默认 `gpt-4.1`，可换更强的视觉模型 |
| Anthropic Claude | Anthropic | 默认 `claude-sonnet-5-5` |
| Google Gemini | Gemini | 默认 `gemini-3.8-flash` |
| 硅基流动 | OpenAI 兼容 | |
| 阿里云百炼（通义千问 VL） | OpenAI 兼容 | |
| 智谱 GLM | OpenAI 兼容 | |
| 火山方舟（豆包） | OpenAI 兼容 | 模型填推理接入点 ID（`ep-xxxx`） |
| Moonshot Kimi | OpenAI 兼容 | |
| Ollama（本地） | OpenAI 兼容 | 完全离线，图片不出本机 |
| LM Studio（本地） | OpenAI 兼容 | |
| 任意 OpenAI 兼容接口 | OpenAI 兼容 | 只要支持图片输入即可 |

模型名称会随各家更新而变化，界面的"获取列表"会直接从接口读取当前可用的模型。

## 输出格式

```jsonc
{
  "report": { },           // 本地测量结果（色板、曝光、清晰区域、景深、构图、光线、质感）
  "inventory": {           // 画面清点单（AI 增强模式）
    "summary": "…",
    "subject": { "main": "…", "details": ["…"], "materials": ["…"], "text_in_image": "…" },
    "environment": { }, "composition": { }, "lighting": { },
    "color": { "palette": [{ "name": "暖橙", "hex": "#E8935A", "role": "主色" }] },
    "camera": { }, "style": { }, "mood": "…", "uncertainties": ["…"]
  },
  "prompt": {              // 提示词
    "prompt": "…",
    "negative_prompt": "…",
    "tags": ["…"],
    "parameters": { "aspect_ratio": "3:4", "style_params": "--v 6.1 --s 250", "notes": "…" },
    "reproduction_tips": ["…"],
    "fidelity_notes": ["…"]
  }
}
```

不同目标模型的写法差异：

| 目标 | 提示词写法 | 负面提示词 | 参数 |
| --- | --- | --- | --- |
| 通用 | 自然语言短语，按权重排列 | 支持 | 宽高比 |
| Midjourney | 英文逗号短语 | 转成 `--no` | `--ar` `--v` `--s` `--style` |
| Stable Diffusion | 英文 tag 堆叠 + `(tag:1.2)` 权重 | 写满 | steps / CFG / 采样器 |
| Flux | 英文连贯长段落 | 不支持（自动留空） | — |
| GPT Image / DALL·E | 英文段落，含画面文字内容 | 支持 | — |

## 隐私

- 图片、提示词、历史记录全部保存在本机（`%APPDATA%\PromptLens`）。
- 本地测量模式全程不联网，图片不会离开你的电脑。
- AI 增强模式下，图片会直接发给你自己配置的模型服务商，PromptLens 不经过任何中转服务器。
- API Key 只保存在本机，并使用系统凭据加密（Windows DPAPI）。
- 用 Ollama / LM Studio 时全程离线。

## 本地开发

需要 Node.js 18+（推荐 20/22）。

```bash
npm install
npm run dev          # 启动 Vite + Electron，支持热更新
```

没有 API Key 也能跑通 AI 增强的全流程——项目内置了一个假接口：

```bash
npm run mock         # 启动 http://localhost:8787/v1
```

然后在设置里把接口地址改成 `http://localhost:8787/v1`、模型填 `mock-vision`、Key 任意填。

其他命令：

```bash
npm run typecheck    # 类型检查
npm run icon         # 重新生成图标（build/icon.ico、build/icon.png）
npm run dist         # 打包 Windows 安装包 + 便携版，产物在 release/
```

打包需要下载 Electron 与 NSIS 等二进制。中国大陆网络下可以指定镜像：

```bash
# macOS / Linux
ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
npm install && npm run dist
```

```powershell
# Windows PowerShell
$env:ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
$env:ELECTRON_BUILDER_BINARIES_MIRROR="https://npmmirror.com/mirrors/electron-builder-binaries/"
npm install; npm run dist
```

### 目录结构

```
training/          自训练模型的全部脚本（数据、训练、合并、本地服务）
electron/          主进程：窗口、IPC、模型调用、提示词工程
  prompts.ts       两段式提示词（清点单 + 合成规则）
  llm.ts           OpenAI 兼容 / Anthropic / Gemini 三种协议的流式调用
  analyze.ts       分析流程编排（本地测量 / AI 增强）
shared/            两侧共享
  vision.ts        本地测量引擎（不依赖任何模型）
  json.ts          容错 JSON 解析（支持流式增量）
  normalize.ts     结果规整
src/               渲染进程：React 界面
scripts/           图标生成、本地假接口
```

### 调提示词

提示词工程集中在 `electron/prompts.ts`，测量算法在 `shared/vision.ts`。改完重新 `npm run dev` 即可对比效果。

## 常见问题

**本地测量写出来的提示词像不像？**  
色彩、曝光、构图、景深、光线倾向这些是量出来的，通常很准；画面内容靠你补的那一句。补得越具体，复现度越高。

**AI 增强时提示词还是不够像？**  
换更强的视觉模型（精度主要取决于模型），把详尽度设为"详尽"并保持"深度分析"开启。生成时把原图作为风格参考图（Midjourney 的 `--sref`）可以显著贴近调色与质感。

**为什么提示词是英文？**  
Midjourney / Stable Diffusion / Flux 对英文响应最好，这三个目标下提示词固定英文；选"通用"目标时可以切换中文。

**测试连接失败？**  
检查接口地址是否包含版本段（OpenAI 兼容接口一般以 `/v1` 结尾）、Key 是否有效、模型名是否正确。错误信息会显示服务商返回的原文。

**内置模型提示"尚未下载"？**  
在「设置 → 内置模型」里点"下载模型"。国内网络慢时，可以把模型包放到任意静态文件服务上，再用环境变量 `PROMPTLENS_MODEL_URL` 指向它。

**内置模型输出为什么是英文？**  
模型是在英文提示词数据上训练的，只能输出英文；测量段也会跟着用英文，避免中英混杂。

**推理要多久？**  
CPU 上约 10 秒（500M 参数的小模型，4-bit 量化）。首次加载模型另需 1–2 秒。

**能批量处理吗？**  
当前版本一次一张。批量处理在计划中。

## 许可证

| 部分 | 许可 |
| --- | --- |
| 代码 | [MIT](LICENSE) |
| 内置模型（模型包） | [Apache-2.0](MODEL_LICENSE) |
| 训练数据（DiffusionDB） | CC0 1.0（公有领域） |

完整署名与第三方组件清单见 [NOTICE](NOTICE)。

模型是 SmolVLM-500M-Instruct（Apache-2.0）的衍生作品，按 Apache-2.0 分发；
代码按 MIT 分发，两者可以各自使用。

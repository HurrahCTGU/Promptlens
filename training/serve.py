"""本地模型服务：把微调好的模型包装成 OpenAI 兼容接口，供 PromptLens 调用。

    python serve.py --model models/promptlens-merged --port 8000

在 PromptLens 的「设置」里把接口地址填成 http://127.0.0.1:8000/v1，
模型填 promptlens-local，API Key 留空，即可完全离线使用自己训练的模型。

只实现 PromptLens 用到的部分：/v1/models 与 /v1/chat/completions（支持图片输入）。
"""
import argparse
import base64
import io
import json
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import torch
from PIL import Image
from transformers import AutoProcessor

try:
    from transformers import AutoModelForImageTextToText as VisionModel
except ImportError:
    from transformers import AutoModelForVision2Seq as VisionModel

INSTRUCTION = (
    "Write a detailed text-to-image prompt that would reproduce this image. "
    "Describe the subject, its appearance and materials, the scene, the composition, "
    "the lighting and the style. Output only the prompt."
)

STATE = {"model": None, "processor": None, "device": "cpu", "model_id": "promptlens-local"}


def load_model(path: str, device: str) -> None:
    processor = AutoProcessor.from_pretrained(path)
    processor.image_processor.do_image_splitting = False
    processor.image_processor.size = {"height": 512, "width": 512}
    dtype = torch.bfloat16 if device == "cuda" else torch.float32
    model = VisionModel.from_pretrained(path, torch_dtype=dtype).to(device).eval()
    STATE.update(model=model, processor=processor, device=device)


def extract_image_and_text(messages: list) -> tuple[str | None, str]:
    image_url = None
    texts = []
    for message in messages:
        content = message.get("content")
        if isinstance(content, str):
            texts.append(content)
            continue
        for part in content or []:
            if part.get("type") == "text":
                texts.append(part.get("text", ""))
            elif part.get("type") == "image_url":
                image_url = part.get("image_url", {}).get("url")
    return image_url, "\n".join(texts)


def decode_image(data_url: str) -> Image.Image:
    payload = data_url.split(",", 1)[1] if "," in data_url else data_url
    return Image.open(io.BytesIO(base64.b64decode(payload))).convert("RGB")


def generate(image: Image.Image, max_new_tokens: int) -> str:
    processor = STATE["processor"]
    model = STATE["model"]
    messages = [
        {"role": "user", "content": [{"type": "image"}, {"type": "text", "text": INSTRUCTION}]}
    ]
    text = processor.apply_chat_template(messages, add_generation_prompt=True)
    inputs = processor(text=text, images=[image], return_tensors="pt").to(STATE["device"])
    if STATE["device"] == "cuda":
        inputs["pixel_values"] = inputs["pixel_values"].to(torch.bfloat16)
    with torch.no_grad():
        generated = model.generate(
            **inputs,
            max_new_tokens=max_new_tokens,
            do_sample=False,
            # 小模型贪心解码容易陷入重复循环，加上这两项可以明显改善
            no_repeat_ngram_size=4,
            repetition_penalty=1.1,
        )
    output = processor.batch_decode(generated, skip_special_tokens=True)[0]
    return output.split("Assistant:")[-1].strip()


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # 静音访问日志
        return

    def _json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):  # noqa: N802
        if self.path.rstrip("/").endswith("/models"):
            self._json(200, {"data": [{"id": STATE["model_id"]}]})
        else:
            self._json(404, {"error": {"message": f"未知接口 {self.path}"}})

    def do_POST(self):  # noqa: N802
        if not self.path.rstrip("/").endswith("/chat/completions"):
            self._json(404, {"error": {"message": f"未知接口 {self.path}"}})
            return

        length = int(self.headers.get("Content-Length", 0))
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            self._json(400, {"error": {"message": "请求体不是合法 JSON"}})
            return

        image_url, _ = extract_image_and_text(body.get("messages", []))
        if not image_url:
            self._json(400, {"error": {"message": "请求里没有图片"}})
            return

        started = time.time()
        try:
            image = decode_image(image_url)
            max_new_tokens = int(body.get("max_tokens") or 160)
            answer = generate(image, max_new_tokens)
        except Exception as error:  # noqa: BLE001
            self._json(500, {"error": {"message": str(error)}})
            return

        print(f"生成 {len(answer)} 字符，用时 {time.time() - started:.1f}s", flush=True)

        if body.get("stream"):
            # 一次性写出完整的 SSE 载荷并声明长度，客户端才不会一直等连接结束
            chunk = {"choices": [{"delta": {"content": answer}}]}
            payload = (
                f"data: {json.dumps(chunk)}\n\n" + "data: [DONE]\n\n"
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            self.wfile.flush()
        else:
            self._json(
                200, {"choices": [{"message": {"role": "assistant", "content": answer}}]}
            )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default="models/promptlens-merged")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--device", default="cuda" if torch.cuda.is_available() else "cpu")
    args = parser.parse_args()

    print(f"加载模型 {args.model}（{args.device}）…", flush=True)
    load_model(args.model, args.device)
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"本地模型服务已启动：http://127.0.0.1:{args.port}/v1", flush=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        server.shutdown()


if __name__ == "__main__":
    main()

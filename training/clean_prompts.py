"""清洗训练目标：去掉纯画质/平台标签，保留主体、材质、风格、光线等可复现信息。

用法：python clean_prompts.py data/measured.jsonl data/measured-clean.jsonl
"""
import json
import re
import sys

src = sys.argv[1] if len(sys.argv) > 1 else "data/measured.jsonl"
dst = sys.argv[2] if len(sys.argv) > 2 else "data/measured-clean.jsonl"

# 纯画质、分辨率、平台标签：这些词不可验证，也和"复现画面"无关
DROP = re.compile(
    r"^(?:"
    r"\d+\s?k|ultra\s?hd|uhd|hd|4k|8k|16k|"
    r"high(?:est)?\s+quality|best\s+quality|top\s+quality|quality|"
    r"masterpiece|highly\s+detailed|ultra\s+detailed|extremely\s+detailed|detailed|"
    r"sharp\s+focus|perfect\s+focus|"
    r"trending\s+on\s+\w+|artstation|deviantart|behance|instagram|"
    r"award[- ]winning|professional|"
    r"beautiful|gorgeous|stunning|amazing|awesome|"
    r"render(?:ed)?|digital\s+art|"
    r"-\w+-|"
    r"\s*"
    r")$",
    re.IGNORECASE,
)

kept = 0
dropped = 0
with open(src, encoding="utf-8") as fin, open(dst, "w", encoding="utf-8") as fout:
    for line in fin:
        row = json.loads(line)
        prompt = row["prompt"]
        segments = [s.strip() for s in prompt.split(",")]
        cleaned = [s for s in segments if s and not DROP.match(s)]
        text = ", ".join(cleaned).strip()
        if len(text) < 20:
            dropped += 1
            continue
        row["prompt_raw"] = prompt
        row["prompt"] = text
        fout.write(json.dumps(row, ensure_ascii=False) + "\n")
        kept += 1

print(f"保留 {kept} 条，丢弃 {dropped} 条")

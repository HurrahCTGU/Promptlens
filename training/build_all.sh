#!/usr/bin/env bash
# 把所有图片包配对、测量、清洗成一份训练数据。
set -e
cd "$(dirname "$0")"

PY=./.venv/Scripts/python.exe

echo "=== 1. 配对 ==="
: > data/pairs-all.jsonl
for z in data/part-000001.zip data/parts/part-*.zip; do
  [ -f "$z" ] || continue
  name=$(basename "$z" .zip)
  out="data/pairs-$name.jsonl"
  if [ ! -f "$out" ]; then
    $PY build_pairs.py "$z" "$out" | tail -1
  fi
  cat "$out" >> data/pairs-all.jsonl
done
wc -l data/pairs-all.jsonl

echo "=== 2. 本地测量 ==="
node measure.mjs data/pairs-all.jsonl data/measured-all.jsonl | tail -2

echo "=== 3. 清洗提示词 ==="
$PY clean_prompts.py data/measured-all.jsonl data/measured-clean.jsonl
wc -l data/measured-clean.jsonl

"""查看 DiffusionDB 元数据结构。"""
import sys

import pyarrow.parquet as pq

path = sys.argv[1] if len(sys.argv) > 1 else "data/metadata.parquet"
table = pq.read_table(path, columns=None)
print("行数:", table.num_rows)
print("列:", table.column_names)
batch = table.slice(0, 3).to_pylist()
for row in batch:
    for key, value in row.items():
        text = str(value)
        print(f"  {key}: {text[:120]}")
    print("  ---")

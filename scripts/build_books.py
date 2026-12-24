#!/usr/bin/env python3
"""从《编研部藏书名册（核验补全版）.xlsx》生成前端异步加载的 public/books.json。

用法：
    python3 scripts/build_books.py [xlsx 路径]

默认读取仓库内 data/藏书名册（核验补全版）.xlsx，需要安装 openpyxl：
    pip3 install openpyxl
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_XLSX = ROOT / "data" / "藏书名册（核验补全版）.xlsx"
OUT_JSON = ROOT / "public" / "books.json"
COVERS_INDEX = ROOT / "public" / "covers" / "index.json"
COVERS_OVERRIDES = ROOT / "public" / "covers" / "overrides.json"
KONGFAZ_INDEX = ROOT / "public" / "covers" / "kongfz.json"
SHEET_NAME = "藏书名册（核验补全）"

def clean(value) -> str:
    if value is None:
        return ""
    return str(value).replace("\r\n", "\n").strip()


def link_target(cell) -> str:
    if cell.hyperlink and cell.hyperlink.target:
        return str(cell.hyperlink.target).strip()
    value = clean(cell.value)
    return value if value.startswith("http") else ""


def build_rows(xlsx: Path) -> list[dict]:
    wb = openpyxl.load_workbook(xlsx, data_only=True, read_only=False)
    if SHEET_NAME not in wb.sheetnames:
        raise SystemExit(f"未找到工作表「{SHEET_NAME}」，当前工作表：{wb.sheetnames}")
    ws = wb[SHEET_NAME]

    # 按第 2 行表头名称定位各列，表头调整顺序或增列时无需改索引
    header = [clean(c.value) for c in next(ws.iter_rows(min_row=2, max_row=2))]

    def find_col(prefix: str) -> int:
        for i, name in enumerate(header):
            if name.startswith(prefix):
                return i
        raise SystemExit(f"表头缺少列：{prefix}（当前表头：{header}）")

    c_seq = find_col("序号")
    c_code = find_col("编号")
    c_title = find_col("文献名")
    c_author = find_col("责任者")
    c_year = find_col("年份")
    c_press = find_col("出版社")
    c_douban = find_col("豆瓣信息")
    c_status = find_col("在库状态")
    c_borrower = find_col("借用人")
    c_isbn = find_col("ISBN")
    c_verify = find_col("核验状态")
    c_source = find_col("核验来源")
    c_note = find_col("核验说明")
    c_candidate = find_col("候选记录")
    c_holding = find_col("馆藏记录")
    c_douban_row = find_col("豆瓣条目")
    c_orig_title = find_col("原题名")
    c_nlc = find_col("国图记录")

    books: list[dict] = []
    for row in ws.iter_rows(min_row=3, max_row=ws.max_row):
        cells = list(row)
        code = clean(cells[c_code].value)
        title = clean(cells[c_title].value)
        if not code and not title:
            continue  # 跳过空行与表尾说明行

        year = cells[c_year].value
        seq = cells[c_seq].value
        status = clean(cells[c_status].value)
        douban = link_target(cells[c_douban]) or link_target(cells[c_douban_row])

        books.append(
            {
                "id": len(books) + 1,
                "序号": int(seq) if isinstance(seq, (int, float)) else None,
                "编号": code,
                "文献名": title,
                "责任者": clean(cells[c_author].value),
                "年份": int(year) if isinstance(year, (int, float)) else None,
                "出版社": clean(cells[c_press].value),
                "豆瓣链接": douban,
                "在库状态": "借出" if status == "借出" else "在库",
                "借用人": clean(cells[c_borrower].value),
                "ISBN/ISSN编号": clean(cells[c_isbn].value),
                "核验状态": clean(cells[c_verify].value) or "未核验",
                "核验来源": clean(cells[c_source].value),
                "核验说明": clean(cells[c_note].value),
                "候选记录": clean(cells[c_candidate].value),
                "馆藏记录": link_target(cells[c_holding]),
                "原题名": clean(cells[c_orig_title].value),
                "国图记录": link_target(cells[c_nlc]),
            }
        )
    return books


def main() -> None:
    xlsx = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_XLSX
    if not xlsx.exists():
        raise SystemExit(f"找不到数据文件：{xlsx}")
    books = build_rows(xlsx)

    # 合并已抓取的豆瓣封面（由 scripts/fetch_covers.py 生成）
    covers = {}
    if COVERS_INDEX.exists():
        covers = json.loads(COVERS_INDEX.read_text(encoding="utf-8"))
    # 人工指定封面（按索书号覆盖，用于豆瓣无条目或上图封面错配的书）
    overrides = {}
    if COVERS_OVERRIDES.exists():
        overrides = json.loads(COVERS_OVERRIDES.read_text(encoding="utf-8"))
    # 孔夫子书影（由 scripts/fetch_kongfz.py 生成），按「编号|文献名」索引
    kongfz = {}
    if KONGFAZ_INDEX.exists():
        kongfz = json.loads(KONGFAZ_INDEX.read_text(encoding="utf-8"))
    for b in books:
        m = re.search(r"/subject/(\d+)", b["豆瓣链接"])
        sid = m.group(1) if m else ""
        kfz_key = f"{b['编号']}|{b['文献名']}"
        if b["编号"] in overrides:
            b["封面"] = f"covers/{overrides[b['编号']]}"
        elif sid and sid in covers:
            b["封面"] = f"covers/{covers[sid]}"
        elif kfz_key in kongfz:
            b["封面"] = f"covers/{kongfz[kfz_key]}"
        else:
            b["封面"] = ""

    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(
        json.dumps(books, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )

    status_count: dict[str, int] = {}
    for b in books:
        status_count[b["核验状态"]] = status_count.get(b["核验状态"], 0) + 1
    print(f"已生成 {OUT_JSON.relative_to(ROOT)}：共 {len(books)} 条书目")
    print("核验状态分布：" + "，".join(f"{k} {v}" for k, v in status_count.items()))


if __name__ == "__main__":
    main()

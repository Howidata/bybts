#!/usr/bin/env python3
"""从《编研部藏书名册（核验补全版）.xlsx》生成前端使用的 src/data/books.ts。

用法：
    python3 scripts/build_books.py [xlsx 路径]

默认读取仓库内 data/藏书名册（核验补全版）.xlsx，需要安装 openpyxl：
    pip3 install openpyxl
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_XLSX = ROOT / "data" / "藏书名册（核验补全版）.xlsx"
OUT_TS = ROOT / "src" / "data" / "books.ts"
SHEET_NAME = "藏书名册（核验补全）"

HEADER = """// 本文件由 scripts/build_books.py 自动生成，请勿手工编辑。
// 数据来源：《编研部藏书名册（核验补全版）.xlsx》→「藏书名册（核验补全）」表
// 重新生成：python3 scripts/build_books.py

export interface Book {
  /** 内部唯一键（用于列表 key，原表“编号”存在重复） */
  id: number;
  /** 原表序号，空值时为 null */
  序号: number | null;
  编号: string;
  文献名: string;
  责任者: string;
  年份: number | null;
  出版社: string;
  /** 豆瓣条目链接（原表“豆瓣信息”列实为 URL；G 列缺失时回退到 P 列链接） */
  豆瓣链接: string;
  在库状态: '在库' | '借出';
  借用人: string;
  'ISBN/ISSN编号': string;
  /** 出版信息核验状态：已核验 / 有出入 / 多版本待定 / 候选待确认 / 存疑未采信 / 未找到 */
  核验状态: string;
  核验来源: string;
  核验说明: string;
  /** 未采信的候选馆藏记录（多条以换行分隔） */
  候选记录: string;
  /** 上海图书馆馆藏记录链接（O 列超链接） */
  馆藏记录: string;
}

"""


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

    books: list[dict] = []
    for row in ws.iter_rows(min_row=3, max_row=ws.max_row):
        cells = list(row)
        # 列：A序号 B编号 C文献名 D责任者 E年份 F出版社 G豆瓣信息 H在库状态 I借用人
        #     J ISBN/ISSN K核验状态 L核验来源 M核验说明 N候选记录 O馆藏记录 P豆瓣条目
        code = clean(cells[1].value)
        title = clean(cells[2].value)
        if not code and not title:
            continue  # 跳过空行与表尾说明行

        year = cells[4].value
        seq = cells[0].value
        status = clean(cells[7].value)
        douban = link_target(cells[6]) or link_target(cells[15])

        books.append(
            {
                "id": len(books) + 1,
                "序号": int(seq) if isinstance(seq, (int, float)) else None,
                "编号": code,
                "文献名": title,
                "责任者": clean(cells[3].value),
                "年份": int(year) if isinstance(year, (int, float)) else None,
                "出版社": clean(cells[5].value),
                "豆瓣链接": douban,
                "在库状态": "借出" if status == "借出" else "在库",
                "借用人": clean(cells[8].value),
                "ISBN/ISSN编号": clean(cells[9].value),
                "核验状态": clean(cells[10].value) or "未核验",
                "核验来源": clean(cells[11].value),
                "核验说明": clean(cells[12].value),
                "候选记录": clean(cells[13].value),
                "馆藏记录": link_target(cells[14]),
            }
        )
    return books


def main() -> None:
    xlsx = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_XLSX
    if not xlsx.exists():
        raise SystemExit(f"找不到数据文件：{xlsx}")
    books = build_rows(xlsx)

    lines = [HEADER, "export const bookDatabase: Book[] = [\n"]
    for b in books:
        lines.append("  " + json.dumps(b, ensure_ascii=False) + ",\n")
    lines.append("];\n")

    OUT_TS.parent.mkdir(parents=True, exist_ok=True)
    OUT_TS.write_text("".join(lines), encoding="utf-8")

    status_count: dict[str, int] = {}
    for b in books:
        status_count[b["核验状态"]] = status_count.get(b["核验状态"], 0) + 1
    print(f"已生成 {OUT_TS.relative_to(ROOT)}：共 {len(books)} 条书目")
    print("核验状态分布：" + "，".join(f"{k} {v}" for k, v in status_count.items()))


if __name__ == "__main__":
    main()

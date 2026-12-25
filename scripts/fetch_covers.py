#!/usr/bin/env python3
"""为有豆瓣链接的书目抓取真实书影，压缩成缩略图存入 public/covers/。

背景：
- 豆瓣没有官方开放 API，但移动端 rexxar 接口能返回封面地址；
- 豆瓣图片有防盗链（直接 <img src> 会 403/418），因此必须在构建阶段下载落地；
- 抓取结果写入 public/covers/<subjectId>.webp，并更新 public/covers/index.json，
  同时把 `封面` 字段回填到 public/books.json（由 build_books.py 重新生成时也会自动合并）。

用法：
    python3 scripts/fetch_covers.py [--limit N] [--workers 4] [--force]

依赖：pip3 install pillow requests
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import re
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

import requests
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BOOKS_JSON = ROOT / "public" / "books.json"
COVERS_DIR = ROOT / "public" / "covers"
INDEX_JSON = COVERS_DIR / "index.json"

API = "https://m.douban.com/rexxar/api/v2/book/{sid}"
UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1"
)
MAX_SIZE = (240, 360)  # 缩略图最大宽高，列表/弹窗展示足够
WEBP_QUALITY = 75

# 已知占位图的 md5（压缩后的 webp 字节）：当当网「暂无图片」占位图（豆瓣条目引用了它）
KNOWN_PLACEHOLDER_MD5 = {
    "f5c8ff1f1d4ef540c1d1f8c175ed9a0f",
}


def subject_id(link: str) -> str:
    m = re.search(r"/subject/(\d+)", link or "")
    return m.group(1) if m else ""


def is_placeholder_url(url: str) -> bool:
    low = url.lower()
    return "/f/" in low or "book_large" in low or "book_default" in low or "book-small" in low


def fetch_cover(sid: str, session: requests.Session, retries: int = 2) -> tuple[str, bytes | None, str]:
    """返回 (状态, 图片字节, 说明)。状态：ok / placeholder / error"""
    last_err = ""
    for attempt in range(retries + 1):
        try:
            r = session.get(
                API.format(sid=sid),
                headers={"User-Agent": UA, "Referer": f"https://m.douban.com/book/subject/{sid}/"},
                timeout=12,
            )
            if r.status_code != 200:
                last_err = f"api HTTP {r.status_code}"
                time.sleep(1.2 * (attempt + 1))
                continue
            data = r.json()
            url = (data.get("pic") or {}).get("large") or data.get("cover_url") or ""
            if not url:
                return "placeholder", None, "no cover url"
            if is_placeholder_url(url):
                return "placeholder", None, "default placeholder"

            img_res = session.get(
                url,
                headers={"User-Agent": UA, "Referer": "https://book.douban.com/"},
                timeout=15,
            )
            if img_res.status_code != 200:
                last_err = f"img HTTP {img_res.status_code}"
                time.sleep(1.0 * (attempt + 1))
                continue
            raw = img_res.content
            if len(raw) < 2000:
                return "placeholder", None, "image too small"
            im = Image.open(io.BytesIO(raw)).convert("RGB")
            # 豆瓣上不少条目引用的是“淘书网暂无图片”之类的 200x200 方形占位图
            if im.width <= 210 and im.height <= 210:
                return "placeholder", None, f"placeholder {im.width}x{im.height}"
            # 当当网「暂无图片」占位图：正方形、近纯白、对比度极低
            gray = im.convert("L").resize((40, 40))
            px = list(gray.get_flattened_data()) if hasattr(gray, "get_flattened_data") else list(gray.getdata())
            mean = sum(px) / len(px)
            std = (sum((v - mean) ** 2 for v in px) / len(px)) ** 0.5
            if im.width == im.height and mean > 235 and std < 20:
                return "placeholder", None, f"flat square placeholder {im.width}x{im.height}"
            im.thumbnail(MAX_SIZE, Image.LANCZOS)
            buf = io.BytesIO()
            im.save(buf, "WEBP", quality=WEBP_QUALITY, method=6)
            out = buf.getvalue()
            if hashlib.md5(out).hexdigest() in KNOWN_PLACEHOLDER_MD5:
                return "placeholder", None, "known placeholder (当当暂无图片)"
            return "ok", out, f"{im.width}x{im.height}"
        except Exception as e:  # noqa: BLE001
            last_err = f"{type(e).__name__}: {str(e)[:60]}"
            time.sleep(1.0 * (attempt + 1))
    return "error", None, last_err


def merge_into_books(index: dict[str, str]) -> None:
    """把封面路径回填到 books.json 的 `封面` 字段"""
    books = json.loads(BOOKS_JSON.read_text(encoding="utf-8"))
    for b in books:
        sid = subject_id(b.get("豆瓣链接", ""))
        b["封面"] = f"covers/{index[sid]}" if sid in index else ""
    BOOKS_JSON.write_text(
        json.dumps(books, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=0, help="只处理前 N 条（调试用）")
    ap.add_argument("--workers", type=int, default=4, help="并发数")
    ap.add_argument("--force", action="store_true", help="忽略已存在的封面，重新抓取")
    args = ap.parse_args()

    if not BOOKS_JSON.exists():
        raise SystemExit(f"找不到 {BOOKS_JSON}，请先运行 npm run build:data")

    COVERS_DIR.mkdir(parents=True, exist_ok=True)
    index: dict[str, str] = {}
    if INDEX_JSON.exists():
        index = json.loads(INDEX_JSON.read_text(encoding="utf-8"))

    books = json.loads(BOOKS_JSON.read_text(encoding="utf-8"))
    targets: dict[str, str] = {}
    for b in books:
        sid = subject_id(b.get("豆瓣链接", ""))
        if sid and sid not in targets:
            targets[sid] = b.get("文献名", "")
    items = list(targets.items())
    if args.limit:
        items = items[: args.limit]

    lock = threading.Lock()
    stats = {"ok": 0, "cached": 0, "placeholder": 0, "error": 0}
    errors: list[tuple[str, str, str]] = []
    total_bytes = 0
    t0 = time.time()

    def work(item: tuple[str, str]):
        sid, title = item
        out = COVERS_DIR / f"{sid}.webp"
        if out.exists() and not args.force:
            return sid, "cached", out.stat().st_size, "已存在"
        with requests.Session() as s:
            status, data, note = fetch_cover(sid, s)
        if status == "ok" and data:
            out.write_bytes(data)
            time.sleep(0.25)
            return sid, "ok", len(data), note
        time.sleep(0.25)
        return sid, status, 0, note

    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as ex:
        futs = [ex.submit(work, it) for it in items]
        for i, fut in enumerate(as_completed(futs), 1):
            sid, status, size, note = fut.result()
            with lock:
                stats[status] = stats.get(status, 0) + 1
                if status in ("ok", "cached"):
                    index[sid] = f"{sid}.webp"
                    total_bytes += size
                elif status == "error":
                    errors.append((sid, targets.get(sid, ""), note))
            if i % 50 == 0 or i == len(items):
                print(f"[{i}/{len(items)}] ok={stats['ok']} cached={stats['cached']} "
                      f"placeholder={stats['placeholder']} error={stats['error']} "
                      f"({time.time() - t0:.0f}s)", flush=True)

    INDEX_JSON.write_text(json.dumps(index, ensure_ascii=False, indent=0), encoding="utf-8")
    merge_into_books(index)

    print("---- 结果 ----")
    print(f"目标 {len(items)} 条，新增封面 {stats['ok']} 张，已有 {stats['cached']} 张，"
          f"占位图/无封面 {stats['placeholder']} 条，失败 {stats['error']} 条")
    print(f"本次下载总大小 {total_bytes / 1024 / 1024:.1f} MB，索引共 {len(index)} 条")
    if errors:
        print("失败明细（可重跑脚本补抓）：")
        for sid, title, note in errors[:15]:
            print(f"  {sid} {title[:20]} -> {note}")


if __name__ == "__main__":
    main()

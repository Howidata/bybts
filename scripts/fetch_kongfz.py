#!/usr/bin/env python3
"""为尚无封面的书目从孔夫子旧书网（kongfz.com）抓取书影，压缩后存入 public/covers/。

背景：
- 豆瓣没有条目 / 豆瓣封面抓取失败的书，很多在孔夫子旧书网有在售书影（年鉴、方志尤其齐全）；
- 孔夫子搜索页是前端渲染，数据来自其站内商品列表接口：
  https://search.kongfz.com/pc-gw/search-web/client/pc/product/keyword/list
- 孔夫子有反爬机制：串行限速、随机延迟，被拦截时退避重试后中断并保留已抓进度；
- 单次请求若超过 --timeout 秒（默认 300 秒）仍无响应，脚本自动中断并保存进度。

匹配规则（宁缺毋滥，避免张冠李戴）：
1. ISBN 相同（10/13 位归一化后）直接采信；
2. 否则要求规范化的题名完全相同 / 互相包含（长度差受限）/ 高度相似，
   且出版年（±1 年）、出版社、责任者至少有一项吻合。

输出：
- public/covers/kfz_<书目id>.webp   240×320 缩略图
- public/covers/kongfz.json         {"<编号>|<文献名>": "kfz_<书目id>.webp"}
  由 scripts/build_books.py 合并：豆瓣封面 > 孔夫子封面 > 上图外链 > 占位卡。

用法：
    python3 scripts/fetch_kongfz.py [--limit N] [--offset N] [--force] [--dry-run]
                                    [--timeout 300] [--min-delay 1.2] [--max-delay 2.4]

依赖：pip3 install pillow requests
"""

from __future__ import annotations

import argparse
import difflib
import hashlib
import io
import json
import os
import random
import re
import sys
import time
import unicodedata
from pathlib import Path

import requests
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BOOKS_JSON = ROOT / "public" / "books.json"
COVERS_DIR = ROOT / "public" / "covers"
KONGFAZ_INDEX = COVERS_DIR / "kongfz.json"
STATE_JSON = ROOT / "scripts" / ".kongfz_state.json"  # 记录无匹配的书，避免重跑时重复请求

SEARCH_API = "https://search.kongfz.com/pc-gw/search-web/client/pc/product/keyword/list"
UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
HEADERS = {
    "User-Agent": UA,
    "Accept": "application/json, text/plain, */*",
    "Accept-Language": "zh-CN,zh;q=0.9",
    "Referer": "https://search.kongfz.com/ie/product/",
    "Origin": "https://search.kongfz.com",
}
IMG_HEADERS = {
    "User-Agent": UA,
    "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    "Referer": "https://book.kongfz.com/",
}
TARGET_SIZE = (240, 320)  # 3:4 缩略图
WEBP_QUALITY = 80
DEFAULT_TIMEOUT = 300  # 单次请求无响应超过该秒数即中断（用户要求 300 秒）


def log(msg: str) -> None:
    print(msg, flush=True)


# ---------------- 文本归一化与匹配 ----------------


def norm_title(s: str) -> str:
    s = unicodedata.normalize("NFKC", s or "").lower()
    # 去掉“全2册▲”之类前缀、括注、所有空白标点
    s = re.sub(r"^全\s*\d+\s*[册本卷]\s*[▲△]?", "", s)
    # 卷册括号保留卷册字：（上）→上
    s = re.sub(r"[（(\[]\s*([上中下册卷])\s*[）)\]]", r"\1", s)
    s = re.sub(r"[（(\[【].*?[）)\]】]", "", s)
    # 去掉孔网卖家在标题里常加的版次/品相说明（98年一版一印、精装、正版现货等）
    s = re.sub(r"\d{2,4}\s*年\s*[一二三四五六七八九十\d]+\s*版(\s*[一二三四五六七八九十\d]*\s*印?)?", "", s)
    s = re.sub(r"第\s*[一二三四五六七八九十\d]+\s*(版|次印刷|印)", "", s)
    s = re.sub(r"[一二三四五六七八九十\d]+\s*版\s*[一二三四五六七八九十\d]+\s*印", "", s)
    for w in ("一版一印", "全新正版", "全新", "正版", "现货", "包邮", "可开发票", "精装本", "平装本", "精装", "平装", "线装"):
        s = s.replace(w, "")
    s = re.sub(r"[^\u4e00-\u9fff0-9a-z]", "", s)
    return s


def norm_press(s: str) -> str:
    s = unicodedata.normalize("NFKC", s or "")
    s = re.sub(r"[（(].*?[）)]", "", s)
    s = re.sub(r"出版社|出版公司|出版|书局|书店|有限公司|有限责任公司|集团|社$", "", s)
    return re.sub(r"[^\u4e00-\u9fff]", "", s)


def norm_author(s: str) -> str:
    s = unicodedata.normalize("NFKC", s or "")
    s = re.sub(r"[（(].*?[）)]", "", s)
    s = re.sub(r"主编|编著|编撰|整理|编译|编|著|译|撰", "", s)
    return re.sub(r"[^\u4e00-\u9fff]", "", s)


def extract_year(s) -> int | None:
    m = re.search(r"(19|20)\d{2}", str(s or ""))
    return int(m.group(0)) if m else None


def isbn13(s: str) -> str:
    d = re.sub(r"[^0-9Xx]", "", str(s or "")).upper()
    if len(d) == 13:
        return d
    if len(d) == 10:
        core = "978" + d[:9]
        total = sum(int(c) * (1 if i % 2 == 0 else 3) for i, c in enumerate(core))
        return core + str((10 - total % 10) % 10)
    return ""


VERSION_MARKERS = (
    "今译", "白话", "译注", "注释", "校注", "影印", "缩印", "修订", "增订", "新版",
    "插图", "图解", "导读", "英译", "日译", "全译", "选编", "节选", "简编",
    "青少年", "连环画", "漫画", "注释本", "校点", "点校",
)


def _version_marks(s: str) -> set[str]:
    return {m for m in VERSION_MARKERS if m in (s or "")}


def score_item(book: dict, item: dict) -> int:
    """给候选商品打分；0 表示不匹配（宁缺毋滥，宁可没封面也不要错封面）。"""
    bi, ii = isbn13(book.get("ISBN/ISSN编号", "")), isbn13(item.get("isbn", ""))
    if bi and ii and bi == ii:
        return 100

    raw_t, raw_i = book.get("文献名", ""), item.get("title", "")
    # 版本类型须一致（如「今译本」「白话本」「修订本」与原书不是同一版本）
    if _version_marks(raw_t) != _version_marks(raw_i):
        return 0

    nb, nt = norm_title(raw_t), norm_title(raw_i)
    if not nb or not nt:
        return 0

    exact = nb == nt
    base = 0
    if exact:
        base = 80
    elif len(nb) < 4:
        # 题名过短（如「上海」）不做模糊包含匹配，避免误配
        return 0
    elif nb in nt or nt in nb:
        short, long_ = (nb, nt) if len(nb) <= len(nt) else (nt, nb)
        extra = long_.replace(short, "", 1)
        # 多出/缺少的部分不能是年份卷册等实质信息：
        #   如「上海年鉴2000」不能匹配「上海年鉴」、「上」不能匹配「上中」合集；
        #   仅允许「上海市卢湾区志」↔「卢湾区志」这类地名简称/版本修饰差异（≤4 字、不含数字）。
        if len(extra) > 4 or re.search(r"\d", extra) or re.fullmatch(r"[上中下]([上中下])?[册卷]?", extra):
            return 0
        base = 64
    elif difflib.SequenceMatcher(None, nb, nt).ratio() >= 0.92:
        base = 58
    if not base:
        return 0

    # 辅助信息：出版年 ±1、出版社、责任者；有任一即可作佐证
    by, iy = book.get("年份"), extract_year(item.get("pubDateText"))
    aux_year = bool(by and iy and abs(int(by) - iy) <= 1)
    bp, ip = norm_press(book.get("出版社", "")), norm_press(item.get("press", ""))
    aux_press = bool(len(bp) >= 2 and len(ip) >= 2 and (bp in ip or ip in bp))
    ba, ia = norm_author(book.get("责任者", "")), norm_author(item.get("author", ""))
    aux_author = bool(len(ba) >= 2 and len(ia) >= 2 and (ba[:3] in ia or ia[:3] in ba))

    has_book_meta = bool(by or len(bp) >= 2 or len(ba) >= 2)
    if has_book_meta:
        # 非完全同名时，必须有年份或出版社佐证；完全同名时允许责任者佐证
        if not (aux_year or aux_press or (exact and aux_author)):
            return 0
    bonus = 10 if (aux_year or aux_press) else 4
    return base + bonus


# ---------------- 网络请求 ----------------


class Interrupted(Exception):
    """长时间无响应或持续被反爬拦截，需要中止整个抓取（进度已保存）。"""


def _sleep_cooldown(seconds: float, why: str) -> None:
    log(f"    {why}，冷却 {int(seconds)} 秒后再试…")
    time.sleep(seconds)


def request_json(session: requests.Session, keyword: str, timeout: int, cooldown: int = 120) -> list[dict]:
    params = {"dataType": 0, "keyword": keyword, "page": 1, "sortType": 0}
    attempts = 3
    for attempt in range(1, attempts + 1):
        try:
            r = session.get(SEARCH_API, params=params, headers=HEADERS, timeout=(15, timeout))
        except requests.Timeout as e:
            # 按用户要求：无响应超过 timeout 秒（默认 300 秒）自动中断
            raise Interrupted(f"请求孔夫子搜索接口超过 {timeout} 秒未响应，自动中断：{e}") from e
        except requests.RequestException as e:
            if attempt < attempts:
                _sleep_cooldown(15, f"网络错误（{e.__class__.__name__}）")
                continue
            raise Interrupted(f"请求孔夫子搜索接口失败，自动中断：{e}") from e

        if r.status_code in (403, 429, 503):
            if attempt < attempts:
                _sleep_cooldown(cooldown, f"孔夫子返回 HTTP {r.status_code}（触发反爬）")
                continue
            raise Interrupted(f"孔夫子返回 HTTP {r.status_code}（可能触发反爬），自动中断")
        if r.status_code != 200:
            raise Interrupted(f"孔夫子搜索接口返回 HTTP {r.status_code}，自动中断")

        try:
            data = r.json()
        except ValueError as e:
            if attempt < attempts:
                _sleep_cooldown(cooldown, "返回非 JSON（可能被验证页拦截）")
                continue
            raise Interrupted("孔夫子返回了非 JSON 内容（可能被验证页拦截），自动中断") from e

        if data.get("status") == 1:
            return (data.get("data") or {}).get("itemResponse", {}).get("list", []) or []

        msg = data.get("message") or data.get("errType") or "未知错误"
        # errType 102 / “请登录后再进行访问” 一般是频率限制：冷却后重试，仍不行则中止
        if attempt < attempts:
            _sleep_cooldown(cooldown, f"孔夫子限流提示「{msg}」")
            continue
        raise Interrupted(f"孔夫子接口提示：{msg}（冷却重试后仍未恢复），自动中断")
    return []


def search_candidates(session: requests.Session, book: dict, timeout: int, cooldown: int = 120) -> list[tuple[int, dict]]:
    titles = [book.get("文献名", "").strip()]
    # 副标题 fallback：如「xx——yy」取主标题
    main = re.split(r"——|--|—|：|:", titles[0])[0].strip()
    if main and main != titles[0] and len(main) >= 2:
        titles.append(main)

    scored: dict[int, tuple[int, dict]] = {}
    for kw in titles:
        if not kw:
            continue
        items = request_json(session, kw, timeout, cooldown)
        for it in items:
            sc = score_item(book, it)
            if sc > 0:
                iid = int(it.get("itemId") or 0)
                if iid and (iid not in scored or sc > scored[iid][0]):
                    scored[iid] = (sc, it)
        if scored:
            break
    return sorted(scored.values(), key=lambda x: (-x[0], -int(x[1].get("imgCount") or 0)))


# 已知占位图（压缩后的 webp 字节 md5）：孔网卖家上传的「暂无封面，请联系客服拍照」占位图
KNOWN_PLACEHOLDER_MD5 = {
    "e391770c399691b474f6b27098a61a57",
}


def process_image(raw: bytes) -> bytes | None:
    """中心裁成 3:4，缩到 240×320 的 WebP。"""
    try:
        im = Image.open(io.BytesIO(raw))
        im.load()
    except Exception:
        return None
    if im.width < 100 or im.height < 100:
        return None
    im = im.convert("RGB")
    tw, th = TARGET_SIZE
    target_ratio = tw / th
    ratio = im.width / im.height
    if ratio > target_ratio:
        new_w = int(round(im.height * target_ratio))
        left = (im.width - new_w) // 2
        im = im.crop((left, 0, left + new_w, im.height))
    else:
        new_h = int(round(im.width / target_ratio))
        top = (im.height - new_h) // 2
        im = im.crop((0, top, im.width, top + new_h))
    im = im.resize(TARGET_SIZE, Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "WEBP", quality=WEBP_QUALITY, method=6)
    out = buf.getvalue()
    if hashlib.md5(out).hexdigest() in KNOWN_PLACEHOLDER_MD5:
        return None  # 卖家占位图，当作没有封面处理
    return out


def download_cover(session: requests.Session, item: dict, timeout: int) -> bytes | None:
    urls = [u for u in (item.get("imgBigUrl"), item.get("imgUrl")) if u]
    for url in urls:  # 先试大图，失败再试小图
        try:
            r = session.get(url, headers=IMG_HEADERS, timeout=(15, timeout))
        except requests.Timeout as e:
            raise Interrupted(f"下载孔夫子封面超过 {timeout} 秒未响应，自动中断：{e}") from e
        except requests.RequestException:
            continue
        if r.status_code != 200 or not r.headers.get("Content-Type", "").startswith("image/"):
            continue
        out = process_image(r.content)
        if out:
            return out
    return None


# ---------------- 主流程 ----------------


def book_key(b: dict) -> str:
    return f"{b.get('编号', '')}|{b.get('文献名', '')}"


def save_index(index: dict[str, str]) -> None:
    tmp = KONGFAZ_INDEX.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(index, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(KONGFAZ_INDEX)


def load_state() -> dict:
    if STATE_JSON.exists():
        try:
            return json.loads(STATE_JSON.read_text(encoding="utf-8"))
        except ValueError:
            return {}
    return {}


def save_state(state: dict) -> None:
    STATE_JSON.parent.mkdir(parents=True, exist_ok=True)
    tmp = STATE_JSON.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(STATE_JSON)


def main() -> int:
    ap = argparse.ArgumentParser(description="从孔夫子旧书网补抓书影（豆瓣无封面时使用）")
    ap.add_argument("--limit", type=int, default=0, help="本次最多处理多少本（0=全部）")
    ap.add_argument("--offset", type=int, default=0, help="跳过前 N 本待处理书目")
    ap.add_argument("--force", action="store_true", help="忽略已有孔夫子封面，重新抓取")
    ap.add_argument("--dry-run", action="store_true", help="只搜索匹配，不下载保存")
    ap.add_argument("--timeout", type=int, default=DEFAULT_TIMEOUT, help="单次请求无响应超时秒数（默认 300）")
    ap.add_argument("--min-delay", type=float, default=3.0, help="请求间最小随机延迟秒")
    ap.add_argument("--max-delay", type=float, default=5.0, help="请求间最大随机延迟秒")
    ap.add_argument("--cooldown", type=int, default=120, help="被限流时冷却重试的秒数（默认 120）")
    ap.add_argument("--rest-every", type=int, default=20, help="每处理 N 本长休息一次（0=不休息）")
    ap.add_argument("--retry-misses", action="store_true", help="重试此前记录为无匹配的书")
    ap.add_argument("--cookie", default="", help="可选：浏览器登录后的 Cookie 字符串（或设置环境变量 KONGFZ_COOKIE），可降低被限流概率")
    args = ap.parse_args()

    books = json.loads(BOOKS_JSON.read_text(encoding="utf-8"))
    COVERS_DIR.mkdir(parents=True, exist_ok=True)
    index: dict[str, str] = {}
    if KONGFAZ_INDEX.exists():
        index = json.loads(KONGFAZ_INDEX.read_text(encoding="utf-8"))

    state = load_state()
    misses = set(state.get("misses", []))

    # 待处理：还没有任何本地封面的书（人工指定/豆瓣封面都已填在「封面」字段）
    todo = [b for b in books if not b.get("封面")]
    if not args.force:
        todo = [b for b in todo if book_key(b) not in index]
        if not args.retry_misses:
            todo = [b for b in todo if book_key(b) not in misses]
    todo.sort(key=lambda b: (b.get("序号") is None, b.get("序号") or 0, b.get("id") or 0))
    todo = todo[args.offset :]
    if args.limit > 0:
        todo = todo[: args.limit]

    total_all = sum(1 for b in books if not b.get("封面"))
    log(f"待抓取 {len(todo)} 本（无本地封面共 {total_all} 本，已有孔夫子封面 {len(index)} 本）")
    if not todo:
        return 0

    session = requests.Session()
    session.trust_env = False  # 不经过系统代理，直连
    cookie = args.cookie or os.environ.get("KONGFZ_COOKIE", "")
    if cookie:
        HEADERS["Cookie"] = cookie
    ok = miss = failed = 0
    started = time.time()

    try:
        for i, book in enumerate(todo, 1):
            title = book.get("文献名", "")
            tag = f"[{i}/{len(todo)}] {book.get('编号', '')} 《{title}》"
            try:
                cands = search_candidates(session, book, args.timeout, args.cooldown)
            except Interrupted as e:
                log(f"!! {e}")
                failed += 1
                break

            saved = None
            for sc, item in cands[:3]:
                if args.dry_run:
                    saved = item
                    break
                raw = download_cover(session, item, args.timeout)
                if raw:
                    fname = f"kfz_{book.get('id')}.webp"
                    (COVERS_DIR / fname).write_bytes(raw)
                    index[book_key(book)] = fname
                    save_index(index)
                    saved = item
                    break
                time.sleep(random.uniform(0.4, 0.9))

            if saved:
                ok += 1
                misses.discard(book_key(book))
                log(f"OK  {tag} -> {saved.get('title', '')[:32]} | {saved.get('press', '')} {saved.get('pubDateText', '')}")
            else:
                miss += 1
                if not args.dry_run:
                    misses.add(book_key(book))
                    state["misses"] = sorted(misses)
                    save_state(state)
                log(f"--  {tag} 无匹配")

            if args.rest_every and not args.dry_run and i % args.rest_every == 0 and i < len(todo):
                rest = random.uniform(25, 45)
                log(f"    ……已处理 {i} 本，长休息 {rest:.0f} 秒")
                time.sleep(rest)
            else:
                time.sleep(random.uniform(args.min_delay, args.max_delay))
    except KeyboardInterrupt:
        log("已手动中断，进度已保存。")
    finally:
        save_index(index)
        state["misses"] = sorted(misses)
        save_state(state)
        cost = time.time() - started
        log(f"完成：成功 {ok}，无匹配 {miss}，失败/中断 {failed}，用时 {cost:.0f}s，累计孔夫子封面 {len(index)} 本")
    return 0 if failed == 0 else 2


if __name__ == "__main__":
    sys.exit(main())

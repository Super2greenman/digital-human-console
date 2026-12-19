# -*- coding: utf-8 -*-
"""预生成与在线播报共用的口径。

关键点：前端播报前会走 /api/audit 做敏感词替换，送进 TTS 的是**替换后的文本**。
预生成必须用同一套规则，否则缓存 key 对不上、预生成白做。
所以 BANNED / audit_text 统一挪到这里，server.py 与 pregen.py 都从这里取。
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

BASE = Path(__file__).resolve().parent
DATA = BASE / "data"

BANNED = [
    ("包治百病", "口碑不错"),
    ("全网最低价", "很划算"),
    ("最低价", "很划算"),
    ("全网第一", "口碑很好"),
    ("最便宜", "很划算"),
    ("绝对", ""),
    ("包治", ""),
    ("第一品牌", "知名品牌"),
]


def audit_text(text: str):
    """敏感词替换。返回清洗后的文本与命中列表。与前端 /api/audit 完全一致。"""
    out = text or ""
    hits = []
    for word, repl in BANNED:
        if word and word in out:
            hits.append(word)
            out = out.replace(word, repl)
    out = re.sub(r"[，,]{2,}", "，", out).strip("，, ")
    return out, hits


def voice_key(text: str, speed: float = 1.0) -> str:
    """与 voice_worker.VoiceWorker._mp3_path 完全同一算法，改一处必须同步。"""
    return hashlib.md5(f"{text}|{float(speed)}".encode("utf-8")).hexdigest()


# GPT-SoVITS 的中文 g2p 没有英文字母表：文案里出现「A4纸」这种混排会直接抛
# LookupError（消息还是空的，很难查）。这里把字母换成中文读音，数字留给模型自己读。
_LETTER_ZH = {
    "A": "诶", "B": "必", "C": "西", "D": "迪", "E": "伊", "F": "艾弗",
    "G": "吉", "H": "艾尺", "I": "爱", "J": "杰", "K": "开", "L": "艾勒",
    "M": "艾姆", "N": "恩", "O": "欧", "P": "匹", "Q": "丘", "R": "阿",
    "S": "艾斯", "T": "提", "U": "优", "V": "维", "W": "达不溜",
    "X": "艾克斯", "Y": "歪", "Z": "贼",
}


def speakable(text: str) -> str:
    """把 TTS 读不出来的字符换成人能读出来的写法（只影响发音，不影响字幕）。"""
    out = []
    for ch in text or "":
        if ch.isascii() and ch.isalpha():
            out.append(_LETTER_ZH.get(ch.upper(), ""))
        elif ch in "×✕✖":
            out.append("乘")
        else:
            out.append(ch)
    return re.sub(r"\s{2,}", " ", "".join(out)).strip()


def tts_text(text: str) -> str:
    """送进 TTS 的最终文本：先合规清洗，再做发音归一。预生成与在线必须同一条路径。"""
    clean, _hits = audit_text(text)
    return speakable(clean)


def load_scripts(path: Path | None = None) -> dict:
    p = path or (DATA / "scripts.json")
    with open(p, "r", encoding="utf-8") as f:
        return json.load(f)


def pick_product(db: dict, product: str | None = None) -> dict:
    """product 可传 id（p01）、序号（1）或名称片段；默认第一件。"""
    items = db.get("products") or []
    if not items:
        raise SystemExit("scripts.json 里没有 products")
    if not product:
        return items[0]
    key = str(product).strip().lower()
    for it in items:
        if str(it.get("id", "")).lower() == key:
            return it
    if key.isdigit():
        i = int(key) - 1
        if 0 <= i < len(items):
            return items[i]
    for it in items:
        if key in str(it.get("name", "")).lower():
            return it
    raise SystemExit(f"没找到商品：{product}（可选：{', '.join(str(x.get('id')) for x in items)}）")


def segment_plan(product: dict) -> list[dict]:
    """把商品的所有段落摊平成预生成任务清单。

    动态段（含 {{time}} 等）每轮数值都不同，永远命不中缓存，
    标记为 dynamic 并在覆盖率里单列，避免被误判成「没预生成」。
    """
    out = []
    for s in product.get("segments") or []:
        raw = s.get("text") or ""
        dynamic = "{{" in raw
        clean = "" if dynamic else tts_text(raw)
        out.append({
            "id": s.get("id"),
            "block": s.get("block"),
            "title": s.get("title") or "",
            "chars": len(raw),
            "dynamic": dynamic,
            "text": clean,
            "key": "" if dynamic else voice_key(clean, 1.0),
        })
    return out

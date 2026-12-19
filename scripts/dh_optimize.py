#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
数字人口播优化器
------------------------------------------------------------
把一段完整口播稿，变成一批"可直接生成"的分段任务。

它做的事：
  1. 按语义切句，压到单段 6~10 秒（长口播必须切，不切必漂移）
  2. 按 4.8 字/秒估算每段时长，给出建议 duration 参数
  3. 为每段生成"口型可控"的提示词（把台词原文、闭唇音、圆唇音、
     句末闭口、静音闭嘴全部写进去，而不是写"口型自然"这种空话）
  4. 输出 segments.json + commands.sh，逐段生成，坏哪段重跑哪段

用法：
  python dh_optimize.py --text "今天讲三个省钱方法。第一，别再买大包装。"
  python dh_optimize.py --script 台词.txt --image ./face.png --audio ./voice.wav
  python dh_optimize.py --script 台词.txt --image ./face.png --audio ./voice.wav --emit 命令.sh

  --audio 给了就是音轨驱动（推荐，口型跟着真实语音走）
  没给 audio 就是纯文生，口型只能靠模型猜，只建议做打样
"""

import argparse
import json
import math
import re
import sys

CHARS_PER_SEC = 4.8          # 中文口播语速，实测 4.5~5.5
MIN_SEC, MAX_SEC = 4.0, 10.0  # 单段时长窗口
PAUSE_SEC = 0.3               # 句间停顿

SENT_END = "。！？；!?;\n"

TEMPLATE = (
    "正面中近景数字人口播，单人正对镜头，胸部以上构图，人物占画面主体。"
    "人物用普通话自然地说出台词：「{line}」。"
    "要求清晰可见的双唇开合：b、p、m 等双唇音时双唇真正闭合，"
    "o、u 等圆唇音时嘴唇收圆，句末自然闭口，不说话时双唇轻闭不张开。"
    "语速中等偏慢约每秒 5 个字，口型跟着发音走，不做无意义的持续开合。"
    "头部小幅自然摆动，眨眼自然，手不遮挡嘴部，五官稳定不变形。"
    "一个连续镜头，不切镜，镜头固定或极缓慢推进。"
    "柔和均匀的正面光，背景简洁不抢主体。"
)


def split_sentences(text):
    parts, buf = [], ""
    for ch in text:
        buf += ch
        if ch in SENT_END:
            if buf.strip():
                parts.append(buf.strip())
            buf = ""
    if buf.strip():
        parts.append(buf.strip())
    return parts


def split_long(sent, max_chars):
    """超长句按逗号、顿号二次切；仍然超长就硬切。"""
    if len(sent) <= max_chars:
        return [sent]
    out, buf = [], ""
    for ch in sent:
        buf += ch
        if ch in "，,、" and len(buf) >= max_chars * 0.6:
            out.append(buf)
            buf = ""
    if buf:
        out.append(buf)
    final = []
    for s in out:
        while len(s) > max_chars:
            cut = s.rfind("，", 0, max_chars)
            cut = cut + 1 if cut > max_chars * 0.5 else max_chars
            final.append(s[:cut])
            s = s[cut:]
        if s.strip():
            final.append(s)
    return final


def strip_punct(s):
    return re.sub(r"[。！？；，、,.!?;\s]+$", "", s)


def estimate(line):
    n = len(re.sub(r"[\s]", "", line))
    return n / CHARS_PER_SEC


def pack(sentences, max_chars):
    """把句子贪心装进时长窗口。"""
    groups, cur, cur_len = [], [], 0
    for s in sentences:
        for piece in split_long(s, max_chars):
            add = len(piece) + (1 if cur else 0)
            if cur and estimate("".join(cur) + piece) > MAX_SEC:
                groups.append(cur)
                cur, cur_len = [piece], len(piece)
            else:
                cur.append(piece)
                cur_len += add
    if cur:
        groups.append(cur)
    return groups


def round_duration(sec):
    """向上取整到 1 秒，并夹到模型常用的可用区间。"""
    return max(MIN_SEC, min(MAX_SEC, math.ceil(sec)))


def build(args):
    if args.script:
        with open(args.script, "r", encoding="utf-8") as f:
            text = f.read()
    else:
        text = args.text or ""
    text = text.strip()
    if not text:
        raise SystemExit("请用 --text 或 --script 提供台词")

    max_chars = int(MAX_SEC * CHARS_PER_SEC)
    groups = pack(split_sentences(text), max_chars)

    segs = []
    for i, g in enumerate(groups, 1):
        line = "".join(g)
        dur = round_duration(estimate(line) + PAUSE_SEC)
        segs.append({
            "index": i,
            "line": line,
            "chars": len(re.sub(r"[\s]", "", line)),
            "duration": int(dur),
            "prompt": TEMPLATE.format(line=strip_punct(line)),
        })

    total = sum(s["duration"] for s in segs)
    return segs, total, text


def emit_commands(segs, args):
    lines = ["#!/usr/bin/env bash",
             "# 逐段生成；哪段口型崩就只重跑哪段",
             "set -e",
             'SKILL_PATH="${SKILL_PATH:-$HOME/.workbuddy/skills/ai-digital-human-talking-video-generation}"',
             ""]
    for s in segs:
        out = f"seg_{s['index']:02d}.mp4"
        if args.audio:
            mode_arg = "--mode r2v"
            media = f'--image "{args.image}" --audio "{args.audio}"' if args.image else f'--audio "{args.audio}"'
        elif args.image:
            mode_arg = "--mode i2v"
            media = f'--first-frame "{args.image}"'
        else:
            mode_arg = "--mode t2v"
            media = ""
        prompt = s["prompt"].replace('"', '\\"')
        lines.append(
            f'python3 "$SKILL_PATH/scripts/videogen.py" generate {mode_arg} \\\n'
            f'  {media} \\\n'
            f'  --param duration={s["duration"]} \\\n'
            f'  --prompt "{prompt}" \\\n'
            f'  --output-dir ./out'
        )
        lines.append("")
    lines.append('echo "全部完成。逐段质检： python lipsync_check.py out/seg_01.mp4"')
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser(description="数字人口播优化器：台词分段落成可生成任务")
    ap.add_argument("--text", help="直接给台词")
    ap.add_argument("--script", help="台词文件路径")
    ap.add_argument("--image", help="人像参考图 / 首帧")
    ap.add_argument("--audio", help="音轨（给了就是音轨驱动，推荐）")
    ap.add_argument("--emit", default="commands.sh", help="输出命令脚本文件名")
    ap.add_argument("--json", default="segments.json", help="输出分段清单文件名")
    args = ap.parse_args()

    segs, total, _ = build(args)

    print(f"{'#':>3}  {'时长':>4}  {'字数':>4}  台词")
    print("-" * 62)
    for s in segs:
        preview = s["line"][:34] + ("..." if len(s["line"]) > 34 else "")
        print(f"{s['index']:>3}  {s['duration']:>3}s  {s['chars']:>4}  {preview}")
    print("-" * 62)
    print(f"共 {len(segs)} 段，合计约 {total}s"
          f"（模型逐段生成后拼接，句间留 150~250ms 呼吸）")

    if not args.audio:
        print()
        print("提示：没有提供 --audio，本次是纯文生，口型由模型自行推断，")
        print("      容易出现你说的『该闭唇不闭唇』。建议补上最终配音走音轨驱动。")

    with open(args.json, "w", encoding="utf-8") as f:
        json.dump(segs, f, ensure_ascii=False, indent=2)
    with open(args.emit, "w", encoding="utf-8") as f:
        f.write(emit_commands(segs, args))

    print()
    print(f"已输出：{args.json}（分段清单）  {args.emit}（生成命令）")
    return 0


if __name__ == "__main__":
    sys.exit(main())

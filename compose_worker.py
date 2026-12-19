# -*- coding: utf-8 -*-
"""把 MuseTalk 出的口型原片包装成成片：抠像 + 字幕 + AI 标识。

用 dh-demo 的 .venv（只需要 PIL / ffmpeg，不加载 torch），单次约 1~2 秒。

    python compose_worker.py --raw raw.mp4 --wav a.wav --text "文案" --out clip.mp4
"""

import argparse
import json
import os
import sys
import time
from pathlib import Path

DH = Path(os.environ.get("DH_DEMO", Path(__file__).resolve().parent.parent / "dh-demo"))
sys.path.insert(0, str(DH))

import run_demo as rd      # noqa: E402
import key_bg              # noqa: E402
import sync                # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", required=True)
    ap.add_argument("--wav", required=True)
    ap.add_argument("--text", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--work", required=True)
    ap.add_argument("--avatar", default=str(DH / "assets" / "muse_m01.mp4"))
    ap.add_argument("--bg", default=str(DH / "assets" / "muse_bg.png"))
    ap.add_argument("--no-key", action="store_true")
    a = ap.parse_args()

    work = Path(a.work).resolve()
    work.mkdir(parents=True, exist_ok=True)
    raw = Path(a.raw).resolve()
    out = Path(a.out).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)

    rd.OUT = work
    rd.TMP = DH / "temp"
    rd.KEY_BG = None if a.no_key else Path(a.bg).resolve()
    rd.TITLE = ""
    rd.SHOW_AI = True

    t0 = time.time()
    shift = 0.0
    try:
        box = rd.fixed_box(Path(a.avatar).resolve())[0]
        lag, conf = sync.estimate_lag(raw, Path(a.wav).resolve(), box, rd.FPS)
        if lag is None:
            lag = -2
        shift = max(-lag, 0) / rd.FPS
    except Exception as e:
        print(f"[compose] 跳过音画校准：{e}", file=sys.stderr)

    if rd.KEY_BG:
        raw = key_bg.key(raw, work / "keyed.mp4", rd.KEY_BG)

    final = rd.compose(0, raw, a.text, shift)
    import shutil
    shutil.copy(final, out)
    print(json.dumps({"ok": True, "out": str(out), "shift": round(shift, 3),
                      "compose_s": round(time.time() - t0, 2)}, ensure_ascii=False))


if __name__ == "__main__":
    main()

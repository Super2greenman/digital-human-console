# -*- coding: utf-8 -*-
"""预生成：把话术里所有「静态段」提前合成为 mp3，落进 .voice_cache。

设计要点
- 复用 VoiceWorker 的内容寻址缓存：key = md5(文本|语速)，文案一改自然失效，
  平台里改了话术下一次播报就现合成，不需要额外的「失效」逻辑。
- 文本先过 tts_common.audit_text，和前端播报前走的 /api/audit 同一口径，
  否则缓存 key 差一个逗号就全部打不中。
- 含 {{time}}/{{stock}} 的动态段跳过：它们每轮数值都不同，永远命不中。
- manifest 只记录时长与生成时间，命中与否以磁盘为准，避免「改了文案还用旧记录」。

用法：
    python pregen.py                 # 默认第一件商品
    python pregen.py --product p01
    python pregen.py --force         # 忽略已有缓存
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import threading
import time
from datetime import datetime
from pathlib import Path

from tts_common import DATA, load_scripts, pick_product, segment_plan
from voice_worker import VoiceWorker

MANIFEST = DATA / "tts_manifest.json"
_SPEED = 1.0

PREGEN = {
    "running": False,
    "product": None,
    "total": 0,
    "done": 0,
    "hit": 0,
    "synth": 0,
    "dynamic": 0,
    "failed": 0,
    "current": None,
    "stage": "空闲",
    "errors": [],
    "started": None,
    "finished": None,
    "elapsed": 0.0,
    "eta": None,
}
_LOCK = threading.Lock()


def _ffmpeg() -> Path:
    return Path(os.environ.get("DH_ROOT", Path(__file__).resolve().parent.parent / "dh-demo")) / "bin" / "ffmpeg.exe"


def probe_dur(mp3: Path) -> float:
    """优先用 ffmpeg 读真实时长；失败退回 4.4 字/秒估算。"""
    ff = _ffmpeg()
    if ff.exists() and mp3.exists():
        try:
            r = subprocess.run([str(ff), "-i", str(mp3)], capture_output=True,
                               text=True, encoding="utf-8", errors="replace", timeout=20)
            import re
            m = re.search(r"Duration: (\d+):(\d+):(\d+\.?\d*)", r.stderr or "")
            if m:
                return round(int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)), 2)
        except Exception:
            pass
    return 0.0


def load_manifest() -> dict:
    try:
        with open(MANIFEST, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {"version": 1, "products": {}}


def save_manifest(db: dict):
    DATA.mkdir(parents=True, exist_ok=True)
    tmp = MANIFEST.with_suffix(".tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(db, f, ensure_ascii=False, indent=2)
    tmp.replace(MANIFEST)


def coverage(worker: VoiceWorker, product_id: str | None = None,
             db: dict | None = None, speed: float = _SPEED) -> dict:
    """实时算覆盖率：以磁盘缓存为准，manifest 只提供时长。"""
    db = db or load_scripts()
    prod = pick_product(db, product_id)
    plan = segment_plan(prod)
    man_db = load_manifest().get("products", {})
    man = man_db.get(str(prod.get("id")), {})
    man_segs = man.get("segments", {})
    # 时长索引：覆盖率接口会被前端每秒轮询，这里绝不能触发 ffprobe
    dur_by_file: dict[str, float] = {}
    for pm in man_db.values():
        for rec in (pm.get("segments") or {}).values():
            if rec.get("file") and rec.get("dur"):
                dur_by_file[rec["file"]] = rec["dur"]

    items = []
    for p in plan:
        if p["dynamic"]:
            items.append({**p, "status": "dynamic", "dur": None,
                          "secs": round(p["chars"] / 4.4, 1)})
            continue
        mp3 = worker.cached(p["text"], speed) if worker and worker.available() else None
        dur = None
        if mp3:
            rec = man_segs.get(p["id"]) or {}
            if rec.get("hash") == p["key"] and rec.get("dur"):
                dur = rec["dur"]
            else:
                dur = dur_by_file.get(mp3.name)
        items.append({
            "id": p["id"], "block": p["block"], "title": p["title"],
            "chars": p["chars"], "dynamic": False,
            "status": "cached" if mp3 else "missing",
            "dur": dur,
            "secs": round(dur or p["chars"] / 4.4, 1),
            "file": mp3.name if mp3 else None,
        })

    cached = [i for i in items if i["status"] == "cached"]
    missing = [i for i in items if i["status"] == "missing"]
    dynamic = [i for i in items if i["status"] == "dynamic"]
    need_secs = sum(i["chars"] / 4.4 for i in missing) * 0.42   # 实测 ≈ 0.4x 实时
    return {
        "ok": True,
        "product": {"id": prod.get("id"), "name": prod.get("name"), "price": prod.get("price")},
        "speed": speed,
        "total": len(items),
        "cached": len(cached),
        "missing": len(missing),
        "dynamic": len(dynamic),
        "ready": len(missing) == 0,
        "est_synth_secs": round(need_secs, 1),
        "total_audio_secs": round(sum(i["secs"] for i in items if i["status"] != "dynamic"), 1),
        "items": items,
        "pregen": dict(PREGEN),
    }


def run_pregen(worker: VoiceWorker, product_id: str | None = None, force: bool = False,
               speed: float = _SPEED, limit: int | None = None,
               state: dict | None = None, log=print) -> dict:
    """串行合成所有缺失段。返回汇总字典（写入 state，前端轮询用）。"""
    st = state if state is not None else PREGEN
    db = load_scripts()
    prod = pick_product(db, product_id)
    plan = [p for p in segment_plan(prod)]
    static = [p for p in plan if not p["dynamic"]]
    if limit:
        static = static[:limit]

    with _LOCK:
        st.update(running=True, product=str(prod.get("id")), total=len(static),
                  done=0, hit=0, synth=0, dynamic=len(plan) - len(static), failed=0,
                  current=None, stage="准备", errors=[],
                  started=time.time(), finished=None, elapsed=0.0, eta=None)

    t0 = time.time()
    synth_times: list[float] = []
    man = load_manifest()
    pman = man.setdefault("products", {}).setdefault(
        str(prod.get("id")), {"name": prod.get("name"), "segments": {}})
    pman["name"] = prod.get("name")
    pman["speed"] = speed

    try:
        for i, p in enumerate(static, 1):
            with _LOCK:
                st.update(current=f"{p['id']} {p['title']}", stage="合成中")
                done_before = st["done"]
            existed = worker.cached(p["text"], speed) is not None
            if existed and not force:
                path = worker.cached(p["text"], speed)
                dur = probe_dur(path) if path else 0.0
                with _LOCK:
                    st.update(done=done_before + 1, hit=st["hit"] + 1)
                log(f"[{i}/{len(static)}] 命中 {p['id']} {p['title']} {dur:.1f}s")
            else:
                t1 = time.time()
                try:
                    path = worker.synthesize(p["text"], speed, timeout=300)
                    dt = time.time() - t1
                    synth_times.append(dt)
                    dur = worker.last_dur or probe_dur(path)
                    with _LOCK:
                        st.update(done=done_before + 1, synth=st["synth"] + 1)
                    log(f"[{i}/{len(static)}] 合成 {p['id']} {p['title']} "
                        f"{len(p['text'])}字 -> {dur:.1f}s 音频 / {dt:.1f}s 耗时")
                except Exception as e:
                    with _LOCK:
                        st.update(done=done_before + 1, failed=st["failed"] + 1)
                        st["errors"].append({"id": p["id"], "error": str(e)[-200:]})
                    log(f"[{i}/{len(static)}] 失败 {p['id']}：{e}")
                    continue

            pman["segments"][p["id"]] = {
                "hash": p["key"], "chars": p["chars"],
                "dur": round(dur, 2), "file": path.name if path else None,
                "at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            }
            save_manifest(man)

            if synth_times:
                left = len(static) - i
                avg = sum(synth_times) / len(synth_times)
                with _LOCK:
                    st["eta"] = round(avg * left, 1)
            with _LOCK:
                st["elapsed"] = round(time.time() - t0, 1)
    finally:
        with _LOCK:
            st.update(running=False, finished=time.time(), current=None,
                      elapsed=round(time.time() - t0, 1), eta=0.0,
                      stage="完成" if not st["failed"] else "部分失败")
        save_manifest(man)

    return dict(st)


def main():
    ap = argparse.ArgumentParser(description="预生成克隆音色缓存")
    ap.add_argument("--product", default=None, help="商品 id / 序号 / 名称片段")
    ap.add_argument("--force", action="store_true", help="忽略已有缓存重新合成")
    ap.add_argument("--speed", type=float, default=1.0)
    ap.add_argument("--limit", type=int, default=None, help="只跑前 N 段（调试用）")
    ap.add_argument("--quiet", action="store_true")
    a = ap.parse_args()

    worker = VoiceWorker(DATA / ".voice_cache")
    if not worker.available():
        print("克隆音色不可用，缺失：\n  " + "\n  ".join(worker.missing()))
        return 2

    print(f"音色预热中…（首次加载模型 30~60 秒）")
    if not worker.warm(300):
        print(f"预热失败：{worker.error}")
        return 2
    print(f"模型就绪 · pid {worker.proc.pid if worker.proc else '-'}")

    res = run_pregen(worker, a.product, a.force, a.speed, a.limit,
                     log=(lambda *_: None) if a.quiet else print)
    print(f"\n完成：命中 {res['hit']} · 新合成 {res['synth']} · 动态段 {res['dynamic']} "
          f"· 失败 {res['failed']} · 用时 {res['elapsed']:.0f}s")
    cov = coverage(worker, a.product)
    print(f"覆盖率：{cov['cached']}/{cov['total']} 已就绪，{cov['missing']} 段待补")
    return 0 if res["failed"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main())

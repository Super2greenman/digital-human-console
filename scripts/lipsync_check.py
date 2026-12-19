#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
口型同步质检脚本
------------------------------------------------------------
解决三个问题：
  1. 音画整体偏移：嘴比声音早还是晚，偏多少毫秒
  2. 静音段口型残留：不说话时嘴还在动（AI 数字人最常见的违和感来源）
  3. 长时漂移：越往后越不同步

原理：
  - 从音频算 10ms 粒度的语音包络（RMS）
  - 从视频嘴部区域算逐帧帧差能量，作为"嘴在动"的信号
  - 两条信号做互相关，找最佳延迟；分段重复一次即得漂移曲线

依赖：
  pip install numpy opencv-python
  另需系统里有 ffmpeg 命令

用法：
  python lipsync_check.py video.mp4
  python lipsync_check.py video.mp4 --audio voice.wav
  python lipsync_check.py video.mp4 --face 0.30,0.70,0.50,0.95 --json report.json

  --face 是嘴部区域，格式 x0,x1,y0,y1，取画面归一化坐标(0~1)。
  默认取画面中部偏下的一块，适合正面半身构图；侧面或全身构图需要手动调。
"""

import argparse
import json
import os
import subprocess
import sys
import tempfile
import wave

import numpy as np

HOP_MS = 10              # 分析粒度
LAG_RANGE_MS = 600       # 最大搜索偏移
PASS_OFFSET_MS = 120     # 偏移合格线
PASS_DRIFT_MS = 100      # 漂移合格线
SILENCE_RATIO = 0.05     # 低于包络峰值的 5% 视为静音
SILENCE_MIN_MS = 300     # 静音段最短长度
SILENCE_RESIDUAL = 0.45  # 静音段口动能量 > 段均值的这个比例就报警


def log(msg):
    print(msg, flush=True)


def extract_audio(video_path, sr=16000):
    fd, tmp = tempfile.mkstemp(suffix=".wav")
    os.close(fd)
    cmd = [
        "ffmpeg", "-y", "-v", "error", "-i", str(video_path),
        "-vn", "-ac", "1", "-ar", str(sr), "-f", "wav", tmp,
    ]
    subprocess.run(cmd, check=True)
    return tmp


def read_wav(path):
    with wave.open(path, "rb") as w:
        sr = w.getframerate()
        n = w.getnframes()
        ch = w.getnchannels()
        sw = w.getsampwidth()
        raw = w.readframes(n)
    if sw != 2:
        raise SystemExit("只支持 16bit PCM，请用 16bit 导出音频")
    data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    if ch > 1:
        data = data.reshape(-1, ch).mean(axis=1)
    return data, sr


def audio_envelope(x, sr):
    hop = int(sr * HOP_MS / 1000)
    n = len(x) // hop
    if n == 0:
        raise SystemExit("音频太短")
    frames = x[: n * hop].reshape(n, hop)
    env = np.sqrt((frames ** 2).mean(axis=1))
    return env


def video_mouth_signal(path, roi):
    try:
        import cv2
    except ImportError:
        raise SystemExit("缺少 opencv-python，请执行：pip install opencv-python")

    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise SystemExit(f"打不开视频：{path}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    sig = []
    prev = None
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        h, w = frame.shape[:2]
        x0, x1 = int(roi[0] * w), int(roi[1] * w)
        y0, y1 = int(roi[2] * h), int(roi[3] * h)
        crop = cv2.cvtColor(frame[y0:y1, x0:x1], cv2.COLOR_BGR2GRAY)
        crop = cv2.resize(crop, (96, 96))
        crop = cv2.GaussianBlur(crop, (5, 5), 0).astype(np.float32)
        sig.append(0.0 if prev is None else float(np.abs(crop - prev).mean()))
        prev = crop
    cap.release()
    if not sig:
        raise SystemExit("视频没有读到帧")
    return np.array(sig, dtype=np.float32), fps


def resample_to_grid(values, times, grid):
    return np.interp(grid, times, values)


def best_lag(a, b, max_lag):
    """返回使 a 与 shift(b) 相关性最大的 lag（正数表示 b 需要后移，即画面滞后于声音）。"""
    a = a - a.mean()
    b = b - b.mean()
    na, nb = np.linalg.norm(a), np.linalg.norm(b)
    if na < 1e-8 or nb < 1e-8:
        return 0, 0.0
    a, b = a / na, b / nb
    best, best_c = 0, -2.0
    for lag in range(-max_lag, max_lag + 1):
        if lag >= 0:
            x, y = a[lag:], b[: len(b) - lag]
        else:
            x, y = a[: len(a) + lag], b[-lag:]
        if len(x) < 30:
            continue
        c = float(np.dot(x, y) / len(x))
        if c > best_c:
            best, best_c = lag, c
    return best, best_c


def find_silences(env, threshold, min_len):
    mask = env < threshold
    spans, start = [], None
    for i, silent in enumerate(mask):
        if silent and start is None:
            start = i
        elif not silent and start is not None:
            if i - start >= min_len:
                spans.append((start, i))
            start = None
    if start is not None and len(mask) - start >= min_len:
        spans.append((start, len(mask)))
    return spans


def ms(i):
    return i * HOP_MS


def selftest():
    """不依赖视频，用合成信号验证偏移估计算法本身是否正确。"""
    rng = np.random.default_rng(7)
    n = 3000  # 30 秒
    a = np.zeros(n)
    for _ in range(80):
        s = int(rng.integers(0, n - 90))
        a[s:s + 60] = rng.random() * 0.8 + 0.2
    a = np.convolve(a, np.ones(5) / 5, mode="same")

    print("合成信号自检（真实偏移 → 估计偏移）")
    print("-" * 40)
    ok = True
    for true_lag in (-25, -8, 0, 11, 23):
        v = np.roll(a, true_lag) + rng.normal(0, 0.04, n)
        est, c = best_lag(a, v, LAG_RANGE_MS // HOP_MS)
        flag = "OK" if abs(est - true_lag) * HOP_MS <= 40 else "FAIL"
        if flag == "FAIL":
            ok = False
        print(f"  {true_lag * HOP_MS:+5d} ms  →  {est * HOP_MS:+5d} ms  "
              f"相关 {c:.2f}   {flag}")
    print("-" * 40)
    print("算法自检通过" if ok else "算法自检未通过")
    return 0 if ok else 1


def main():
    ap = argparse.ArgumentParser(description="口型同步质检")
    ap.add_argument("video", nargs="?", help="待检测的视频")
    ap.add_argument("--audio", help="单独的音轨；不给则从视频里抽")
    ap.add_argument("--face", default="0.30,0.70,0.50,0.95",
                    help="嘴部区域 x0,x1,y0,y1（归一化），默认中部偏下")
    ap.add_argument("--json", help="把结果写成 json")
    ap.add_argument("--selftest", action="store_true", help="只跑合成信号自检，不读视频")
    args = ap.parse_args()

    if args.selftest:
        return selftest()
    if not args.video:
        raise SystemExit("请给出视频路径，或用 --selftest 验证算法")

    roi = [float(v) for v in args.face.split(",")]
    if len(roi) != 4:
        raise SystemExit("--face 需要 4 个数字：x0,x1,y0,y1")

    tmp_audio = None
    audio_path = args.audio
    if not audio_path:
        log("[1/4] 从视频抽取音轨 ...")
        tmp_audio = extract_audio(args.video)
        audio_path = tmp_audio

    log("[2/4] 分析音频包络 ...")
    wave_data, sr = read_wav(audio_path)
    env = audio_envelope(wave_data, sr)
    a_times = np.arange(len(env)) * HOP_MS / 1000.0

    log("[3/4] 分析视频嘴部运动 ...")
    v_sig, fps = video_mouth_signal(args.video, roi)
    v_times = np.arange(len(v_sig)) / fps

    total_s = min(a_times[-1], v_times[-1])
    if total_s < 1.0:
        raise SystemExit("有效时长不足 1 秒，无法分析")
    grid = np.arange(0, total_s, HOP_MS / 1000.0)
    a = resample_to_grid(env, a_times, grid)
    v = resample_to_grid(v_sig, v_times, grid)

    log("[4/4] 计算偏移与漂移 ...")
    max_lag_frames = LAG_RANGE_MS // HOP_MS
    lag, corr = best_lag(a, v, max_lag_frames)
    offset_ms = lag * HOP_MS

    # 分段看漂移
    seg_n = 8
    seg_len = len(grid) // seg_n
    seg_rows = []
    for i in range(seg_n):
        s, e = i * seg_len, (i + 1) * seg_len if i < seg_n - 1 else len(grid)
        if e - s < 100:
            continue
        sl, sc = best_lag(a[s:e], v[s:e], max_lag_frames)
        seg_rows.append({
            "段": f"{ms(s)/1000:.1f}-{ms(e)/1000:.1f}s",
            "偏移ms": sl * HOP_MS,
            "相关度": round(sc, 3),
        })

    offsets = [r["偏移ms"] for r in seg_rows if r["相关度"] > 0.1]
    drift = (max(offsets) - min(offsets)) if len(offsets) >= 2 else 0

    # 静音段口型残留
    peak = float(env.max()) or 1.0
    spans = find_silences(env, peak * SILENCE_RATIO, SILENCE_MIN_MS // HOP_MS)
    active_mean = float(np.mean(v[a > peak * 0.2])) if np.any(a > peak * 0.2) else 0.0
    residuals = []
    for s, e in spans:
        vs = v[s:e]
        if len(vs) == 0 or active_mean <= 0:
            continue
        ratio = float(vs.mean()) / active_mean
        if ratio > SILENCE_RESIDUAL:
            residuals.append({
                "start": round(ms(s) / 1000, 2),
                "end": round(ms(e) / 1000, 2),
                "口动占说话时": round(ratio, 2),
            })

    # 结论
    issues = []
    if abs(offset_ms) > PASS_OFFSET_MS:
        direction = "画面滞后于声音" if offset_ms > 0 else "画面早于声音"
        issues.append(f"整体偏移 {offset_ms}ms（{direction}），超过 ±{PASS_OFFSET_MS}ms")
    if drift > PASS_DRIFT_MS:
        issues.append(f"分段偏移波动 {drift}ms，超过 {PASS_DRIFT_MS}ms，存在漂移")
    if residuals:
        issues.append(f"{len(residuals)} 个静音段嘴仍在动")

    verdict = "PASS" if not issues else ("WARN" if len(issues) == 1 else "FAIL")

    print()
    print("=" * 54)
    print(f"结论        {verdict}")
    print(f"整体偏移    {offset_ms:+d} ms  (相关度 {corr:.2f})")
    print(f"分段漂移    {drift} ms")
    print(f"静音残留    {len(residuals)} 处")
    print(f"时长        {total_s:.1f} s   帧率 {fps:.1f}")
    print("-" * 54)
    print("分段偏移：")
    for r in seg_rows:
        bar = " " * 0
        print(f"  {r['段']:<12} {r['偏移ms']:+5d} ms   相关 {r['相关度']}")
    if residuals:
        print("静音段报警：")
        for r in residuals:
            print(f"  {r['start']}s - {r['end']}s  口动强度为说话时的 {r['口动占说话时']:.0%}")
    if issues:
        print("-" * 54)
        for i in issues:
            print(f"  ! {i}")
        print()
        print("处置建议：")
        if abs(offset_ms) > PASS_OFFSET_MS:
            print(f"  · 整体偏移可先在剪辑里整体平移音轨 {-offset_ms}ms 校正")
        if drift > PASS_DRIFT_MS:
            print("  · 漂移说明视频不是由音轨驱动或时长不匹配，"
                  "改走音轨驱动、并把单段压到 10 秒以内")
        if residuals:
            print("  · 静音段嘴在动，提示词里补『不说话时双唇闭合』，"
                  "或改为音频驱动让模型知道何时该停")
    print("=" * 54)

    if args.json:
        with open(args.json, "w", encoding="utf-8") as f:
            json.dump({
                "verdict": verdict,
                "offset_ms": offset_ms,
                "correlation": round(corr, 3),
                "drift_ms": drift,
                "segments": seg_rows,
                "silence_residuals": residuals,
                "issues": issues,
            }, f, ensure_ascii=False, indent=2)
        log(f"已写出 {args.json}")

    if tmp_audio and os.path.exists(tmp_audio):
        os.remove(tmp_audio)

    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main())

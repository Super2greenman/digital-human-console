# -*- coding: utf-8 -*-
"""克隆音色服务：调用 dh-demo 里已经训练好的 GPT-SoVITS(m01b) 做本地合成。

- 常驻子进程（`python -m tts_sovits --server`），模型只加载一次
- 合成后用 ffmpeg 套用与成片一致的 EQ 链，音色才对得上 demo_final.mp4
- 结果按文本+语速缓存为 mp3，重复播报直接命中 → 预生成就是提前把缓存填满

稳定性（P0）：
子进程会因显存不足、被外部 kill、模型异常而静默退出。旧实现里 `_reader` 会把
`{"err": "voice worker exited"}` 塞进队列，这条消息**没有人清**，于是下一个合成
请求在 0.5 秒内读到它、立刻失败、前端降级成浏览器朗读 —— 现象是「克隆得好慢」，
实际是「克隆直接挂了」。这里做四件事：
  1) 每次请求前 `_drain()` 清空通道，绝不读到上一轮的残留；
  2) `alive()` 判活，进程死了就重启再等 ready，而不是相信 ready 标记；
  3) 崩溃类错误自动重启并重试一次（超时/合成错误不重试，避免翻倍等待）；
  4) 看门狗线程只修正状态，不自动重启 —— 出片时音色本来就要让显存，乱重启会 OOM。
"""

from __future__ import annotations

import hashlib
import json
import os
import queue
import subprocess
import threading
import time
from pathlib import Path

# 与 run_demo.py 的 SOVITS_EQ_CHAIN 保持一致（成片就是这个音色）
EQ_CHAIN = (
    "highpass=f=90,"
    "equalizer=f=400:t=q:w=1.2:g=-1.2,"
    "equalizer=f=3200:t=q:w=1.5:g=2.2,"
    "equalizer=f=6500:t=q:w=1.6:g=0.4,"
    "acompressor=threshold=-18dB:ratio=2.5:attack=8:release=120:makeup=2,"
    "alimiter=limit=0.95,"
    "loudnorm=I=-17:TP=-1.5:LRA=8"
)

DEAD = "__worker_exited__"


class WorkerDown(RuntimeError):
    """子进程失联（可重启恢复）。与「这段文本合成失败」区分开。"""


def _env_root() -> Path:
    return Path(os.environ.get("DH_ROOT", Path(__file__).resolve().parent.parent / "dh-demo"))


class VoiceWorker:
    def __init__(self, cache_dir: Path):
        self.cache_dir = cache_dir
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.proc: subprocess.Popen | None = None
        self.q: queue.Queue = queue.Queue()
        self.op_lock = threading.Lock()
        self.start_lock = threading.Lock()
        self.ready = False
        self.error: str | None = None
        self.logs: list[str] = []
        self.last_latency = 0.0
        self.last_dur = 0.0
        self.restarts = 0
        self.requests = 0
        threading.Thread(target=self._watchdog, daemon=True).start()

    # ---------------- 路径 ----------------
    def paths(self) -> dict:
        root = _env_root()
        return {
            "root": root,
            "py": root / ".venv_gsv" / "Scripts" / "python.exe",
            "s1": root / "GPT-SoVITS" / "GPT_weights_v2" / "m01b-e15.ckpt",
            "s2": root / "GPT-SoVITS" / "SoVITS_weights_v2" / "m01b_e20_s620.pth",
            "ref": root / "m01-3.1" / "ext" / "voice" / "refer.wav",
            "ffmpeg": root / "bin" / "ffmpeg.exe",
        }

    def available(self) -> bool:
        p = self.paths()
        return all(p[k].exists() for k in ("py", "s1", "s2", "ref"))

    def missing(self) -> list[str]:
        p = self.paths()
        return [str(p[k]) for k in ("py", "s1", "s2", "ref") if not p[k].exists()]

    def info(self) -> dict:
        return {
            "engine": "gpt-sovits",
            "model": "m01b-e15 + m01b_e20_s620",
            "ref": "refer.wav",
            "available": self.available(),
            "ready": self.ready,
            "alive": self.alive(),
            "pid": self.proc.pid if self.proc and self.alive() else None,
            "error": self.error,
            "restarts": self.restarts,
            "requests": self.requests,
            "last_latency": round(self.last_latency, 2),
        }

    # ---------------- 缓存 ----------------
    def cache_path(self, text: str, speed: float = 1.0) -> Path:
        key = hashlib.md5(f"{text}|{float(speed)}".encode("utf-8")).hexdigest()
        return self.cache_dir / f"{key}.mp3"

    def cached(self, text: str, speed: float = 1.0) -> Path | None:
        p = self.cache_path(text, speed)
        try:
            if p.exists() and p.stat().st_size > 1024:
                return p
        except OSError:
            pass
        return None

    # ---------------- 进程 ----------------
    def alive(self) -> bool:
        return bool(self.proc) and self.proc.poll() is None

    def _reader(self, proc: subprocess.Popen):
        for line in proc.stdout:            # type: ignore[union-attr]
            line = line.rstrip("\n")
            if line.startswith("##JSON##"):
                try:
                    msg = json.loads(line[8:])
                except Exception:
                    continue
                if msg.get("ok") and msg.get("dur"):
                    self.last_dur = float(msg["dur"])
                self.q.put(msg)
            else:
                self.logs.append(line)
                del self.logs[:-40]
        # 只标记「通道结束」，不清 ready —— 由调用方判活后决定是否重启
        self.q.put({"ok": False, "err": DEAD})

    def _spawn(self):
        p = self.paths()
        cmd = [
            str(p["py"]), "-m", "tts_sovits", "--server",
            "--s1", str(p["s1"]), "--s2", str(p["s2"]),
        ]
        env = os.environ.copy()
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUTF8"] = "1"
        self.proc = subprocess.Popen(
            cmd,
            cwd=str(p["root"]),
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            env=env,
        )
        threading.Thread(target=self._reader, args=(self.proc,), daemon=True).start()

    def _drain(self) -> int:
        """清空通道：残留的 ready / err / 上一段的结果一律丢掉。"""
        n = 0
        while True:
            try:
                self.q.get_nowait()
                n += 1
            except queue.Empty:
                break
        return n

    def _hard_stop(self):
        proc = self.proc
        self.proc = None
        self.ready = False
        if proc and proc.poll() is None:
            try:
                proc.stdin.write(json.dumps({"op": "quit"}) + "\n")   # type: ignore[union-attr]
                proc.stdin.flush()                                   # type: ignore[union-attr]
            except Exception:
                pass
            try:
                proc.wait(timeout=2)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        # 进程已死时写管道会抛 OSError(22)，显式关掉 stdin，避免解释器退出时刷 ignored。
        # stdout 不能关：reader 线程还在迭代它。
        if proc and proc.stdin:
            try:
                if not proc.stdin.closed:
                    proc.stdin.close()
            except Exception:
                pass

    def _restart(self, timeout: float = 240) -> bool:
        self.restarts += 1
        self._hard_stop()
        self._drain()
        with self.start_lock:
            self._spawn()
        return self._wait_ready(timeout)

    def _wait_ready(self, timeout: float) -> bool:
        deadline = time.time() + timeout
        while time.time() < deadline:
            if not self.alive():
                self.error = "音色进程启动后立即退出"
                return False
            try:
                msg = self.q.get(timeout=min(2.0, max(0.1, deadline - time.time())))
            except queue.Empty:
                continue
            if msg.get("ready"):
                self.ready = True
                self.error = None
                return True
            if msg.get("err") == DEAD:
                self.error = "音色进程已退出"
                return False
            if msg.get("err"):
                self.error = msg["err"]
                return False
        self.error = "音色模型加载超时"
        return False

    def _ensure_ready(self, timeout: float = 240) -> bool:
        """调用方须持有 op_lock。"""
        if self.ready and self.alive():
            return True
        self.ready = False
        return self._restart(timeout)

    def warm(self, timeout: float = 240) -> bool:
        """预加载模型（首次约 30~60 秒）。"""
        with self.op_lock:
            return self._ensure_ready(timeout)

    def _watchdog(self):
        """只修正状态，不自动重启：出片阶段音色本来就该让出显存。"""
        while True:
            time.sleep(15)
            if self.proc is not None and not self.alive() and self.ready:
                self.ready = False
                self.error = self.error or "音色进程已退出（看门狗修正）"

    # ---------------- 合成 ----------------
    def _synth_once(self, text: str, speed: float, cache: Path, timeout: float) -> Path:
        if not self._ensure_ready(240):
            raise WorkerDown(self.error or "音色服务未就绪")

        self._drain()                      # 关键：绝不读到上一轮的残留消息
        p = self.paths()
        wav = self.cache_dir / (cache.stem + ".wav")
        req = {"text": text, "out": str(wav), "ref": str(p["ref"]), "speed": float(speed)}
        t0 = time.time()
        try:
            assert self.proc and self.proc.stdin
            self.proc.stdin.write(json.dumps(req, ensure_ascii=False) + "\n")
            self.proc.stdin.flush()
        except (BrokenPipeError, OSError, ValueError) as e:
            self.ready = False
            raise WorkerDown(f"音色进程写入失败：{e}")

        deadline = time.time() + timeout
        while time.time() < deadline:
            if not self.alive():
                self.ready = False
                raise WorkerDown("音色进程在合成中退出")
            try:
                msg = self.q.get(timeout=min(1.0, max(0.1, deadline - time.time())))
            except queue.Empty:
                continue
            if msg.get("ok"):
                self.last_latency = time.time() - t0
                self._to_mp3(wav, cache)
                self.requests += 1
                return cache
            if msg.get("err") == DEAD:
                self.ready = False
                raise WorkerDown("音色进程已退出")
            if msg.get("err"):
                raise RuntimeError(msg["err"])
        raise RuntimeError("音色合成超时")

    def synthesize(self, text: str, speed: float = 1.0, timeout: float = 120,
                   retry: bool = True) -> Path:
        cache = self.cache_path(text, speed)
        if cache.exists() and cache.stat().st_size > 1024:
            self.last_dur = 0.0
            return cache

        with self.op_lock:
            if cache.exists() and cache.stat().st_size > 1024:
                return cache
            try:
                return self._synth_once(text, speed, cache, timeout)
            except WorkerDown as e:
                if not retry:
                    raise
                print(f"[warn] 音色进程失联（{e}），重启后重试一次")
                self._restart(240)
                return self._synth_once(text, speed, cache, timeout)

    def _to_mp3(self, wav: Path, mp3: Path):
        p = self.paths()
        ff = p["ffmpeg"] if p["ffmpeg"].exists() else None
        if not ff:
            if wav.exists():
                wav.replace(mp3.with_suffix(".wav"))
            return
        subprocess.run(
            [str(ff), "-hide_banner", "-loglevel", "error", "-y",
             "-i", str(wav), "-af", EQ_CHAIN,
             "-ar", "24000", "-ac", "1", "-b:a", "64k", str(mp3)],
            check=True, timeout=60,
        )
        wav.unlink(missing_ok=True)

    def unload(self):
        """释放显存：口型推理前调用，避免 8GB 卡上两个模型打架。"""
        with self.op_lock:
            self._hard_stop()
            self.error = None

    def stop(self):
        self._hard_stop()

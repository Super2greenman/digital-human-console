#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
云动 · 数字人直播控制台 —— 本地后端（零依赖，只用标准库）

职责：
  1. 托管前端静态文件（index.html / styles.css / app.js / assets）
  2. 提供最小可用 API：健康检查、知识库检索、合规审核、开播会话、可选 TTS

用法：
    python server.py                  # 默认 127.0.0.1:8765，自动打开浏览器
    python server.py --port 9000      # 指定端口
    python server.py --no-browser     # 不自动开浏览器
    python server.py --host 0.0.0.0   # 局域网可访问（手机同网段预览）

可选：装了 edge-tts 就能返回真实语音（否则前端自动降级为浏览器朗读）
    pip install edge-tts
"""

from __future__ import annotations

import argparse
import atexit
import hashlib
import json
import mimetypes
import os
import queue
import re
import subprocess
import sys
import threading
import time
import uuid
import webbrowser
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, unquote, parse_qs

BASE = Path(__file__).resolve().parent
DATA = BASE / "data"
CACHE = DATA / ".tts_cache"
CLIPS = DATA / "clips"
DH_ROOT = Path(os.environ.get("DH_DEMO", Path(__file__).resolve().parent.parent / "dh-demo"))
WORK_DIR = DH_ROOT / "temp" / "dhconsole"   # 不能带空格：MuseTalk 内部拼 ffmpeg 命令
VERSION = "1.1.0"
MAX_BODY = 256 * 1024

# ---------------------------------------------------------------- 数据加载

def load_json(path: Path, default):
    try:
        with open(path, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception as e:
        print(f"[warn] 读取 {path.name} 失败：{e}")
        return default


KB = load_json(DATA / "kb.json", [])

# 合规词表与清洗逻辑和 pregen.py 共用一份，保证「预生成」与「在线合成」的文本一致
from tts_common import BANNED, audit_text, tts_text  # noqa: E402

DOCS = [
    {"name": "商品详情.md", "size": "4.2 KB", "chunks": 9},
    {"name": "发货与物流.md", "size": "2.1 KB", "chunks": 5},
    {"name": "售后政策.md", "size": "2.8 KB", "chunks": 6},
    {"name": "合规说明.md", "size": "3.4 KB", "chunks": 6},
]

# 单场直播会话（内存态，重启即清空）
SESSION: dict = {
    "live": False,
    "id": None,
    "platforms": [],
    "started_at": None,
    "stream_url": None,
}

try:  # 可选依赖
    import edge_tts  # type: ignore

    HAS_EDGE_TTS = True
except Exception:
    HAS_EDGE_TTS = False

# 克隆音色（GPT-SoVITS，本地推理）
try:
    from voice_worker import VoiceWorker

    VOICE = VoiceWorker(DATA / ".voice_cache")
    HAS_VOICE_WORKER = True
except Exception as e:  # pragma: no cover
    print(f"[warn] 克隆音色模块不可用：{e}")
    VOICE = None  # type: ignore
    HAS_VOICE_WORKER = False


# ---------------------------------------------------------------- 口型生成

class MuseService:
    """常驻 MuseTalk 子进程：模型只加载一次。"""

    def __init__(self):
        self.proc = None
        self.q: queue.Queue = queue.Queue()
        self.lock = threading.Lock()
        self.ready = False
        self.error = None
        self.start_lock = threading.Lock()

    def paths(self):
        return {
            "py": DH_ROOT / ".venv_muse" / "Scripts" / "python.exe",
            "script": Path(__file__).resolve().parent / "muse_service.py",
            "cwd": DH_ROOT / "MuseTalk-main",
        }

    def available(self):
        p = self.paths()
        return all(p[k].exists() for k in ("py", "script", "cwd"))

    def info(self):
        return {"available": self.available(), "ready": self.ready, "error": self.error}

    def _reader(self, proc):
        for line in proc.stdout:
            line = line.rstrip("\n")
            if line.startswith("##JSON##"):
                try:
                    self.q.put(json.loads(line[8:]))
                except Exception:
                    pass
            elif line.strip():
                print(f"  [muse] {line.strip()}", flush=True)
        self.q.put({"ok": False, "error": "muse 进程退出"})

    def _spawn(self):
        p = self.paths()
        env = os.environ.copy()
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUTF8"] = "1"
        self.proc = subprocess.Popen(
            [str(p["py"]), str(p["script"])],
            cwd=str(p["cwd"]), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, text=True, encoding="utf-8",
            errors="replace", bufsize=1, env=env,
        )
        threading.Thread(target=self._reader, args=(self.proc,), daemon=True).start()

    def ensure_ready(self, timeout=180):
        with self.start_lock:
            if self.proc and self.proc.poll() is None and self.ready:
                return True
            if not (self.proc and self.proc.poll() is None):
                self._spawn()
                self.ready = False
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                msg = self.q.get(timeout=1.0)
            except queue.Empty:
                continue
            if msg.get("ready"):
                self.ready = True
                return True
        self.error = "口型服务加载超时"
        return False

    def render(self, wav: Path, out: Path, timeout=600):
        with self.lock:
            if not self.ensure_ready():
                raise RuntimeError(self.error or "口型服务不可用")
            assert self.proc and self.proc.stdin
            self.proc.stdin.write(json.dumps({"wav": str(wav), "out": str(out)}) + "\n")
            self.proc.stdin.flush()
            deadline = time.time() + timeout
            while time.time() < deadline:
                try:
                    msg = self.q.get(timeout=2.0)
                except queue.Empty:
                    continue
                if msg.get("ok"):
                    return msg
                if msg.get("error"):
                    raise RuntimeError(msg["error"])
            raise RuntimeError("口型推理超时")

    def stop(self):
        if self.proc and self.proc.poll() is None:
            try:
                self.proc.stdin.write('{"op": "quit"}\n')
                self.proc.stdin.flush()
                self.proc.wait(timeout=5)
            except Exception:
                self.proc.kill()


MUSE = MuseService()
JOBS: dict = {}
JOB_Q: queue.Queue = queue.Queue()
JOBS_LOCK = threading.Lock()


def _probe_duration(path: Path) -> float:
    try:
        info = subprocess.run(
            [str(DH_ROOT / "bin" / "ffmpeg.exe"), "-i", str(path)],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
        ).stderr
        m = re.search(r"Duration: (\d+):(\d+):(\d+\.?\d*)", info)
        if m:
            return round(int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)), 2)
    except Exception:
        pass
    return 0.0


def _ffmpeg_to_wav(src: Path, dst: Path):
    ff = DH_ROOT / "bin" / "ffmpeg.exe"
    subprocess.run([str(ff), "-y", "-v", "error", "-i", str(src),
                    "-ar", "24000", "-ac", "1", str(dst)], check=True, timeout=60)


def _set_job(jid, **kw):
    with JOBS_LOCK:
        if jid in JOBS:
            JOBS[jid].update(kw)


def _pregen_running() -> bool:
    try:
        import pregen
        return bool(pregen.PREGEN.get("running"))
    except Exception:
        return False


def _avatar_worker_loop():
    while True:
        jid = JOB_Q.get()
        if jid is None:
            return
        job = JOBS.get(jid)
        if not job:
            continue
        t0 = time.time()
        text = job["text"]
        key = hashlib.md5(f"{text}|{AVATAR_ID}".encode("utf-8")).hexdigest()[:16]
        final = CLIPS / f"{key}.mp4"
        try:
            _set_job(jid, status="running", stage="语音合成", progress=5)
            if final.exists() and final.stat().st_size > 10000:
                _set_job(jid, status="done", stage="命中缓存", progress=100,
                         url=f"/data/clips/{final.name}",
                         duration=_probe_duration(final),
                         elapsed=round(time.time() - t0, 1))
                continue

            CLIPS.mkdir(parents=True, exist_ok=True)
            WORK_DIR.mkdir(parents=True, exist_ok=True)
            mp3 = VOICE.synthesize(tts_text(text), 1.0)
            wav = WORK_DIR / f"{jid}.wav"
            _ffmpeg_to_wav(mp3, wav)

            # 8GB 显存放不下「音色 + 口型」两个模型。直播/预生成期间优先保音色：
            # 一旦 unload，下次播报要等 30~60 秒冷启动，段间就是一大段空白。
            # 所以先带着音色跑口型，真 OOM 了再卸下重试一次。
            keep_voice = bool(SESSION.get("live")) or _pregen_running()
            if not keep_voice and VOICE:
                VOICE.unload()
            _set_job(jid, stage="口型推理", progress=25)

            raw = WORK_DIR / f"{jid}_raw.mp4"
            try:
                MUSE.render(wav, raw, timeout=900)
            except Exception as e:
                if not keep_voice or not VOICE:
                    raise
                print(f"[warn] 口型推理与音色争显存失败（{e}），卸下音色后重试")
                VOICE.unload()
                MUSE.render(wav, raw, timeout=900)
            _set_job(jid, stage="画面合成", progress=85)

            py = DH_ROOT / ".venv" / "Scripts" / "python.exe"
            comp = Path(__file__).resolve().parent / "compose_worker.py"
            work = WORK_DIR / jid
            r = subprocess.run(
                [str(py), str(comp), "--raw", str(raw), "--wav", str(wav),
                 "--text", text, "--out", str(final), "--work", str(work)],
                capture_output=True, text=True, encoding="utf-8", errors="replace",
                timeout=300,
            )
            if r.returncode != 0 or not final.exists():
                raise RuntimeError((r.stderr or r.stdout or "合成失败")[-400:])

            info = subprocess.run(
                [str(DH_ROOT / "bin" / "ffmpeg.exe"), "-i", str(final)],
                capture_output=True, text=True, encoding="utf-8", errors="replace",
            ).stderr
            dur = 0.0
            m = re.search(r"Duration: (\d+):(\d+):(\d+\.?\d*)", info)
            if m:
                dur = int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))
            _set_job(jid, status="done", stage="就绪", progress=100,
                     url=f"/data/clips/{final.name}", duration=round(dur, 2),
                     elapsed=round(time.time() - t0, 1))
        except Exception as e:
            _set_job(jid, status="error", stage="失败", error=str(e)[-300:],
                     elapsed=round(time.time() - t0, 1))
        finally:
            JOB_Q.task_done()
            # 后台把音色热回来，避免下一次播报等 20 秒
            if VOICE and VOICE.available() and not VOICE.ready:
                threading.Thread(target=VOICE.warm, kwargs={"timeout": 240}, daemon=True).start()


AVATAR_ID = "m01-3.1"
threading.Thread(target=_avatar_worker_loop, daemon=True).start()


# ---------------------------------------------------------------- 业务逻辑

def _norm(s: str) -> str:
    return (s or "").strip().lower()


def kb_search(query: str, top_k: int = 3):
    """极简检索：关键词命中 + 片段相似度，返回 Top-K 与置信度。"""
    q = _norm(query)
    if not q:
        return []

    scored = []
    for item in KB:
        hit = 0
        detail = []
        for kw in item["keywords"]:
            k = _norm(kw)
            if k and (k in q or (len(q) >= 2 and q in k)):
                hit += 2 if len(k) >= 2 else 1
                detail.append(kw)
        # 问题里出现文档词也算弱命中
        if item["doc"].split(".")[0] in q:
            hit += 3
        if hit:
            scored.append((hit, item, detail))

    if not scored:
        return []

    best = max(s[0] for s in scored)
    scored.sort(key=lambda x: -x[0])
    out = []
    for hit, item, detail in scored[:top_k]:
        conf = 0.60 + 0.38 * (hit / (best + 1.5))
        out.append(
            {
                "id": item["id"],
                "doc": item["doc"],
                "snippet": item["snippet"],
                "answer": item["answer"],
                "score": round(min(conf, 0.98), 4),
                "matched": detail[:4],
            }
        )
    return out


def edge_tts_sync(text: str, rate_pct: int = 0) -> bytes | None:
    """用 edge-tts 合成 mp3；未安装或失败返回 None。"""
    if not HAS_EDGE_TTS:
        return None
    CACHE.mkdir(parents=True, exist_ok=True)
    key = hashlib.md5(f"{text}|{rate_pct}".encode("utf-8")).hexdigest()
    mp3 = CACHE / f"{key}.mp3"
    if mp3.exists() and mp3.stat().st_size > 512:
        return mp3.read_bytes()

    import asyncio

    rate = f"{rate_pct:+d}%"
    voice = "zh-CN-XiaoxiaoNeural"

    async def run():
        comm = edge_tts.Communicate(text, voice, rate=rate, volume="+0%")
        await comm.save(str(mp3))

    try:
        asyncio.run(run())
        return mp3.read_bytes() if mp3.exists() else None
    except Exception as e:
        print(f"[warn] edge-tts 合成失败：{e}")
        return None


# ---------------------------------------------------------------- HTTP

class Handler(SimpleHTTPRequestHandler):
    server_version = f"DHConsole/{VERSION}"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE), **kwargs)

    # ---------------- 工具 ----------------
    def _json(self, obj, code: int = 200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _bytes(self, data: bytes, ctype: str, code: int = 200):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _body(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            return {}
        if length > MAX_BODY:
            raise ValueError("body too large")
        raw = self.rfile.read(length)
        try:
            return json.loads(raw.decode("utf-8"))
        except Exception:
            return {}

    def end_headers(self):
        # 开发期全部禁用缓存：改脚本后刷新即生效，避免浏览器拿旧 app.js
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, fmt, *args):
        if self.path.startswith("/api/"):
            print(f"  [api] {self.command} {self.path} -> {args[1] if len(args) > 1 else ''}")

    # ---------------- 路由 ----------------
    def do_GET(self):
        path = unquote(urlparse(self.path).path)
        if path == "/api/health":
            return self._json(
                {
                    "ok": True,
                    "app": "dh-console",
                    "version": VERSION,
                    "python": sys.version.split()[0],
                    "tts": "sovits" if (VOICE and VOICE.available()) else ("edge-tts" if HAS_EDGE_TTS else "browser"),
                    "voice": VOICE.info() if VOICE else {"available": False},
                    "engine": "mock",
                    "avatar": {"engine": "musetalk-v15", "available": MUSE.available(), "ready": MUSE.ready},
                    "kb_entries": len(KB),
                    "server_time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                }
            )
        if path == "/api/avatar/status":
            return self._json({"ok": True, **MUSE.info()})
        if path == "/api/avatar/jobs":
            with JOBS_LOCK:
                items = sorted(JOBS.values(), key=lambda j: j["created"], reverse=True)[:20]
            return self._json({"ok": True, "jobs": items})
        if path.startswith("/api/avatar/job/"):
            jid = path.rsplit("/", 1)[-1]
            job = JOBS.get(jid)
            if not job:
                return self._json({"ok": False, "error": "job 不存在"}, 404)
            return self._json({"ok": True, **job})
        if path == "/api/tts/status":
            if not VOICE:
                return self._json({"ok": True, "engine": "browser", "available": False, "ready": False})
            return self._json({"ok": True, **VOICE.info()})
        if path == "/api/tts/pregen/status":
            try:
                import pregen
                return self._json({"ok": True, **pregen.PREGEN})
            except Exception as e:
                return self._json({"ok": False, "error": str(e)}, 500)
        if path == "/api/tts/coverage":
            qs = parse_qs(urlparse(self.path).query)
            prod = (qs.get("product") or [None])[0]
            try:
                import pregen
                return self._json(pregen.coverage(VOICE, prod))
            except Exception as e:
                return self._json({"ok": False, "error": str(e)}, 500)
        if path == "/api/kb/docs":
            return self._json({"docs": DOCS, "total_chunks": sum(d["chunks"] for d in DOCS)})
        if path == "/api/live":
            return self._json(SESSION)
        if path == "/api/config":
            return self._json(
                {
                    "platforms": ["douyin", "shipinhao", "xhs", "kuaishou", "taobao", "jd", "pdd", "meituan", "baidu"],
                    "banned": [b[0] for b in BANNED],
                }
            )
        if path == "/api/":
            return self._json({"ok": True, "endpoints": ["/api/health", "/api/kb/search", "/api/audit", "/api/live"]})
        if path == "/":
            self.path = "/index.html"
        return super().do_GET()

    def do_POST(self):
        path = unquote(urlparse(self.path).path)
        try:
            body = self._body()
        except ValueError as e:
            return self._json({"ok": False, "error": str(e)}, 413)

        if path == "/api/kb/search":
            q = str(body.get("q") or "")
            hits = kb_search(q, int(body.get("top_k") or 3))
            return self._json({"ok": True, "query": q, "hits": hits})

        if path == "/api/audit":
            text = str(body.get("text") or "")
            clean, hits = audit_text(text)
            return self._json({"ok": True, "clean": clean, "hits": hits})

        if path == "/api/avatar/generate":
            text = str(body.get("text") or "").strip()
            if not text:
                return self._json({"ok": False, "error": "text 不能为空"}, 400)
            if len(text) > 400:
                return self._json({"ok": False, "error": "单段文案请控制在 400 字以内"}, 400)
            jid = uuid.uuid4().hex[:10]
            job = {
                "id": jid, "text": text, "status": "queued", "stage": "排队中",
                "progress": 0, "url": None, "error": None, "duration": None,
                "created": time.time(), "elapsed": None,
            }
            with JOBS_LOCK:
                JOBS[jid] = job
                # 只保留最近 30 条
                for k in list(JOBS.keys())[:-30]:
                    JOBS.pop(k, None)
            JOB_Q.put(jid)
            return self._json({"ok": True, "id": jid, "status": "queued"})

        if path == "/api/live/start":
            platforms = body.get("platforms") or []
            if not platforms:
                return self._json({"ok": False, "error": "至少选择一个开播平台"}, 400)
            sid = uuid.uuid4().hex[:8]
            SESSION.update(
                live=True,
                id=sid,
                platforms=platforms,
                started_at=time.time(),
                stream_url=f"rtmp://127.0.0.1:19350/live/{sid}",
            )
            return self._json({"ok": True, **SESSION})

        if path == "/api/live/stop":
            SESSION.update(live=False, id=None, platforms=[], started_at=None, stream_url=None)
            return self._json({"ok": True, **SESSION})

        if path == "/api/tts/pregen":
            if not VOICE or not VOICE.available():
                return self._json({"ok": False, "error": "克隆音色不可用"}, 400)
            import pregen
            if pregen.PREGEN.get("running"):
                return self._json({"ok": True, "started": False, "already": True,
                                   "state": dict(pregen.PREGEN)})
            prod = body.get("product")
            force = bool(body.get("force"))

            def _run():
                try:
                    pregen.run_pregen(VOICE, prod, force=force,
                                      log=lambda *a: print("[pregen]", *a))
                except Exception as e:
                    print(f"[pregen] 失败：{e}")

            threading.Thread(target=_run, daemon=True).start()
            return self._json({"ok": True, "started": True})

        if path == "/api/tts":
            text = tts_text(str(body.get("text") or "").strip())
            if not text:
                return self._json({"ok": False, "error": "text 不能为空"}, 400)
            speed = float(body.get("speed") or 1.0)
            # 1) 本地克隆音色（与 demo_final.mp4 同一套 m01b 权重）
            if VOICE and VOICE.available():
                try:
                    mp3 = VOICE.synthesize(text, speed)
                    ctype = "audio/mpeg" if mp3.suffix == ".mp3" else "audio/wav"
                    return self._bytes(mp3.read_bytes(), ctype)
                except Exception as e:
                    print(f"[warn] 克隆音色合成失败：{e}")
                    if not HAS_EDGE_TTS:
                        return self._json(
                            {"ok": False, "error": f"克隆音色失败：{e}", "hint": "检查 dh-demo 的 .venv_gsv 与显存"},
                            502,
                        )
            # 2) edge-tts 兜底
            if not HAS_EDGE_TTS:
                return self._json(
                    {
                        "ok": False,
                        "error": "edge-tts 未安装，前端将使用浏览器朗读",
                        "hint": "pip install edge-tts",
                    },
                    501,
                )
            rate = int(body.get("rate") or 0)
            audio = edge_tts_sync(text, rate)
            if not audio:
                return self._json({"ok": False, "error": "合成失败"}, 502)
            return self._bytes(audio, "audio/mpeg")

        return self._json({"ok": False, "error": "unknown endpoint"}, 404)

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()


def _warm_voice():
    if not VOICE:
        return
    t0 = time.time()
    ok = VOICE.warm()
    if ok:
        print(f"  音色    m01b 克隆音色已就绪（{time.time() - t0:.1f}s）")
    else:
        print(f"  音色    预热门失败：{VOICE.error}")


def main():
    ap = argparse.ArgumentParser(description="数字人直播控制台 · 本地服务")
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--no-browser", action="store_true")
    ap.add_argument("--no-voice", action="store_true", help="不预热克隆音色（省显存）")
    args = ap.parse_args()

    mimetypes.add_type("video/mp4", ".mp4")
    mimetypes.add_type("text/javascript", ".js")

    url = f"http://{'127.0.0.1' if args.host in ('0.0.0.0', '') else args.host}:{args.port}/index.html"

    try:
        httpd = ThreadingHTTPServer((args.host, args.port), Handler)
    except OSError as e:
        print(f"\n[启动失败] 端口 {args.port} 可能已被占用：{e}")
        print(f"换一个端口试试：python server.py --port {args.port + 1}\n")
        sys.exit(1)

    httpd.daemon_threads = True
    print("=" * 62)
    print("  云动 · 数字人直播控制台   local backend %s" % VERSION)
    print("=" * 62)
    print(f"  页面    {url}")
    print(f"  接口    {url.replace('/index.html', '/api/health')}")
    print(f"  知识库  {len(KB)} 条 · TTS: {'edge-tts' if HAS_EDGE_TTS else '浏览器朗读（未装 edge-tts）'}")
    print(f"  目录    {BASE}")
    print("  停止    Ctrl + C")
    print("=" * 62)

    if VOICE and VOICE.available() and not args.no_voice:
        print("  音色    m01b 克隆音色预热中（首次约 30~60 秒）…")
        threading.Thread(target=_warm_voice, daemon=True).start()
        atexit.register(VOICE.stop)
    elif VOICE:
        print(f"  音色    克隆音色不可用，缺失：{', '.join(VOICE.missing())}")

    atexit.register(MUSE.stop)

    if not args.no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()

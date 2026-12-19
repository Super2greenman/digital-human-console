# -*- coding: utf-8 -*-
"""常驻 MuseTalk 服务：模型与形象只加载一次，之后每句只做推理。

为什么不用 scripts/inference.py：它是"一次进程一个任务"，每次都要重新加载
3.2G UNet + VAE + Whisper，单句固定开销约 75 秒。常驻后这部分只付一次。

启动（必须用 dh-demo 的 muse 环境，cwd 无所谓）：
    ../dh-demo/.venv_muse/Scripts/python.exe muse_service.py

协议：stdin 逐行 JSON
    {"wav": "...", "out": "...", "avatar": "..."}   -> 生成无字幕的口型原片
    回一行 JSON {"ok": true, "out": "...", "frames": 250, "infer_s": 9.8}
    {"op": "quit"} 退出
"""

import json
import os
import pickle
import subprocess
import sys
import time
from pathlib import Path

DH = Path(os.environ.get("DH_DEMO", Path(__file__).resolve().parent.parent / "dh-demo"))
MUSE = DH / "MuseTalk-main"
WORK = DH / "temp" / "dhconsole"
CACHE = WORK / "avatar_cache"

os.chdir(MUSE)
sys.path.insert(0, str(MUSE))
sys.path.insert(0, str(MUSE / "GPT_SoVITS"))

FFMPEG = str(DH / "bin" / "ffmpeg.exe")
FPS = 25
BATCH = 4
EXTRA_MARGIN = 10
VERSION = "v15"
PARSING = "jaw"

_state = {}


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def ffmpeg(args):
    subprocess.run([FFMPEG, "-y", "-v", "error"] + args, check=True)


def build_engine():
    import torch
    from musetalk.utils.utils import load_all_model
    from musetalk.utils.audio_processor import AudioProcessor
    from musetalk.utils.face_parsing import FaceParsing
    from transformers import WhisperModel

    device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
    log(f"[muse] device={device}")
    t0 = time.time()
    vae, unet, pe = load_all_model(
        unet_model_path=str(MUSE / "models/musetalkV15/unet.pth"),
        vae_type="sd-vae",
        unet_config=str(MUSE / "models/musetalkV15/musetalk.json"),
        device=device,
    )
    pe = pe.half().to(device)
    vae.vae = vae.vae.half().to(device)
    unet.model = unet.model.half().to(device)
    timesteps = torch.tensor([0], device=device)

    audio_processor = AudioProcessor(feature_extractor_path=str(MUSE / "models/whisper"))
    whisper = WhisperModel.from_pretrained(str(MUSE / "models/whisper"))
    whisper = whisper.to(device=device, dtype=unet.model.dtype).eval()
    whisper.requires_grad_(False)

    fp = FaceParsing(left_cheek_width=90, right_cheek_width=90)
    log(f"[muse] 模型加载完成 {time.time() - t0:.1f}s")
    _state.update(device=device, vae=vae, unet=unet, pe=pe, timesteps=timesteps,
                  audio_processor=audio_processor, whisper=whisper, fp=fp)
    return _state


def prepare_avatar(video: Path):
    """解码帧 + 关键点 + VAE latents，只做一次。"""
    key = video.stem
    if _state.get("avatar_key") == key:
        return _state["avatar"]

    import cv2
    import numpy as np
    import torch
    from musetalk.utils.preprocessing import read_imgs, coord_placeholder

    t0 = time.time()
    frame_dir = CACHE / key / "frames"
    frame_dir.mkdir(parents=True, exist_ok=True)
    if not any(frame_dir.glob("*.png")):
        ffmpeg(["-i", str(video), "-start_number", "0", str(frame_dir / "%08d.png")])

    imgs = sorted(frame_dir.glob("*.png"))
    frames = read_imgs([str(p) for p in imgs])

    pkl = DH / "temp" / f"{key}.pkl"
    if pkl.exists():
        with open(pkl, "rb") as f:
            coords = pickle.load(f)
    else:
        raise RuntimeError(f"缺少关键点缓存：{pkl}")

    vae = _state["vae"]
    latents = []
    for bbox, frame in zip(coords, frames):
        if bbox == coord_placeholder:
            continue
        x1, y1, x2, y2 = bbox
        y2 = min(y2 + EXTRA_MARGIN, frame.shape[0])
        crop = frame[y1:y2, x1:x2]
        crop = cv2.resize(crop, (256, 256), interpolation=cv2.INTER_LANCZOS4)
        latents.append(vae.get_latents_for_unet(crop))

    frames += frames[::-1]
    coords = coords + coords[::-1]
    latents = latents + latents[::-1]

    av = {"frames": frames, "coords": coords, "latents": latents}
    _state["avatar_key"] = key
    _state["avatar"] = av
    log(f"[muse] 形象预处理完成 {time.time() - t0:.1f}s，{len(frames)} 帧")
    return av


def render(wav: str, out: str, avatar: str):
    import cv2
    import numpy as np
    import torch
    from musetalk.utils.utils import datagen
    from musetalk.utils.blending import get_image
    from musetalk.utils.preprocessing import coord_placeholder

    t0 = time.time()
    if "unet" not in _state:
        build_engine()
    av = prepare_avatar(Path(avatar))
    t_prep = time.time() - t0

    audio_processor = _state["audio_processor"]
    whisper = _state["whisper"]
    device, vae, unet, pe, ts = (_state["device"], _state["vae"], _state["unet"],
                                 _state["pe"], _state["timesteps"])

    feats, lib_len = audio_processor.get_audio_feature(wav)
    chunks = audio_processor.get_whisper_chunk(
        feats, device, unet.model.dtype, whisper, lib_len, fps=FPS,
        audio_padding_length_left=2, audio_padding_length_right=2,
    )

    t_feat = time.time() - t0
    gen = datagen(chunks, av["latents"], batch_size=BATCH, delay_frame=0, device=device)
    frames_out = []
    total = int(np.ceil(len(chunks) / BATCH))
    for i, (wav_batch, lat_batch) in enumerate(gen):
        audio_feat = pe(wav_batch)
        lat_batch = lat_batch.to(dtype=unet.model.dtype)
        pred = unet.model(lat_batch, ts, encoder_hidden_states=audio_feat).sample
        recon = vae.decode_latents(pred)
        frames_out.extend(recon)
        if i % 10 == 0:
            log(f"[muse] {i}/{total}")

    t_unet = time.time() - t0
    # 固定帧目录：只覆盖写，不删目录（避免触发文件保护），用 -frames:v 限制长度
    png_dir = WORK / "frames"
    png_dir.mkdir(parents=True, exist_ok=True)

    fp = _state["fp"]
    cycle = len(av["frames"])
    for i, res in enumerate(frames_out):
        bbox = av["coords"][i % cycle]
        if bbox == coord_placeholder:
            continue
        ori = av["frames"][i % cycle]
        x1, y1, x2, y2 = bbox
        y2 = min(y2 + EXTRA_MARGIN, ori.shape[0])
        try:
            res = cv2.resize(res.astype(np.uint8), (x2 - x1, y2 - y1))
        except Exception:
            continue
        merged = get_image(ori, res, [x1, y1, x2, y2], mode=PARSING, fp=fp)
        cv2.imwrite(str(png_dir / f"{i:08d}.png"), merged)

    t_blend = time.time() - t0
    tmp_video = WORK / "silent.mp4"
    ffmpeg(["-r", str(FPS), "-f", "image2", "-i", str(png_dir / "%08d.png"),
            "-frames:v", str(len(frames_out)),
            "-vcodec", "libx264", "-vf", "format=yuv420p", "-crf", "18", str(tmp_video)])
    ffmpeg(["-i", str(Path(wav).resolve()), "-i", str(tmp_video),
            "-c:v", "copy", "-c:a", "aac", "-b:a", "128k", "-shortest", str(out)])

    log(f"[muse] prep={t_prep:.1f}s feat={t_feat:.1f}s unet={t_unet:.1f}s blend={t_blend:.1f}s total={time.time()-t0:.1f}s")
    return {"ok": True, "out": str(out), "frames": len(frames_out),
            "infer_s": round(time.time() - t0, 2),
            "phases": {"prep": round(t_prep,1), "feat": round(t_feat,1),
                       "unet": round(t_unet,1), "blend": round(t_blend,1)}}


def main():
    build_engine()
    print("##JSON##" + json.dumps({"ready": True}), flush=True)
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            if req.get("op") == "quit":
                break
            res = render(req["wav"], req["out"],
                         req.get("avatar") or str(DH / "assets" / "muse_m01.mp4"))
        except Exception as e:
            import traceback
            traceback.print_exc()
            res = {"ok": False, "error": f"{type(e).__name__}: {e}"}
        print("##JSON##" + json.dumps(res, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()

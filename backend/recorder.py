"""Smart Recording Studio: our own FFmpeg recorder (no OBS needed)."""
import os, re, time, shutil, subprocess
from pathlib import Path
from fastapi import APIRouter, HTTPException
from util import get_setting, DATA, NOWIN

router = APIRouter(prefix="/api/rec")
PROFILES = {"Lightweight": (1280, 720, 30, "3M"), "Balanced": (1600, 900, 30, "5M"),
            "Quality": (1920, 1080, 30, "8M"), "High": (1920, 1080, 60, "12M")}
ENC = [("h264_qsv", "Intel Quick Sync"), ("h264_nvenc", "NVIDIA NVENC"), ("h264_amf", "AMD AMF"), ("libx264", "CPU (x264)")]
LOG = DATA / "ffmpeg_rec.log"
state = {"proc": None, "file": None, "start": 0, "profile": None, "enc": None}
_enc = None

def ffmpeg():
    p = shutil.which("ffmpeg")
    if p:
        return p
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()

def run(cmd, t=25):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=t, creationflags=NOWIN, errors="ignore")

def outdir(sub=None):
    d = Path(get_setting("rec_dir") or (Path.home() / "Videos" / "GAMEHUBX"))
    if sub:
        d = d / sub
    d.mkdir(parents=True, exist_ok=True)
    return d

def probe():
    """Short encoder test: only encoders that really work on this PC are listed."""
    global _enc
    if _enc is None:
        ff = ffmpeg()
        listing = run([ff, "-hide_banner", "-encoders"]).stdout
        _enc = []
        for code, label in ENC:
            if code in listing:
                r = run([ff, "-v", "error", "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30", "-t", "1", "-c:v", code, "-f", "null", "-"])
                if r.returncode == 0:
                    _enc.append({"code": code, "label": label})
    return _enc

def best():
    have = [e["code"] for e in (_enc if _enc is not None else probe())]
    for c in ("h264_qsv", "h264_nvenc", "h264_amf"):
        if c in have:
            return c
    return "libx264"

def venc(code, br, fast=False):
    if code == "h264_qsv":
        return ["-c:v", "h264_qsv", "-preset", "veryfast", "-b:v", br]
    if code == "h264_nvenc":
        return ["-c:v", "h264_nvenc", "-preset", "p4", "-b:v", br]
    if code == "h264_amf":
        return ["-c:v", "h264_amf", "-b:v", br]
    return ["-c:v", "libx264", "-preset", "ultrafast" if fast else "veryfast", "-b:v", br, "-pix_fmt", "yuv420p"]

def audio_devices():
    out = run([ffmpeg(), "-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"]).stderr
    return re.findall(r'"([^"]+)"\s+\(audio\)', out)

def tail():
    try:
        data = LOG.read_bytes()[-700:].decode("latin1")
    except OSError:
        return {"fps": None, "dropped": 0, "last": ""}
    fps, drop = re.findall(r"fps=\s*([\d.]+)", data), re.findall(r"drop=\s*(\d+)", data)
    return {"fps": float(fps[-1]) if fps else None, "dropped": int(drop[-1]) if drop else 0, "last": data.strip().splitlines()[-1][:160] if data.strip() else ""}

def status():
    p = state["proc"]
    running = bool(p and p.poll() is None)
    f = state["file"]
    size = Path(f).stat().st_size if f and Path(f).exists() else 0
    t = tail()
    return {"running": running, "file": f, "profile": state["profile"], "encoder": state["enc"],
            "elapsed": int(time.time() - state["start"]) if running else 0, "size_mb": round(size / 2**20, 1),
            "free_gb": round(shutil.disk_usage(outdir()).free / 2**30, 1), "fps": t["fps"], "dropped": t["dropped"],
            "error": (t["last"] if (p and not running and p.returncode not in (0, None)) else "")}

@router.get("/info")
def info():
    try:
        return {"encoders": probe(), "best": best(), "audio": audio_devices(), "profiles": {k: list(v[:3]) for k, v in PROFILES.items()}, "dir": str(outdir())}
    except Exception as e:
        raise HTTPException(500, "FFmpeg problem: %s" % e)

@router.get("/status")
def get_status():
    return status()

@router.post("/start")
def start(d: dict):
    if status()["running"]:
        raise HTTPException(400, "Already recording")
    prof = d.get("profile") if d.get("profile") in PROFILES else "Balanced"
    w, h, fps, br = PROFILES[prof]
    enc = d.get("encoder") or best()
    name = re.sub(r"[^\w\- ]", "", d.get("game") or "Capture").strip().replace(" ", "_") or "Capture"
    f = outdir() / ("%s_%s.mp4" % (name, time.strftime("%Y%m%d_%H%M%S")))
    cmd = [ffmpeg(), "-y", "-f", "gdigrab", "-framerate", str(fps), "-draw_mouse", "1", "-i", "desktop"]
    if d.get("audio"):
        cmd += ["-f", "dshow", "-i", "audio=" + d["audio"]]
    cmd += ["-vf", "scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2,format=yuv420p" % (w, h, w, h)]
    cmd += venc(enc, br, True)
    if d.get("audio"):
        cmd += ["-c:a", "aac", "-b:a", "160k"]
    cmd += ["-movflags", "+frag_keyframe+empty_moov+default_base_moof", str(f)]
    log = open(LOG, "wb")
    try:
        state["proc"] = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=log, creationflags=NOWIN)
    except OSError as e:
        raise HTTPException(500, "Could not start FFmpeg: %s" % e)
    state.update(file=str(f), start=time.time(), profile=prof, enc=enc)
    return status()

@router.post("/stop")
def stop():
    p = state["proc"]
    if p and p.poll() is None:
        try:
            p.stdin.write(b"q")
            p.stdin.flush()
            p.wait(timeout=15)
        except Exception:
            p.terminate()
    return status()

def _list(base, kind):
    out = []
    if base.exists():
        for f in base.iterdir():
            if f.is_file() and f.suffix.lower() in (".mp4", ".mkv"):
                s = f.stat()
                out.append({"name": f.name, "path": str(f), "kind": kind, "size_mb": round(s.st_size / 2**20, 1), "mtime": s.st_mtime})
    return out

@router.get("/list")
def list_files():
    items = _list(outdir(), "recording") + _list(outdir("Clips"), "clip") + _list(outdir("Imported"), "import")
    return sorted(items, key=lambda x: -x["mtime"])[:60]

@router.post("/open")
def open_folder(d: dict):
    os.startfile(str(outdir("Clips" if d.get("kind") == "clip" else None)))
    return {"ok": True}

@router.post("/delete")
def delete(d: dict):  # only deletes files that GAMEHUB X itself created in its own folders
    base = outdir({"clip": "Clips", "import": "Imported"}.get(d.get("kind")))
    f = base / os.path.basename(d.get("name", ""))
    if f.parent != base or f.suffix.lower() not in (".mp4", ".mkv") or not f.is_file():
        raise HTTPException(400, "Not a GAMEHUB X recording")
    f.unlink()
    return {"ok": True}

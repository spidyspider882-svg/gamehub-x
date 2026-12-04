"""ClipForge: auto highlights (audio energy), trim, Shorts 9:16 with blurred background, export presets."""
import os, re, math, time, threading, subprocess, uuid
from array import array
from pathlib import Path
from fastapi import APIRouter, HTTPException
import recorder
from util import get_setting, NOWIN

router = APIRouter(prefix="/api/clip")
jobs = {}

def vid(p):
    f = Path(p or "")
    if not f.is_file() or f.suffix.lower() not in (".mp4", ".mkv", ".mov", ".webm", ".avi"):
        raise HTTPException(400, "Choose a video file")
    return str(f)

def duration(f):
    err = recorder.run([recorder.ffmpeg(), "-hide_banner", "-i", f]).stderr
    m = re.search(r"Duration:\s*(\d+):(\d+):([\d.]+)", err)
    return int(m[1]) * 3600 + int(m[2]) * 60 + float(m[3]) if m else 0

@router.post("/info")
def info(d: dict):
    return {"duration": duration(vid(d.get("file")))}

def energy(f):
    """Loudness per second (smoothed). Loud moments = fights, explosions, big reactions."""
    p = subprocess.run([recorder.ffmpeg(), "-v", "error", "-i", f, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", "-"],
                       capture_output=True, timeout=3600, creationflags=NOWIN)
    a = array("h")
    a.frombytes(p.stdout[: len(p.stdout) // 2 * 2])
    sec = []
    for i in range(0, len(a), 8000):
        c = a[i:i + 8000:8]
        sec.append(math.sqrt(sum(x * x for x in c) / max(1, len(c))))
    return [sum(sec[max(0, i - 1):i + 2]) / len(sec[max(0, i - 1):i + 2]) for i in range(len(sec))]

def pick(sm, mode, n, long_sec=300):
    if len(sm) < 15:
        return []
    mean, top = sum(sm) / len(sm), max(sm) or 1
    if mode == "long":
        L = min(long_sec, len(sm))
        pref = [0]
        for v in sm:
            pref.append(pref[-1] + v)
        chosen = []
        for i in sorted(range(len(sm) - L + 1), key=lambda k: -(pref[k + L] - pref[k])):
            if len(chosen) >= n:
                break
            if all(abs(i - j) >= L for j in chosen):
                chosen.append(i)
        return [{"start": i, "end": i + L, "score": round((pref[i + L] - pref[i]) / L / top * 100)} for i in sorted(chosen)]
    chosen = []
    for i in sorted(range(len(sm)), key=lambda k: -sm[k]):
        if sm[i] < mean * 1.3 or len(chosen) >= n:
            break
        if all(abs(i - j) >= 40 for j in chosen):
            chosen.append(i)
    return [{"start": max(0, i - 18), "end": min(len(sm), max(i + 12, 18)), "score": round(sm[i] / top * 100)} for i in sorted(chosen)]

@router.post("/highlights")
def highlights(d: dict):
    f, n = vid(d.get("file")), max(1, min(10, int(d.get("count", 5))))
    sm = energy(f)
    clips = pick(sm, "shorts", n)
    return {"duration": len(sm), "clips": [dict(c, start=max(0, c["end"] - 18) if c["end"] - c["start"] > 18 else c["start"]) for c in clips]}

def scale_pad(w, h):
    return "scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2,format=yuv420p" % (w, h, w, h)

def build(f, s, e, preset, out, o, enc):
    cmd = [recorder.ffmpeg(), "-y", "-ss", str(s), "-i", f, "-t", str(e - s)]
    if preset == "shorts":
        fc = ("[0:v]split[a][b];[a]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=25:5[bg];"
              "[b]scale=1080:-2[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p[v]")
        cmd += ["-filter_complex", fc, "-map", "[v]", "-map", "0:a?", "-r", "30"]
    elif preset in ("youtube", "kick"):
        cmd += ["-vf", scale_pad(1920, 1080)]
    else:
        w, h = max(160, int(o.get("w", 1280))) // 2 * 2, max(90, int(o.get("h", 720))) // 2 * 2
        cmd += ["-vf", scale_pad(w, h), "-r", str(int(o.get("fps", 30)))]
    cmd += recorder.venc(enc, "8M")
    af = []
    if o.get("normalize"):
        af.append("loudnorm")
    if float(o.get("volume", 1)) != 1:
        af.append("volume=%s" % float(o["volume"]))
    if af:
        cmd += ["-af", ",".join(af)]
    return cmd + ["-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "-progress", "pipe:1", "-nostats", out]

def run_export(f, s, e, preset, out, o, j):
    dur = max(1, e - s)
    for enc in dict.fromkeys([recorder.best(), "libx264"]):
        p = subprocess.Popen(build(f, s, e, preset, out, o, enc), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, creationflags=NOWIN)
        for line in p.stdout:
            if line.startswith("out_time_ms="):
                try:
                    j["progress"] = min(99, int(line.split("=")[1]) / 1e6 / dur * 100)
                except ValueError:
                    pass
        if p.wait() == 0:
            return True
    return False

def worker(jid, f, s, e, preset, out, o):
    j = jobs[jid]
    if run_export(f, s, e, preset, out, o, j):
        j.update(status="done", progress=100)
    else:
        j.update(status="error", error="Export failed. Try another preset or a different clip range.")

@router.post("/export")
def export(d: dict):
    f = vid(d.get("file"))
    s, e = float(d.get("start", 0)), float(d.get("end", 0))
    if e - s < 1 or e - s > 3600:
        raise HTTPException(400, "End must be after start")
    preset = d.get("preset", "shorts")
    stem = re.sub(r"[^\w\-]", "", Path(f).stem)[:40]
    out = str(recorder.outdir("Clips") / ("%s_%s_%s.mp4" % (stem, preset, time.strftime("%H%M%S"))))
    jid = uuid.uuid4().hex[:8]
    jobs[jid] = {"id": jid, "status": "running", "progress": 0, "out": out, "preset": preset, "error": ""}
    threading.Thread(target=worker, args=(jid, f, s, e, preset, out, d), daemon=True).start()
    return jobs[jid]

@router.get("/jobs")
def list_jobs():
    return list(jobs.values())[-8:]

@router.post("/clipmind")
def clipmind():
    p = get_setting("clipmind")
    if not p or not os.path.exists(p):
        raise HTTPException(400, "Set the ClipMind AI program path in Settings first")
    os.startfile(p)
    return {"ok": True}

SITES = ("youtube.com", "youtu.be", "kick.com", "tiktok.com", "instagram.com", "twitch.tv")

def new_job(**kw):
    jid = uuid.uuid4().hex[:8]
    jobs[jid] = dict({"id": jid, "status": "running", "progress": 0, "out": "", "preset": "", "error": "", "stage": "", "results": []}, **kw)
    return jid

def do_import(jid, url):
    j = jobs[jid]
    try:
        import yt_dlp
    except ImportError:
        return j.update(status="error", error="The downloader (yt-dlp) is not installed. Run START_GAMEHUB_X.bat again.")
    def hook(h):
        if h.get("status") == "downloading":
            tot = h.get("total_bytes") or h.get("total_bytes_estimate") or 0
            if tot:
                j["progress"] = min(99, h.get("downloaded_bytes", 0) / tot * 100)
            j["stage"] = "Downloading..."
        elif h.get("status") == "finished":
            j["stage"] = "Finishing..."
    opts = {"outtmpl": str(recorder.outdir("Imported") / "%(title).70B_%(id)s.%(ext)s"), "restrictfilenames": True, "noplaylist": True,
            "format": "bv*[height<=1080]+ba/b[height<=1080]/b", "merge_output_format": "mp4", "quiet": True, "no_warnings": True,
            "progress_hooks": [hook], "ffmpeg_location": recorder.ffmpeg()}
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=True)
            path = (info.get("requested_downloads") or [{}])[0].get("filepath") or ydl.prepare_filename(info)
        j.update(status="done", progress=100, out=path, stage="Imported")
    except Exception:
        j.update(status="error", error="Could not get this video. It may be private, need a login (common for TikTok and Instagram), or the site changed. Update GAMEHUB X and try again.")

@router.post("/import")
def import_link(d: dict):
    from urllib.parse import urlparse
    if d.get("own") is not True:
        raise HTTPException(400, "Please confirm that you own this video or have permission to use it")
    u = urlparse(str(d.get("url", "")).strip())
    host = (u.hostname or "").lower()
    if u.scheme not in ("http", "https") or not any(host == s or host.endswith("." + s) for s in SITES):
        raise HTTPException(400, "Paste a link from YouTube, Kick, TikTok, Instagram or Twitch")
    jid = new_job(preset="import", stage="Starting...")
    threading.Thread(target=do_import, args=(jid, u.geturl()), daemon=True).start()
    return jobs[jid]

def make_meta(f, game, platform):
    import ai, base64, tempfile
    jpg = Path(tempfile.gettempdir()) / ("gx_frame_%d.jpg" % time.time())
    img = None
    try:
        recorder.run([recorder.ffmpeg(), "-y", "-ss", str(max(1, duration(f) / 2)), "-i", f, "-frames:v", "1", "-vf", "scale=640:-2", "-q:v", "5", str(jpg)])
        img = base64.b64encode(jpg.read_bytes()).decode()
    except Exception:
        pass
    finally:
        jpg.unlink(missing_ok=True)
    prompt = ("Write for a %s gaming video. Game: %s. The image is one frame of the clip. Give exactly: TITLES (3 catchy options, one per line), "
              "DESCRIPTION (3 short lines), HASHTAGS (12). No extra talk.") % (platform or "YouTube Shorts", game or "unknown")
    text, _ = ai.ask([], prompt, image=img)
    if text:
        return text
    tag = "".join(c for c in (game or "gaming").title() if c.isalnum())
    return ("TITLES\n1. Insane %s moment\n2. You will not believe this %s clip\n3. %s highlight\n\nDESCRIPTION\nBest moment from my %s gameplay.\n"
            "Clipped with GAMEHUB X.\nLike and subscribe!\n\nHASHTAGS\n#%s #gaming #gameplay #shorts #clips #gamer #pcgaming #highlights #fyp #viral #gamehubx #lowendpc"
            ) % (game or "gaming", game or "gaming", game or "Gaming", game or "gaming", tag)

def autopilot(jid, d):
    j = jobs[jid]
    try:
        f, mode = vid(d.get("file")), "long" if d.get("mode") == "long" else "shorts"
        n = max(1, min(10, int(d.get("count", 3))))
        j["stage"] = "Listening for the best moments..."
        clips = pick(energy(f), mode, n, max(60, min(1200, int(d.get("minutes", 5)) * 60)))
        if not clips:
            return j.update(status="error", error="No clear highlights found in this video.")
        stem = re.sub(r"[^\w\-]", "", Path(f).stem)[:30]
        for k, c in enumerate(clips):
            j["stage"], j["progress"] = "Making clip %d of %d..." % (k + 1, len(clips)), k / len(clips) * 100
            out = str(recorder.outdir("Clips") / ("%s_auto%d_%s.mp4" % (stem, k + 1, time.strftime("%H%M%S"))))
            if not run_export(f, c["start"], c["end"], "shorts" if mode == "shorts" else "youtube", out, {}, {}):
                continue
            j["stage"] = "Writing title and description %d of %d..." % (k + 1, len(clips))
            text = make_meta(out, d.get("game"), d.get("platform"))
            Path(out + ".txt").write_text(text, encoding="utf-8")
            j["results"].append({"file": out, "name": Path(out).name, "start": c["start"], "end": c["end"], "text": text})
        if j["results"]:
            j.update(status="done", progress=100, stage="Done. Check the clips below.")
        else:
            j.update(status="error", error="Could not make the clips. Try another video.")
    except Exception as e:
        j.update(status="error", error="Autopilot stopped: %s" % e)

@router.post("/autopilot")
def start_autopilot(d: dict):
    vid(d.get("file"))
    jid = new_job(preset="auto", stage="Starting...")
    threading.Thread(target=autopilot, args=(jid, d), daemon=True).start()
    return jobs[jid]

PAGES = {"youtube": "https://www.youtube.com/upload", "kick": "https://kick.com/dashboard", "tiktok": "https://www.tiktok.com/upload",
         "instagram": "https://www.instagram.com/"}

@router.post("/publish")
def publish(d: dict):
    """Opens the upload page and shows the file in Explorer. The player uploads it themselves, nothing is sent automatically."""
    f, plat = Path(str(d.get("file", ""))), d.get("platform")
    if plat not in PAGES or not f.is_file() or f.parent != recorder.outdir("Clips"):
        raise HTTPException(400, "Choose one of your exported clips")
    os.startfile(PAGES[plat])
    subprocess.Popen(["explorer", "/select,", str(f)])
    return {"ok": True}

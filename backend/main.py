"""GAMEHUB X v5.0 backend. Never modifies or deletes game files."""
import os, re, json, time, shlex, shutil, sqlite3, threading, subprocess, urllib.parse, platform, logging, traceback
from pathlib import Path
import psutil, uvicorn
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from fastapi.middleware.cors import CORSMiddleware
try:
    import winreg
except ImportError:
    winreg = None
import sysmon, recorder, clipforge, ai, optimizer
from util import VERSION, DATA, db, lock, get_setting, set_setting, protect, running
logging.basicConfig(filename=str(DATA / "gamehub.log"), level=logging.ERROR, format="%(asctime)s %(message)s")

def init():
    with db() as c:
        c.execute("""CREATE TABLE IF NOT EXISTS games(id INTEGER PRIMARY KEY, key TEXT UNIQUE, name TEXT,
            exe TEXT, folder TEXT, steam_id TEXT, source TEXT, favorite INTEGER DEFAULT 0,
            playtime INTEGER DEFAULT 0, last_played REAL)""")
        c.execute("CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT)")
        for col in ("cover", "args", "rec_profile", "notes"):
            try:
                c.execute("ALTER TABLE games ADD COLUMN %s TEXT" % col)
            except sqlite3.OperationalError:
                pass

BAD = re.compile(r"unins|crash|redist|setup|vcredist|dxsetup|dotnet|prereq|helper|updater|eac|battleye|cefsub", re.I)

def find_exe(folder):
    base, best, size = Path(folder), None, 0
    if not base.exists():
        return None
    for root, dirs, files in os.walk(base):
        if len(Path(root).relative_to(base).parts) > 2:
            dirs[:] = []
            continue
        for f in files:
            if f.lower().endswith(".exe") and not BAD.search(f):
                try:
                    s = os.path.getsize(os.path.join(root, f))
                except OSError:
                    continue
                if s > size:
                    best, size = os.path.join(root, f), s
    return best

def scan_steam():
    libs = []
    if winreg:
        try:
            k = winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam")
            libs.append(Path(winreg.QueryValueEx(k, "SteamPath")[0]) / "steamapps")
        except OSError:
            pass
    for p in list(libs):
        v = p / "libraryfolders.vdf"
        if v.exists():
            for m in re.findall(r'"path"\s+"([^"]+)"', v.read_text(errors="ignore")):
                libs.append(Path(m.replace("\\\\", "\\")) / "steamapps")
    out, seen = [], set()
    for lib in libs:
        if str(lib).lower() in seen:
            continue
        seen.add(str(lib).lower())
        for acf in lib.glob("appmanifest_*.acf"):
            t = acf.read_text(errors="ignore")
            g = lambda k: (re.search(r'"%s"\s+"([^"]*)"' % k, t) or [None, None])[1]
            appid, name, inst = g("appid"), g("name"), g("installdir")
            if not (appid and name and inst) or appid == "228980":
                continue
            folder = lib / "common" / inst
            if folder.exists():
                out.append(dict(name=name, key="steam:" + appid, folder=str(folder), steam_id=appid,
                                exe=find_exe(folder), source="Steam"))
    return out

def scan_epic():
    out = []
    m = Path(os.environ.get("ProgramData", "C:\\ProgramData")) / "Epic/EpicGamesLauncher/Data/Manifests"
    if not m.exists():
        return out
    for f in m.glob("*.item"):
        try:
            j = json.loads(f.read_text(errors="ignore"))
            loc, exe = j.get("InstallLocation"), j.get("LaunchExecutable")
            if loc and exe and Path(loc, exe).exists():
                out.append(dict(name=j.get("DisplayName"), key="epic:" + j.get("AppName", ""), folder=loc,
                                exe=str(Path(loc, exe)), steam_id=None, source="Epic"))
        except Exception:
            continue
    return out

def scan_folders(paths):
    out = []
    for p in paths:
        base = Path(p)
        if base.is_dir():
            for sub in base.iterdir():
                if sub.is_dir():
                    exe = find_exe(sub)
                    if exe:
                        out.append(dict(name=sub.name, key="path:" + exe.lower(), folder=str(sub), steam_id=None,
                                        exe=exe, source="Folder"))
    return out

def track(gid, folder):
    folder = os.path.normcase(folder)
    def alive():
        for p in psutil.process_iter(["exe"]):
            try:
                e = p.info["exe"]
                if e and os.path.normcase(e).startswith(folder):
                    return True
            except Exception:
                pass
        return False
    end = time.time() + 120
    while time.time() < end and not alive():
        time.sleep(2)
    if alive():
        start = time.time()
        if get_setting("high_priority", True) and hasattr(psutil, "HIGH_PRIORITY_CLASS"):
            for p in psutil.process_iter(["exe"]):
                try:
                    if p.info["exe"] and os.path.normcase(p.info["exe"]).startswith(folder):
                        p.nice(psutil.HIGH_PRIORITY_CLASS)
                except Exception:
                    pass
        while alive():
            time.sleep(5)
        with lock, db() as c:
            c.execute("UPDATE games SET playtime=playtime+? WHERE id=?", (int(time.time() - start), gid))
    running.pop(gid, None)


PROTECT = {"system", "registry", "smss.exe", "csrss.exe", "wininit.exe", "services.exe", "lsass.exe", "svchost.exe", "winlogon.exe",
           "dwm.exe", "explorer.exe", "fontdrvhost.exe", "python.exe", "pythonw.exe", "electron.exe", "gamehub x.exe", "backend.exe",
           "taskmgr.exe", "msmpeng.exe", "searchhost.exe", "sihost.exe", "ctfmon.exe", "audiodg.exe", "cmd.exe", "conhost.exe",
           "powershell.exe", "ffmpeg.exe", "startmenuexperiencehost.exe", "textinputhost.exe", "shellexperiencehost.exe"}

def heavy_apps():
    me, win, groups = psutil.Process().username(), os.environ.get("WINDIR", "C:\\Windows").lower(), {}
    for p in psutil.process_iter(["pid", "name", "memory_info", "username", "exe"]):
        try:
            n = (p.info["name"] or "").lower()
            if n in PROTECT or p.info["username"] != me or not p.info["memory_info"] or (p.info["exe"] or "").lower().startswith(win):
                continue
            g = groups.setdefault(n, {"name": p.info["name"], "mb": 0, "count": 0})
            g["mb"] += p.info["memory_info"].rss / 2**20
            g["count"] += 1
        except Exception:
            continue
    return sorted([dict(g, mb=round(g["mb"])) for g in groups.values() if g["mb"] >= 80], key=lambda g: -g["mb"])[:10]

app = FastAPI()
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
@app.exception_handler(Exception)
async def boom(request, exc):
    logging.error("%s %s\n%s", request.method, request.url.path, traceback.format_exc())
    return JSONResponse({"detail": "Something went wrong inside GAMEHUB X. Open Settings > Beta feedback to create a report."}, status_code=500)

@app.post("/api/report")
def report(d: dict):
    """Builds a readable report. Nothing is sent anywhere; the player checks it and shares it manually. No keys, no file paths."""
    s = sysmon.snapshot()
    try:
        encs = [e["label"] for e in recorder.probe()]
    except Exception as e:
        encs = ["error: %s" % e]
    logs = ""
    for p in (DATA / "gamehub.log", recorder.LOG):
        try:
            logs += "\n--- %s (last lines)\n%s" % (p.name, p.read_bytes()[-1500:].decode("latin1"))
        except OSError:
            pass
    with db() as c:
        n = c.execute("SELECT COUNT(*) FROM games").fetchone()[0]
    text = ("GAMEHUB X report\nVersion: %s\nWindows: %s\nCPU: %s (%s threads)\nGPU: %s\nRAM: %s GB, free disk: %s GB\nPC tier: %s (score %s)\n"
            "Working encoders: %s\nGames in library: %s\n\nWhat happened:\n%s\n%s") % (
        VERSION, platform.platform(), s["cpu_name"], s["cores"], s["gpu_name"], s["ram_total"], s["disk_free"], s["profile"], s["score"],
        ", ".join(encs), n, (d.get("note") or "(not described)")[:2000], logs)
    desk = Path.home() / "Desktop"
    out = (desk if desk.exists() else DATA) / "GAMEHUBX_report.txt"
    out.write_text(text, encoding="utf-8")
    return {"text": text, "file": str(out)}

app.include_router(optimizer.router)
app.include_router(recorder.router)
app.include_router(clipforge.router)
app.include_router(ai.router)

@app.get("/api/health")
def health():
    return {"ok": True, "version": VERSION}

@app.get("/api/games")
def games():
    with db() as c:
        rows = [dict(r) for r in c.execute("SELECT * FROM games ORDER BY favorite DESC, last_played DESC, name")]
    for r in rows:
        r["running"] = r["id"] in running
    return rows

@app.post("/api/scan")
def scan():
    found = scan_steam() + scan_epic() + scan_folders(get_setting("folders", []))
    new = 0
    with lock, db() as c:
        for g in found:
            new += c.execute("INSERT OR IGNORE INTO games(key,name,exe,folder,steam_id,source) VALUES(?,?,?,?,?,?)",
                             (g["key"], g["name"], g["exe"], g["folder"], g["steam_id"], g["source"])).rowcount
    return {"found": len(found), "new": new}

@app.post("/api/games")
def add(data: dict):
    exe = data.get("exe", "")
    if not exe.lower().endswith(".exe") or not os.path.isfile(exe):
        raise HTTPException(400, "Choose a valid .exe file")
    with lock, db() as c:
        c.execute("INSERT OR IGNORE INTO games(key,name,exe,folder,source) VALUES(?,?,?,?,?)",
                  ("path:" + exe.lower(), data.get("name") or Path(exe).stem, exe, str(Path(exe).parent), "Manual"))
    return {"ok": True}

@app.patch("/api/games/{gid}")
def edit(gid: int, data: dict):
    with lock, db() as c:
        for k in ("name", "args", "rec_profile", "notes"):
            if k in data:
                c.execute("UPDATE games SET %s=? WHERE id=?" % k, (data[k], gid))
    return {"ok": True}

@app.post("/api/games/{gid}/cover")
def cover(gid: int, data: dict):
    src = Path(data.get("path", ""))
    if src.suffix.lower() not in (".png", ".jpg", ".jpeg", ".webp") or not src.is_file():
        raise HTTPException(400, "Choose a PNG, JPG or WEBP image")
    d = DATA / "covers"
    d.mkdir(exist_ok=True)
    dst = d / ("%d%s" % (gid, src.suffix.lower()))
    shutil.copy2(src, dst)
    with lock, db() as c:
        c.execute("UPDATE games SET cover=? WHERE id=?", (str(dst), gid))
    return {"ok": True}

@app.get("/api/cover/{gid}")
def get_cover(gid: int):
    with db() as c:
        r = c.execute("SELECT cover FROM games WHERE id=?", (gid,)).fetchone()
    if not r or not r["cover"] or not os.path.isfile(r["cover"]):
        raise HTTPException(404, "No cover")
    return FileResponse(r["cover"])

@app.delete("/api/games/{gid}")
def remove(gid: int):  # removes from the list only, never touches game files
    with lock, db() as c:
        c.execute("DELETE FROM games WHERE id=?", (gid,))
    return {"ok": True}

@app.post("/api/games/{gid}/favorite")
def fav(gid: int):
    with lock, db() as c:
        c.execute("UPDATE games SET favorite=1-favorite WHERE id=?", (gid,))
    return {"ok": True}

@app.post("/api/games/{gid}/launch")
def launch(gid: int):
    with db() as c:
        g = c.execute("SELECT * FROM games WHERE id=?", (gid,)).fetchone()
    if not g:
        raise HTTPException(404, "Game not found")
    if gid in running:
        raise HTTPException(400, "Game is already running")
    args = (g["args"] or "").strip()
    try:
        if g["steam_id"]:
            os.startfile("steam://rungameid/%s" % g["steam_id"] if not args else "steam://run/%s//%s/" % (g["steam_id"], urllib.parse.quote(args)))
        elif g["exe"]:
            subprocess.Popen([g["exe"]] + (shlex.split(args, posix=False) if args else []), cwd=g["folder"])
        else:
            raise HTTPException(400, "No executable found. Remove the game and add it manually.")
    except OSError as e:
        raise HTTPException(400, "Could not launch: %s" % e)
    with lock, db() as c:
        c.execute("UPDATE games SET last_played=? WHERE id=?", (time.time(), gid))
    running[gid] = True
    threading.Thread(target=track, args=(gid, g["folder"]), daemon=True).start()
    return {"ok": True}

@app.get("/api/system")
def system():
    return sysmon.snapshot()

@app.get("/api/boost")
def boost_list():
    return heavy_apps()

@app.post("/api/boost/close")  # only apps the user ticked, only their own non-system apps
def boost_close(data: dict):
    names = {n.lower() for n in data.get("names", [])} - PROTECT
    closed = 0
    for p in psutil.process_iter(["name", "username"]):
        try:
            if (p.info["name"] or "").lower() in names and p.info["username"] == psutil.Process().username():
                p.terminate()
                closed += 1
        except Exception:
            continue
    return {"closed": closed}

KEYS = ("accent", "folders", "rec_dir", "clipmind", "auto_record", "model", "ai_mode", "speak", "audio_dev", "auto_update", "high_priority", "seen_version")
DEFAULTS = {"accent": "#22D3EE", "folders": [], "rec_dir": "", "clipmind": "", "auto_record": False, "model": "gemini-flash-latest",
            "ai_mode": "companion", "speak": False, "audio_dev": "", "auto_update": True, "high_priority": True, "seen_version": ""}
HEX, MODEL = re.compile(r"^#[0-9A-Fa-f]{6}$"), re.compile(r"^[A-Za-z0-9._-]{3,60}$")

def check(k, v):
    """Every setting is validated on the server so a wrong or random value can never break the app."""
    bad = HTTPException(400, "Invalid value for %s" % k)
    if k == "accent" and not (isinstance(v, str) and HEX.match(v)): raise bad
    if k in ("auto_record", "speak", "auto_update", "high_priority") and not isinstance(v, bool): raise bad
    if k == "model" and not (isinstance(v, str) and MODEL.match(v)): raise HTTPException(400, "Model name can only use letters, numbers, dot, dash and underscore")
    if k == "ai_mode" and v not in ("silent", "companion", "active"): raise bad
    if k in ("audio_dev", "seen_version") and not (isinstance(v, str) and len(v) <= 200): raise bad
    if k == "folders":
        if not isinstance(v, list) or len(v) > 20 or not all(isinstance(x, str) and os.path.isdir(x) for x in v): raise HTTPException(400, "Choose folders that exist")
    if k == "rec_dir" and v:
        if not isinstance(v, str) or not (os.path.isdir(v) or os.path.isdir(os.path.dirname(v))): raise HTTPException(400, "Choose a folder that exists")
    if k == "clipmind" and v:
        if not isinstance(v, str) or not v.lower().endswith(".exe") or not os.path.isfile(v): raise HTTPException(400, "Choose the program (.exe) of Clip Mind AI")
    return v

@app.get("/api/running")
def running_games():
    with db() as c:
        return [{"id": r["id"], "name": r["name"]} for r in c.execute("SELECT id, name FROM games") if r["id"] in running]

@app.get("/api/settings")
def settings():
    d = {k: get_setting(k, DEFAULTS[k]) for k in KEYS}
    d.update(has_key=bool(get_setting("gemini_key_enc")), version=VERSION)
    return d

@app.post("/api/settings")
def save_settings(data: dict):
    if "gemini_key" in data:
        k = str(data["gemini_key"]).strip()
        if k:
            ok, msg = ai.validate_key(k)
            if not ok:
                raise HTTPException(400, msg)
        set_setting("gemini_key_enc", protect(k) if k else "")
    for k in KEYS:
        if k in data:
            set_setting(k, check(k, data[k]))
    return {"ok": True}

def _quit():
    recorder.stop()

if __name__ == "__main__":
    import atexit
    atexit.register(_quit)
    try:
        init()
        sysmon.start()
        uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("GX_PORT", 8765)), log_config=None)
    except BaseException:
        traceback.print_exc()  # goes to backend.log
        logging.error("ENGINE CRASH\n%s", traceback.format_exc())
        raise

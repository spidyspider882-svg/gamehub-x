"""Safe optimizer: every change needs the player's click, is backed up, and can be restored. No admin needed."""
import os, re, time, subprocess
from pathlib import Path
from fastapi import APIRouter, HTTPException
from util import get_setting, set_setting, db, NOWIN
try:
    import winreg
except ImportError:
    winreg = None

router = APIRouter(prefix="/api/opt")
HP, BAL = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c", "381b4222-f694-41f0-9685-ff5bb260df2e"
TW = [
    ("gamemode", "Windows Game Mode", "Gives games priority over background tasks.",
     [("Software\\Microsoft\\GameBar", "AutoGameModeEnabled", 1), ("Software\\Microsoft\\GameBar", "AllowAutoGameMode", 1)]),
    ("gamedvr", "Stop Xbox background capture", "Windows can record in the background and cost FPS. GAMEHUB X has its own recorder.",
     [("System\\GameConfigStore", "GameDVR_Enabled", 0), ("Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR", "AppCaptureEnabled", 0)]),
    ("power", "High performance power plan", "Stops Windows from slowing the CPU while you play. Uses more battery.", None),
]
LAY = "Software\\Microsoft\\Windows NT\\CurrentVersion\\AppCompatFlags\\Layers"
GPU = "Software\\Microsoft\\DirectX\\UserGpuPreferences"
FSO = "DISABLEDXMAXIMIZEDWINDOWEDMODE"

def need():
    if not winreg:
        raise HTTPException(400, "The optimizer works on Windows only")

def rget(path, name):
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, path) as k:
            return winreg.QueryValueEx(k, name)[0]
    except OSError:
        return None

def rset(path, name, val, typ):
    with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, path, 0, winreg.KEY_SET_VALUE) as k:
        winreg.SetValueEx(k, name, 0, typ, val)

def rdel(path, name):
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, path, 0, winreg.KEY_SET_VALUE) as k:
            winreg.DeleteValue(k, name)
    except OSError:
        pass

def restore_val(path, name, old, typ):
    rdel(path, name) if old is None else rset(path, name, old, typ)

def active_plan():
    out = subprocess.run(["powercfg", "/getactivescheme"], capture_output=True, text=True, creationflags=NOWIN).stdout
    m = re.search(r"([0-9a-fA-F]{8}-[0-9a-fA-F-]{27})", out)
    return m.group(1).lower() if m else None

def power_set(g):
    return subprocess.run(["powercfg", "/setactive", g], capture_output=True, creationflags=NOWIN).returncode == 0

def state(tid):
    if not winreg:
        return False
    t = next((x for x in TW if x[0] == tid), None)
    if not t:
        return False
    return active_plan() == HP if tid == "power" else all(rget(p, n) == v for p, n, v in t[3])

def apply(tid, on):
    need()
    t, b = next((x for x in TW if x[0] == tid), None), get_setting("opt_backup", {})
    if not t:
        raise HTTPException(404, "Unknown tweak")
    if tid == "power":
        if on:
            cur = active_plan()
            if cur and cur != HP and tid not in b:
                b[tid] = [cur]
            if not power_set(HP):
                subprocess.run(["powercfg", "/duplicatescheme", HP], capture_output=True, creationflags=NOWIN)
                if not power_set(HP):
                    raise HTTPException(400, "This PC does not allow changing the power plan")
        else:
            power_set((b.pop(tid, None) or [BAL])[0])
    elif on:
        if tid not in b:
            b[tid] = [[p, n, rget(p, n)] for p, n, v in t[3]]
        for p, n, v in t[3]:
            rset(p, n, v, winreg.REG_DWORD)
    else:
        for p, n, old in b.pop(tid, [[p, n, None] for p, n, v in t[3]]):
            restore_val(p, n, old, winreg.REG_DWORD)
    set_setting("opt_backup", b)

def temp_files():
    d = Path(os.environ.get("TEMP", ""))
    if not d.is_dir() or "temp" not in str(d).lower():
        return
    cutoff = time.time() - 2 * 86400
    for root, _, files in os.walk(d):
        for f in files:
            p = os.path.join(root, f)
            try:
                if os.path.getmtime(p) < cutoff:
                    yield p, os.path.getsize(p)
            except OSError:
                pass

@router.get("")
def overview():
    return {"tweaks": [{"id": t[0], "title": t[1], "desc": t[2], "on": state(t[0])} for t in TW],
            "temp_mb": round(sum(s for _, s in temp_files()) / 2**20), "windows": bool(winreg)}

@router.post("/toggle")
def toggle(d: dict):
    apply(d.get("id"), bool(d.get("on")))
    return {"ok": True}

@router.post("/restore")
def restore_all():
    for t in TW:
        if t[0] in get_setting("opt_backup", {}):
            apply(t[0], False)
    return {"ok": True}

@router.post("/temp")
def clean_temp():
    freed = 0
    for p, s in list(temp_files()):
        try:
            os.unlink(p)
            freed += s
        except OSError:
            pass
    return {"freed_mb": round(freed / 2**20)}

def exe_of(gid):
    need()
    with db() as c:
        r = c.execute("SELECT exe FROM games WHERE id=?", (gid,)).fetchone()
    if not r or not r["exe"] or not os.path.isfile(r["exe"]):
        raise HTTPException(400, "GAMEHUB X does not know this game's program file. Add the game's .exe manually first.")
    return r["exe"]

@router.get("/game/{gid}")
def game_state(gid: int):
    exe = exe_of(gid)
    return {"gpu": rget(GPU, exe) == "GpuPreference=2;", "fso": FSO in (rget(LAY, exe) or "")}

@router.post("/game/{gid}")
def game_apply(gid: int, d: dict):
    exe, b = exe_of(gid), get_setting("opt_backup", {})
    key = "game%d" % gid
    if key not in b:
        b[key] = {"gpu": rget(GPU, exe), "lay": rget(LAY, exe)}
    if d.get("restore"):
        o = b.pop(key)
        restore_val(GPU, exe, o["gpu"], winreg.REG_SZ)
        restore_val(LAY, exe, o["lay"], winreg.REG_SZ)
    else:
        if d.get("gpu"):
            rset(GPU, exe, "GpuPreference=2;", winreg.REG_SZ)
        if d.get("fso"):
            toks = [x for x in (rget(LAY, exe) or "").split() if x != "~"]
            if FSO not in toks:
                toks.append(FSO)
            rset(LAY, exe, "~ " + " ".join(toks), winreg.REG_SZ)
    set_setting("opt_backup", b)
    return {"ok": True}

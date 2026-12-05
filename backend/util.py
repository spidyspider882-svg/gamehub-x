import os, json, sqlite3, threading, base64, ctypes
from ctypes import wintypes
from pathlib import Path

VERSION = "10.0.0-beta.3"
DATA = Path(os.environ.get("APPDATA", Path.home())) / "GAMEHUBX"
DATA.mkdir(parents=True, exist_ok=True)
DB = DATA / "gamehub.db"
lock = threading.RLock()
running = {}
NOWIN = getattr(__import__("subprocess"), "CREATE_NO_WINDOW", 0)

def db():
    c = sqlite3.connect(DB, check_same_thread=False)
    c.row_factory = sqlite3.Row
    return c

def get_setting(k, d=None):
    with db() as c:
        r = c.execute("SELECT v FROM settings WHERE k=?", (k,)).fetchone()
    return json.loads(r["v"]) if r else d

def set_setting(k, v):
    with lock, db() as c:
        c.execute("INSERT OR REPLACE INTO settings VALUES(?,?)", (k, json.dumps(v)))

class _Blob(ctypes.Structure):
    _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]

def protect(s):
    """Encrypt a secret with Windows DPAPI (tied to this Windows user)."""
    if os.name != "nt":
        return "b64:" + base64.b64encode(s.encode()).decode()
    raw = s.encode()
    buf = ctypes.create_string_buffer(raw, len(raw))
    inb, out = _Blob(len(raw), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), _Blob()
    if not ctypes.windll.crypt32.CryptProtectData(ctypes.byref(inb), None, None, None, None, 0, ctypes.byref(out)):
        raise OSError("Could not encrypt the key")
    data = ctypes.string_at(out.pbData, out.cbData)
    ctypes.windll.kernel32.LocalFree(out.pbData)
    return "dp:" + base64.b64encode(data).decode()

def unprotect(s):
    kind, _, b = s.partition(":")
    raw = base64.b64decode(b)
    if kind == "b64":
        return raw.decode()
    buf = ctypes.create_string_buffer(raw, len(raw))
    inb, out = _Blob(len(raw), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), _Blob()
    if not ctypes.windll.crypt32.CryptUnprotectData(ctypes.byref(inb), None, None, None, None, 0, ctypes.byref(out)):
        raise OSError("Could not decrypt the key")
    data = ctypes.string_at(out.pbData, out.cbData)
    ctypes.windll.kernel32.LocalFree(out.pbData)
    return data.decode()

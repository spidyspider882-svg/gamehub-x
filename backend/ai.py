"""AI Companion + Orchestra: a coordinator picks read-only agents, collects findings, asks Gemini (optional)."""
import json, urllib.request, urllib.error
from fastapi import APIRouter
import re, recorder, sysmon, optimizer
from util import get_setting, db, unprotect, running

router = APIRouter(prefix="/api/ai")
RULES = [("Research Agent", ("latest", "news", "patch", "release date", "who is", "what is", "when does", "best ", " vs ")),
         ("Optimization Agent", ("optimiz", "boost", "faster", "speed up", "fps", "lag", "slow")),
         ("Performance Agent", ("lag", "fps", "slow", "stutter", "hot", "temperature", "performance", "settings", "freeze", "ram", "cpu", "gpu")),
         ("Recording Agent", ("record", "clip", "video", "bitrate", "encoder", "capture")),
         ("Troubleshooting Agent", ("error", "crash", "won't", "not working", "black screen", "fix", "problem", "issue")),
         ("Game Guide Agent", ("boss", "mission", "quest", "guide", "how to", "walkthrough", "build", "level", "tips", "stuck", "puzzle"))]
SYSTEM = ("You are the GAMEHUB X companion. You are especially good at games, PC performance, recording and video clips, but you can chat about anything the player wants, like a friendly assistant. "
          "Reply briefly and clearly in the same language and style the player writes in (Roman Urdu or English). Use the agent findings given when they help. You can only suggest, never claim you changed any setting.")

def api_key():
    e = get_setting("gemini_key_enc")
    return unprotect(e) if e else None

def validate_key(k):
    """Only a key that Google accepts is saved, so random text can never end up in settings."""
    if not re.match(r"^[A-Za-z0-9_.\-]{20,120}$", k):
        return False, "That does not look like a Gemini API key. Copy it again from aistudio.google.com."
    try:
        req = urllib.request.Request("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1", headers={"x-goog-api-key": k})
        urllib.request.urlopen(req, timeout=15).read()
        return True, ""
    except urllib.error.HTTPError:
        return False, "Google rejected this key. Check it and try again."
    except Exception:
        return False, "Could not check the key (no internet?). Connect to the internet and try again."

class GeminiError(Exception):
    def __init__(self, code, msg):
        super().__init__(msg)
        self.code, self.msg = code, msg

FALLBACK = ["gemini-flash-latest", "gemini-flash-lite-latest", "gemini-2.5-flash", "gemini-2.5-flash-lite"]
used = {"model": ""}

def _call(model, body, key):
    url = "https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent" % model
    req = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json", "x-goog-api-key": key})
    with urllib.request.urlopen(req, timeout=45) as r:
        return json.load(r)

def _why(e):
    try:
        return json.loads(e.read().decode("utf8", "ignore"))["error"]["message"][:300]
    except Exception:
        return ""

def gemini(history, prompt, search=False, image=None):
    """Tries the chosen model first, then safe fallbacks, so one unavailable or out-of-quota model does not break the AI."""
    k = api_key()
    used["model"] = ""
    last = (0, "")
    parts = [{"text": prompt}] + ([{"inline_data": {"mime_type": "image/jpeg", "data": image}}] if image else [])
    hist_ok = [h for h in history[-8:] if h.get("role") in ("user", "model") and isinstance(h.get("text"), str)]
    body = {"systemInstruction": {"parts": [{"text": SYSTEM}]},
            "contents": [{"role": h["role"], "parts": [{"text": h["text"][:2000]}]} for h in hist_ok] + [{"role": "user", "parts": parts}]}
    for model in dict.fromkeys([get_setting("model", "gemini-flash-latest")] + FALLBACK):
        for use_search in ([True, False] if search else [False]):
            b = dict(body)
            if use_search:
                b["tools"] = [{"google_search": {}}]
            try:
                j = _call(model, b, k)
            except urllib.error.HTTPError as e:
                msg = _why(e)
                last = (e.code, msg)
                if e.code in (401, 403) or (e.code == 400 and "api key" in msg.lower()):
                    raise GeminiError(e.code, msg)
                continue
            used["model"] = model
            try:
                return "".join(p.get("text", "") for p in j["candidates"][0]["content"]["parts"]).strip() or "(No answer. Try asking in another way.)"
            except (KeyError, IndexError):
                return "(The AI did not give an answer. Try asking in another way.)"
    raise GeminiError(*last)

def friendly(e):
    if e.code == 429:
        return "Google says the free limit for this AI model is used up or not available right now (429). Wait a minute and try again, or change the model in Settings. %s" % e.msg
    if e.code in (401, 403):
        return "Google rejected the API key (%s). Paste the key again in Settings. %s" % (e.code, e.msg)
    if e.code == 404:
        return "This AI model was not found (404). Change the model name in Settings. %s" % e.msg
    return "AI error (%s). %s" % (e.code, e.msg or "Try again in a moment.")

def ask(history, prompt, search=False, image=None):
    if not api_key():
        return None, "Add your free Gemini API key in Settings to unlock full AI answers."
    try:
        return gemini(history, prompt, search, image), ""
    except GeminiError as e:
        return None, friendly(e)
    except Exception as e:
        return None, "Could not reach the AI service. Check your internet. (%s)" % e

@router.post("/test")
def test():
    reply, err = ask([], "Reply with only the word: ready")
    return {"ok": bool(reply), "text": reply or err, "model_used": used["model"]}

@router.post("/chat")
def chat(d: dict):
    msg, low = d.get("message", "")[:2000], d.get("message", "").lower()
    game, gid = None, d.get("game_id") or next(iter(running), None)
    if gid:
        with db() as c:
            game = c.execute("SELECT name, playtime, notes FROM games WHERE id=?", (gid,)).fetchone()
    agents = [n for n, kw in RULES if any(k in low for k in kw)] or (["Game Guide Agent"] if game else ["Companion"])
    s, f = sysmon.snapshot(), {}
    if "Performance Agent" in agents or "Troubleshooting Agent" in agents:
        f["Performance Agent"] = ("CPU %s%%, RAM %s%% of %s GB, GPU 3D load %s, CPU %s, GPU %s, free disk %s GB, PC tier %s. Baseline: %s" %
                                  (s["cpu"], s["ram"], s["ram_total"], s["gpu_load"], s["cpu_name"], s["gpu_name"], s["disk_free"], s["profile"], s["recommendation"]))
    if "Optimization Agent" in agents:
        try:
            f["Optimization Agent"] = "Optimizer tweaks on this PC: %s. Suggest the Optimizer page for any that are off." % ", ".join("%s=%s" % (t[0], "on" if optimizer.state(t[0]) else "off") for t in optimizer.TW)
        except Exception:
            pass
    if "Recording Agent" in agents:
        f["Recording Agent"] = "Recorder status: %s. Working encoders: %s." % (recorder.status(), [e["label"] for e in (recorder._enc or [])])
    if "Troubleshooting Agent" in agents:
        f["Troubleshooting Agent"] = "Check: update graphics drivers, close background apps, run the game borderless-windowed, verify game files in the launcher."
    if game:
        f["Game Guide Agent"] = "Current game: %s (played %.1f h). Player notes: %s" % (game["name"], game["playtime"] / 3600, (game["notes"] or "none")[:300])
    notes = "\n".join("[%s] %s" % kv for kv in f.items())
    reply, err = ask(d.get("history", []), "Agent findings:\n%s\n\nPlayer question: %s" % (notes or "none", msg),
                     search=("Game Guide Agent" in agents or "Research Agent" in agents))
    bad = reply is None
    if bad:
        reply = (notes + "\n\n" if notes else "") + err
    return {"reply": reply, "agents": agents, "error": bad}

@router.get("/tips")
def tips():
    s, t = sysmon.snapshot(), []
    if s["cpu"] > 92:
        t.append({"id": "cpu", "text": "CPU is almost full. Try Game Boost in Performance to close background apps."})
    if s["ram"] > 90:
        t.append({"id": "ram", "text": "RAM is almost full. Close heavy apps with Game Boost."})
    if s["disk_free"] is not None and s["disk_free"] < 10:
        t.append({"id": "disk", "text": "Less than 10 GB of disk space left."})
    st = recorder.status()
    if st["running"]:
        if st["free_gb"] < 3:
            t.append({"id": "rdisk", "text": "Recording storage is almost full."})
        if st["dropped"] > 100:
            t.append({"id": "rdrop", "text": "Many dropped frames. Switch to the Lightweight recording profile."})
    return t

@router.post("/creator")
def creator(d: dict):
    game, topic, plat = d.get("game") or "my game", d.get("topic") or "epic moment", d.get("platform") or "YouTube"
    reply, _ = ask([], "Write for a %s gaming video about %s: %s.\nGive exactly: 5 catchy title options (one per line), "
                       "then a short description (3 lines), then 12 hashtags. No extra talk." % (plat, game, topic))
    if reply:
        return {"text": reply, "ai": True}
    tag = "".join(ch for ch in game.title() if ch.isalnum())
    return {"ai": False, "text": ("TITLES\n1. %s: %s\n2. I Tried %s on a Low-End PC\n3. This %s Moment Changed Everything\n"
            "4. %s Gameplay You Need to See\n5. Insane %s Clip\n\nDESCRIPTION\n%s - %s.\nRecorded and clipped with GAMEHUB X.\nLike and subscribe for more.\n\n"
            "HASHTAGS\n#%s #gaming #gameplay #shorts #pcgaming #lowendpc #clips #gamer #highlights #gamehubx #fyp #viral")
            % (game, topic, game, game, game, game, game, topic, tag), "note": "Add a Gemini API key in Settings for AI-written titles."}

@router.post("/vision")
def vision(d: dict):
    """Looks at ONE screenshot the player just chose to share. Never runs on its own."""
    import base64
    img = d.get("image") or ""
    try:
        if len(img) > 6_000_000: raise ValueError
        base64.b64decode(img, validate=True)
    except Exception:
        return {"reply": "The screenshot could not be read. Try again.", "agents": []}
    name = ""
    gid = next(iter(running), None)
    if gid:
        with db() as c:
            r = c.execute("SELECT name FROM games WHERE id=?", (gid,)).fetchone()
            name = r["name"] if r else ""
    q = (d.get("message") or "What is happening and how can you help me right now?")[:500]
    reply, err = ask(d.get("history", []), "Current game: %s. The image is a screenshot the player chose to share now. Player: %s" % (name or "unknown", q), image=img)
    return {"reply": reply or err, "agents": ["Vision (screenshot)"], "error": not reply}

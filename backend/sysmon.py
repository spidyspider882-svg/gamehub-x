import subprocess, threading, time, psutil
from util import NOWIN

hw = {"cpu": "Unknown CPU", "gpu": "Unknown GPU", "gpu_load": None}
RECS = {
    "Low-end": "Resolution 720p, Low preset, FPS cap 30. Use FSR/XeSS if the game offers it. Close background apps (Game Boost).",
    "Balanced": "Resolution 900p, Medium preset, target 30-45 FPS. Turn on XeSS/FSR Balanced if available.",
    "Quality": "Resolution 1080p, High preset, target 60 FPS. Upscaling optional.",
}

def ps(cmd, t=20):
    r = subprocess.run(["powershell", "-NoProfile", "-Command", cmd], capture_output=True, text=True, timeout=t, creationflags=NOWIN)
    return r.stdout.strip()

def hw_loop():
    try:
        hw["cpu"] = ps("(Get-CimInstance Win32_Processor).Name").splitlines()[0]
        hw["gpu"] = ", ".join(ps("(Get-CimInstance Win32_VideoController).Name").splitlines())
    except Exception:
        pass
    while True:
        try:
            v = ps("(Get-Counter '\\GPU Engine(*engtype_3D)\\Utilization Percentage').CounterSamples | Measure-Object CookedValue -Sum | Select -Expand Sum", 15)
            hw["gpu_load"] = min(100, round(float(v.replace(",", "."))))
        except Exception:
            hw["gpu_load"] = None
        time.sleep(3)

def start():
    psutil.cpu_percent()
    threading.Thread(target=hw_loop, daemon=True).start()

def power():
    cores = psutil.cpu_count() or 4
    ram = psutil.virtual_memory().total / 2**30
    g = hw["gpu"].lower()
    dedicated = any(x in g for x in ("nvidia", "geforce", "rtx", "gtx", "radeon rx", "arc a"))
    return round(min(100, min(40, cores * 3) + min(30, ram * 1.5) + (30 if dedicated else 8))), dedicated

def snapshot():
    from pathlib import Path
    vm = psutil.virtual_memory()
    try:
        disk_free = round(psutil.disk_usage(Path.home().anchor or "C:\\").free / 2**30)
    except Exception:
        disk_free = None
    score, dedicated = power()
    prof = "Low-end" if score < 45 else "Balanced" if score < 70 else "Quality"
    return {"cpu": psutil.cpu_percent(), "ram": vm.percent, "ram_total": round(vm.total / 2**30), "gpu_load": hw["gpu_load"],
            "cpu_name": hw["cpu"], "gpu_name": hw["gpu"], "disk_free": disk_free, "cores": psutil.cpu_count(), "score": score,
            "dedicated_gpu": dedicated, "profile": prof, "recommendation": RECS[prof]}

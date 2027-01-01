import subprocess
import sys
import webbrowser
from urllib.parse import urlparse

ALLOWED_APPS: dict[str, dict[str, list[str]]] = {
    "calculator": {
        "darwin": ["open", "-a", "Calculator"],
        "win32": ["calc.exe"],
        "linux": ["gnome-calculator"],
    },
    "notes": {
        "darwin": ["open", "-a", "Notes"],
        "win32": ["notepad.exe"],
        "linux": ["gedit"],
    },
    "terminal": {
        "darwin": ["open", "-a", "Terminal"],
        "win32": ["cmd.exe"],
        "linux": ["x-terminal-emulator"],
    },
    "browser": {
        "darwin": ["open", "-a", "Safari"],
        "win32": ["cmd", "/c", "start", "https://www.google.com"],
        "linux": ["xdg-open", "https://www.google.com"],
    },
    "vscode": {
        "darwin": ["open", "-a", "Visual Studio Code"],
        "win32": ["code"],
        "linux": ["code"],
    },
}


def open_url(url: str) -> dict:
    """CONFIRM: Open an http/https URL in the system default browser."""
    parsed = urlparse(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return {"ok": False, "error": "Only valid http:// or https:// URLs are allowed."}
    opened = webbrowser.open(url.strip())
    return {"ok": True, "url": url.strip(), "opened": opened}


def open_app(app_name: str) -> dict:
    """CONFIRM: Launch an allowlisted desktop application without shell execution."""
    key = app_name.strip().lower()
    spec = ALLOWED_APPS.get(key)
    if not spec:
        return {"ok": False, "error": f"App '{app_name}' is not in the safe allowlist: {sorted(ALLOWED_APPS)}"}
    plat = "darwin" if sys.platform == "darwin" else "win32" if sys.platform == "win32" else "linux"
    cmd = spec[plat]
    try:
        subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return {"ok": True, "app": key, "platform": plat}
    except OSError as exc:
        return {"ok": False, "error": f"Failed to launch {key}: {exc}"}


def gui_click(x: int, y: int) -> dict:
    """CONFIRM: Click at screen coordinates (x, y) using pyautogui when available."""
    try:
        import pyautogui  # type: ignore
        pyautogui.click(x=x, y=y)
        return {"ok": True, "clicked": [x, y]}
    except ImportError:
        return {"ok": False, "error": "GUI automation requires `pyautogui` installed on the desktop host."}
    except Exception as exc:
        return {"ok": False, "error": f"GUI click failed: {exc}"}


def gui_type(text: str) -> dict:
    """CONFIRM: Type text into the currently focused window using pyautogui."""
    try:
        import pyautogui  # type: ignore
        pyautogui.write(text, interval=0.02)
        return {"ok": True, "typed_chars": len(text)}
    except ImportError:
        return {"ok": False, "error": "GUI automation requires `pyautogui` installed on the desktop host."}
    except Exception as exc:
        return {"ok": False, "error": f"GUI type failed: {exc}"}

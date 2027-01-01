"""讓視窗和工作列上的捷徑用同一個身分，Windows 才會合併成一個圖示。

`python taskbar.py --install` 會在開始功能表建立捷徑；`python taskbar.py 捷徑.lnk` 只把身分寫進現成的捷徑。
"""
import ctypes as c
import os
import subprocess
import sys
import time
import uuid
from ctypes import wintypes as w
from pathlib import Path

ROOT = Path(__file__).resolve().parent
APP_ID = "Local.OutsourceHelper"
TITLE = "外包小幫手"


class GUID(c.Structure):
    _fields_ = [("b", c.c_ubyte * 16)]


def guid(s: str) -> GUID:
    return GUID.from_buffer_copy(uuid.UUID(s).bytes_le)


class Key(c.Structure):
    _fields_ = [("fmt", GUID), ("pid", w.DWORD)]


class Variant(c.Structure):  # PROPVARIANT，只用到字串
    _fields_ = [("vt", c.c_ushort), ("r", c.c_ushort * 3), ("text", c.c_wchar_p), ("pad", c.c_void_p)]


STORE = guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99")
APP_KEY = guid("9f4c2855-9f79-4b39-a8d0-e1d42de1d5f3")
ID, COMMAND, ICON, NAME = 5, 2, 3, 4


def method(p, n: int, *types):
    table = c.cast(p, c.POINTER(c.POINTER(c.c_void_p))).contents
    return c.WINFUNCTYPE(c.HRESULT, c.c_void_p, *types)(table[n])


def write(p, values: dict, commit: bool = False) -> None:
    try:
        for pid, text in values.items():
            method(p, 6, c.POINTER(Key), c.POINTER(Variant))(p, Key(APP_KEY, pid), Variant(vt=31, text=text))
        if commit:
            method(p, 7)(p)
    finally:
        c.WINFUNCTYPE(c.c_ulong, c.c_void_p)(c.cast(p, c.POINTER(c.POINTER(c.c_void_p))).contents[2])(p)


def read(p, pid: int) -> str | None:
    v = Variant()
    method(p, 5, c.POINTER(Key), c.POINTER(Variant))(p, Key(APP_KEY, pid), v)
    return v.text if v.vt == 31 else None


def window_store(hwnd: int):
    p = c.c_void_p()
    f = c.WinDLL("shell32").SHGetPropertyStoreForWindow
    f.argtypes, f.restype = [w.HWND, c.c_void_p, c.c_void_p], c.HRESULT
    f(hwnd, c.byref(STORE), c.byref(p))
    return p


def file_store(path: str, flags: int = 2):
    p = c.c_void_p()
    f = c.WinDLL("shell32").SHGetPropertyStoreFromParsingName
    f.argtypes, f.restype = [w.LPCWSTR, c.c_void_p, c.c_int, c.c_void_p, c.c_void_p], c.HRESULT
    f(path, None, flags, c.byref(STORE), c.byref(p))
    return p


def windows() -> list[int]:
    """標題是「外包小幫手」或「某工作｜外包小幫手」、而且是 Chromium（Edge）開的視窗。"""
    u, found = c.WinDLL("user32"), []

    @c.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)
    def each(h, _):
        t, k = c.create_unicode_buffer(200), c.create_unicode_buffer(100)
        u.GetWindowTextW(w.HWND(h), t, 200)
        u.GetClassNameW(w.HWND(h), k, 100)
        if (t.value == TITLE or t.value.endswith("｜" + TITLE)) and k.value == "Chrome_WidgetWin_1" and u.IsWindowVisible(w.HWND(h)):
            found.append(h)
        return True

    u.EnumWindows(each, 0)
    return found


def brand(seconds: float = 12) -> int:
    """等視窗出現後標上身分。Edge 開窗時會寫自己的，所以多看幾秒補寫。"""
    c.WinDLL("ole32").CoInitialize(None)
    values = {COMMAND: f'"{sys.executable}" -X utf8 "{ROOT / "helper.py"}"', NAME: TITLE, ICON: f"{ROOT / '小幫手.ico'},0", ID: APP_ID}
    end, done = time.time() + seconds, set()
    while time.time() < end:
        for h in windows():
            try:
                if read(window_store(h), ID) != APP_ID:
                    write(window_store(h), values)
                done.add(h)
            except OSError:
                pass  # 視窗剛好關掉
        time.sleep(0.3)
    return len(done)


def install() -> str:
    """從工作列釘選時，Windows 要在開始功能表找得到同一個身分的捷徑，才不會退回 Edge 的圖示。"""
    lnk = Path(os.environ["APPDATA"]) / "Microsoft/Windows/Start Menu/Programs" / f"{TITLE}.lnk"
    env = {**os.environ, "L": str(lnk), "E": str(Path(sys.executable).with_name("pythonw.exe")), "D": str(ROOT), "I": f"{ROOT / '小幫手.ico'},0"}
    ps = "$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:L);$s.TargetPath=$env:E;$s.Arguments='-X utf8 helper.py';$s.WorkingDirectory=$env:D;$s.IconLocation=$env:I;$s.Save()"
    subprocess.run(["powershell", "-NoProfile", "-Command", ps], env=env, check=True, creationflags=0x08000000)
    return str(lnk)


if __name__ == "__main__":
    c.WinDLL("ole32").CoInitialize(None)
    install_it = sys.argv[1:] == ["--install"]
    for f in [install()] if install_it else sys.argv[1:]:
        write(file_store(f), {ID: APP_ID}, commit=True)
        if not install_it:
            print(f, read(file_store(f, 0), ID))
    if install_it:
        c.WinDLL("user32").MessageBoxW(None, "開始功能表已經有「外包小幫手」了。\n要放到工作列：在開始功能表找到它，按右鍵選「釘選到工作列」。", TITLE, 0x40)

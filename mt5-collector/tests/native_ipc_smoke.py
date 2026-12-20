"""Disposable Windows runner only. No login, trading calls, or raw journal output."""
import ctypes
import os
import sys
import time
from ctypes import wintypes
from pathlib import Path

import MetaTrader5 as mt5


def inspect_windows(pid):
    user = ctypes.WinDLL("user32")
    callback = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    counts = dict(visible=0, dialogs=0, account_wizard=0)
    user.GetWindowThreadProcessId.argtypes = (wintypes.HWND, ctypes.POINTER(wintypes.DWORD))
    user.IsWindowVisible.argtypes = (wintypes.HWND,)
    user.GetWindowTextW.argtypes = user.GetClassNameW.argtypes = (wintypes.HWND, wintypes.LPWSTR, ctypes.c_int)
    user.PostMessageW.argtypes = (wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

    @callback
    def inspect(hwnd, _):
        owner = wintypes.DWORD()
        user.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        if owner.value != pid or not user.IsWindowVisible(hwnd):
            return True
        counts["visible"] += 1
        title = ctypes.create_unicode_buffer(512)
        kind = ctypes.create_unicode_buffer(128)
        user.GetWindowTextW(hwnd, title, len(title))
        user.GetClassNameW(hwnd, kind, len(kind))
        if kind.value == "#32770":
            counts["dialogs"] += 1
            if title.value.casefold() == "open an account":
                counts["account_wizard"] += 1
                # Cancel only this exact first-run wizard in our disposable process.
                user.PostMessageW(hwnd, 0x0010, 0, 0)  # WM_CLOSE
        return True

    user.EnumWindows(inspect, 0)
    print("Terminal windows:", counts, flush=True)


def journal_status(root):
    logs = sorted((root / "logs").glob("[0-9]*.log"))
    print("Portable terminal journals:", len(logs))
    if logs:
        data = logs[-1].read_bytes()[-65536:]
        body = data.decode("utf-16-le" if b"\x00" in data else "utf-8", errors="ignore").lower()
        print("Terminal journal flags:", {word: word in body for word in (
            "started", "python", "ipc", "authorization", "failed", "debugger", "update", "shutdown"
        )})


def describe_terminal(terminal):
    """Check transport separately from account readiness. Never print user paths."""
    version = mt5.version()
    info = mt5.terminal_info()
    valid_version = (isinstance(version, tuple) and len(version) >= 2
                     and version[0] == 500 and isinstance(version[1], int) and version[1] > 0)
    print("MT5 version response valid:", valid_version)
    if info is None:
        print("Terminal metadata unavailable.")
        return False
    directory = terminal.parent.resolve()
    matches = (Path(info.path).resolve() == directory and Path(info.data_path).resolve() == directory)
    print("Terminal build:", info.build, "portable paths match:", matches, "broker connected:", info.connected)
    return valid_version and info.build == version[1] and matches


def default_probe():
    # Control for portable-mode failure. Use the untouched installer directory.
    terminal = Path(os.environ["ProgramFiles"]) / "MetaTrader 5" / "terminal64.exe"
    try:
        if not mt5.initialize(str(terminal), timeout=30000, portable=False):
            print("Default terminal IPC failed:", mt5.last_error()[0])
            return 1
        print("Default terminal IPC version:", mt5.version())
        return 0 if mt5.version() else 1
    finally:
        mt5.shutdown()


def main():
    if os.environ.get("GITHUB_ACTIONS") != "true":
        raise SystemExit("Only run on the disposable validation runner.")
    if sys.argv[1:] == ["--default"]:
        return default_probe()
    terminal = Path(os.environ["RUNNER_TEMP"]) / "CFPortable" / "terminal64.exe"
    pid = int(os.environ["CF_SMOKE_PID"])
    time.sleep(8)
    inspect_windows(pid)
    time.sleep(2)
    journal_status(terminal.parent)
    started = time.monotonic()
    try:
        if not mt5.initialize(str(terminal), timeout=45000, portable=True):
            error = mt5.last_error()
            print("IPC initialize failed:", error[0], "elapsed seconds:", round(time.monotonic() - started))
            inspect_windows(pid)
            journal_status(terminal.parent)
            # A version response alone never authorizes collection.
            print("Portable transport verified after initialization failure:", describe_terminal(terminal))
            return 1
        return 0 if describe_terminal(terminal) else 1
    finally:
        mt5.shutdown()


if __name__ == "__main__":
    sys.exit(main())

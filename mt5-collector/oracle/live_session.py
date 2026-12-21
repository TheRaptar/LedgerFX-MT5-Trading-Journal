"""Windows Python child, run in an isolated, disposable Wine prefix.

Only a single investor account's credentials/capability arrive over stdin.
The parent's host token is never passed to this process. No history polling.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit

from collect_mt5 import run_collection
from collector.config import CollectorConfig
from collector.event_sync import SIGNAL_NAME, watch_trade_events
from ledgerfx_worker import lookback_days_for


PORTABLE_DIR = Path(r"C:\CurrencyFied\MT5")


def account_status(mt5, job: dict) -> bool | None:
    """True for a verified investor, False for mismatch, None for unavailable."""
    acc = mt5.account_info()
    terminal = mt5.terminal_info()
    if terminal is not None and (not getattr(terminal, "data_path", None)
                                 or Path(terminal.data_path).resolve() != PORTABLE_DIR.resolve()):
        return False
    if acc is not None and (str(acc.login) != str(job["login"])
                            or str(acc.server).casefold() != job["server"].casefold()
                            or (job.get("demoStartup") and acc.trade_mode != 0)
                            or acc.trade_allowed is not False):
        return False
    if acc is None or terminal is None or terminal.connected is not True:
        return None
    return True


def read_only_account(mt5, job: dict) -> bool:
    return account_status(mt5, job) is True


def reconnect(mt5, terminal, job, sleep=time.sleep) -> bool:
    # Only reattach to this portable terminal. Never resubmit a password.
    for attempt in range(3):
        if attempt:
            sleep(5)
        try:
            if not mt5.initialize(path=str(terminal), portable=True, timeout=15_000):
                if mt5.last_error()[0] not in (-10001, -10002, -10003, -10005):
                    return False
                continue
            status = account_status(mt5, job)
            if status is not None:
                return status
        finally:
            mt5.shutdown()
    return False


def start_terminal(terminal, runtime, marker, job):
    demo = job.get("demoStartup") is True
    if demo and (job["server"] != "MetaQuotes-Demo" or not str(job["login"]).isascii()
                 or not str(job["login"]).isdigit() or not job["password"]
                 or any(c in job["password"] for c in "\r\n\0")):
        raise ValueError("Invalid demo startup")
    startup = Path(r"R:\test.ini") if demo else runtime / "startup.ini"
    auth = (f"Login={job['login']}\nServer=MetaQuotes-Demo\nPassword={job['password']}\n"
            if demo else "")
    try:
        with startup.open("x", encoding="utf-16") as f:
            f.write("[Common]\n" + auth + "KeepPrivate=0\nNewsEnable=0\n"
                    "[Charts]\nMaxBars=1000\n"
                    "[Experts]\nEnabled=1\nAllowLiveTrading=0\nAllowDllImport=0\nAccount=0\nProfile=0\n"
                    "[StartUp]\nExpert=CurrencyFiedTradeEvents\n")
            if demo:
                f.write("Symbol=EURUSD\nPeriod=M1\n")
        proc = subprocess.Popen([str(terminal), "/portable", f"/config:{startup}"],
                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(140 if demo else 18):
            if proc.poll() is not None:
                raise RuntimeError("MT5 exited during startup")
            if demo and marker.is_file() and marker.stat().st_size == 8:
                break
            time.sleep(1)
    finally:
        if demo:
            startup.unlink(missing_ok=True)


def main() -> int:
    job = json.loads(sys.stdin.readline())
    terminal = PORTABLE_DIR / "terminal64.exe"
    runtime = Path(r"C:\CurrencyFied\runtime")
    runtime.mkdir(exist_ok=True)
    marker = terminal.parent / "MQL5" / "Files" / SIGNAL_NAME
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.unlink(missing_ok=True)
    heartbeat = runtime / "healthy"
    heartbeat.unlink(missing_ok=True)
    url = urlsplit(job["pushUrl"])
    if url.scheme != "https" or not url.hostname or url.username or url.password:
        return 2
    os.environ["MT5_PORTABLE"] = "1"
    os.environ["LEDGERFX_CANDLES"] = "0"  # keep event-driven uploads small
    import MetaTrader5 as mt5

    # Start the EA on startup, then authorize using the official Python bridge.
    # Verify the fresh marker and exact investor account before any ingest.
    start_terminal(terminal, runtime, marker, job)
    os.environ["CF_LIVE_SESSION_TOKEN"] = job.pop("sessionToken")
    password = job.pop("password")
    try:
        if not mt5.initialize(path=str(terminal), portable=True, login=int(job["login"]),
                              password=password, server=job["server"], timeout=75_000 if job.get('demoStartup') else 120_000):
            return 2
        if not read_only_account(mt5, job):
            return 2
    finally:
        del password
        mt5.shutdown()

    checked_at = float("-inf")

    def health(force: bool = False) -> bool:
        nonlocal checked_at
        if not force and time.monotonic() - checked_at < 20:
            return True
        try:
            if not reconnect(mt5, terminal, job):
                return False
            heartbeat.touch()
            checked_at = time.monotonic()
            return True
        except Exception:
            return False

    # Wait only for the EA's startup/reconnection notification, NOT history.
    deadline = time.monotonic() + 60
    while not marker.is_file() and time.monotonic() < deadline:
        time.sleep(0.5)
    if not marker.is_file() or marker.stat().st_size != 8 or not health(force=True):
        return 2

    def collect(config, **kwargs):
        # Must still be connected to exactly the assigned investor account.
        if not health(force=True):
            return 2
        return run_collection(config, **kwargs)

    config = CollectorConfig(mode="incremental", terminal_path=str(terminal),
                             state_dir=runtime / "state", output_dir=runtime / "exports",
                             lookback_days=lookback_days_for(job.get("since")),
                             confirm_investor_session=True, session_policy="investor_only",
                             expected_account=(str(job["login"]), job["server"]),
                             no_csv=True, push_url=job["pushUrl"], token_env="CF_LIVE_SESSION_TOKEN")
    with open(os.devnull, "w") as out:
        return watch_trade_events(config, marker, run=collect, out=out, health_check=health)


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        # Never dump credentials, request payloads, terminal logs or paths.
        sys.exit(1)

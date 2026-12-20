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


def read_only_account(mt5, job: dict) -> bool:
    acc = mt5.account_info()
    terminal = mt5.terminal_info()
    return (acc is not None and terminal is not None
            and terminal.connected is True
            and bool(getattr(terminal, "data_path", None))
            and Path(terminal.data_path).resolve() == PORTABLE_DIR.resolve()
            and str(acc.login) == str(job["login"])
            and str(acc.server).casefold() == job["server"].casefold()
            and acc.trade_allowed is False)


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
    startup = runtime / "startup.ini"
    # The INI contains no password, account number or token.
    # First chart of the clean prepared profile; do not enable trading or DLLs.
    startup.write_text(
        "[Common]\nKeepPrivate=0\nNewsEnable=0\n"
        "[Charts]\nMaxBars=1000\n"
        "[Experts]\nEnabled=1\nAllowLiveTrading=0\nAllowDllImport=0\nAccount=0\nProfile=0\n"
        "[StartUp]\nExpert=CurrencyFiedTradeEvents\n", encoding="utf-16"
    )
    url = urlsplit(job["pushUrl"])
    if url.scheme != "https" or not url.hostname or url.username or url.password:
        return 2
    os.environ["MT5_PORTABLE"] = "1"
    os.environ["LEDGERFX_CANDLES"] = "0"  # keep event-driven uploads small
    import MetaTrader5 as mt5

    # Start the EA on startup, then authorize using the official Python bridge.
    # Verify the fresh marker and exact investor account before any ingest.
    subprocess.Popen([str(terminal), "/portable", f"/config:{startup}"],
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(18)
    os.environ["CF_LIVE_SESSION_TOKEN"] = job.pop("sessionToken")
    password = job.pop("password")
    try:
        if not mt5.initialize(path=str(terminal), portable=True, login=int(job["login"]),
                              password=password, server=job["server"], timeout=120_000):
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
            if not mt5.initialize(path=str(terminal), portable=True, timeout=15_000):
                return False
            if not read_only_account(mt5, job):
                return False
            heartbeat.touch()
            checked_at = time.monotonic()
            return True
        except Exception:
            return False
        finally:
            mt5.shutdown()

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

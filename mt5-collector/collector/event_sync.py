"""Event-triggered read-only collection; no periodic MT5 history polling.

The MQL5 EA touches a terminal-local marker. A native OS file notification
wakes one serial importer. Events are coalesced, never treated as trade data:
the established incremental collector performs the actual reconciliation.
"""
from __future__ import annotations

import io
import os
import sys
import threading
import time
from dataclasses import replace
from pathlib import Path
from typing import Callable, Optional

from collector.config import CollectorConfig

SIGNAL_NAME = "CurrencyFied.trade-signal"
DEBOUNCE_SECONDS = 0.35
OBSERVER_HEALTH_SECONDS = 5
MAX_RETRY_SECONDS = 300
CANDLE_INTERVAL_SECONDS = 600


def is_marker_event(event, marker: Path) -> bool:
    """Match only native create/modify/rename/close-write for this exact file."""
    if event.is_directory or event.event_type not in {"created", "modified", "moved", "closed"}:
        return False
    normal = lambda p: os.path.normcase(os.path.abspath(os.fsdecode(p)))
    target = normal(marker)
    paths = (getattr(event, "src_path", None), getattr(event, "dest_path", None))
    return any(p and normal(p) == target for p in paths)


def _validate_config(config: CollectorConfig) -> None:
    config.validate()
    if (not config.push_url or not config.confirm_investor_session
            or config.session_policy != "investor_only"
            or config.mode != "incremental" or config.from_date or config.to_date
            or not config.no_csv):
        raise ValueError(
            "Event mode requires a confirmed investor-only incremental HTTPS ingest, "
            "without fixed dates or CSV exports."
        )


def collect_on_signals(
    config: CollectorConfig,
    wake,
    observer_alive: Callable[[], bool],
    *,
    run: Callable[..., int],
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], float] = time.monotonic,
    max_cycles: Optional[int] = None,
    out=None,
) -> int:
    """Initial catch-up, then wait for notifications; failed imports retry until accepted.

    Clear the wake bit before reading. A notification during an import remains
    set, arranging another catch-up. Multiple notifications can share one read.
    A timed wait only checks observer health, never fetches trade history.
    """
    _validate_config(config)
    out = out or sys.stdout
    cycles = failures = 0
    last_candles = float("-inf")
    wake.set()  # initial catch-up after watcher is subscribed
    try:
        while max_cycles is None or cycles < max_cycles:
            if not failures and not wake.wait(OBSERVER_HEALTH_SECONDS):
                if not observer_alive():
                    print("Event watcher stopped; restart after checking MT5/Wine. Managed sync remains the fallback.", file=out)
                    return 1
                continue
            if not observer_alive():
                print("Event watcher stopped; no periodic polling fallback started.", file=out)
                return 1
            wake.clear()
            if not failures:
                sleep(DEBOUNCE_SECONDS)
            started = clock()
            with_candles = started - last_candles >= CANDLE_INTERVAL_SECONDS
            buffer = io.StringIO()
            try:
                code = run(replace(config, skip_candles=not with_candles), output_stream=buffer)
            except Exception:
                code = 1
            cycles += 1
            if code == 2:
                print("Stopped: Investor Password session not confirmed or trading is allowed.", file=out)
                return 2
            if code == 0:
                if with_candles:
                    last_candles = started
                failures = 0
                new_deals = [line.strip() for line in buffer.getvalue().splitlines()
                             if "new deals" in line.lower() or "corrected deals" in line.lower()]
                print("Event import accepted" + (": " + ", ".join(new_deals) if new_deals else "."), file=out, flush=True)
            else:
                failures += 1
                delay = min(MAX_RETRY_SECONDS, 2 ** min(failures, 9))
                print(f"Event import failed; retrying this pending catch-up in {delay}s.", file=out, flush=True)
                if max_cycles is None or cycles < max_cycles:
                    sleep(delay)
        return 0
    except KeyboardInterrupt:
        print("Event sync stopped.", file=out)
        return 0


def watch_trade_events(config: CollectorConfig, signal_path: Path, *, run: Callable[..., int], out=None, health_check: Callable[[], bool] = lambda: True) -> int:
    """Use Windows native directory notifications (Wine support must be tested)."""
    out = out or sys.stdout
    observer = None
    try:
        _validate_config(config)
        path = Path(signal_path).resolve(strict=True)
        if not path.is_file() or path.name != SIGNAL_NAME:
            raise ValueError("Select the EA-created CurrencyFied.trade-signal file under the terminal's MQL5/Files.")
        if sys.platform != "win32":
            raise ValueError("Run with Windows Python, in the same Wine prefix if on Linux.")
        # Explicit backend: never silently select watchdog's PollingObserver.
        from watchdog.events import FileSystemEventHandler
        from watchdog.observers.read_directory_changes import WindowsApiObserver

        wake = threading.Event()

        class Handler(FileSystemEventHandler):
            def on_any_event(self, event):
                if is_marker_event(event, path):
                    wake.set()

        observer = WindowsApiObserver()
        observer.schedule(Handler(), str(path.parent), recursive=False)
        observer.start()
        print("CurrencyFied event sync: waiting for MT5 transaction notifications after initial catch-up.", file=out)

        def alive():
            return observer.is_alive() and bool(observer.emitters) and all(e.is_alive() for e in observer.emitters) and health_check()

        return collect_on_signals(config, wake, alive, run=run, out=out)
    except (ImportError, OSError, ValueError, RuntimeError) as exc:
        # Do not print paths, account data, tokens or dependency internals.
        print(f"Event sync could not start ({type(exc).__name__}). Check the event EA, marker and native watchdog installation.", file=out)
        return 1
    except KeyboardInterrupt:
        return 0
    finally:
        if observer is not None and observer.is_alive():
            observer.stop()
            observer.join(timeout=5)


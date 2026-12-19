#!/usr/bin/env python3
"""Check read-only MT5 IPC using Windows Python inside the terminal's Wine prefix.

No broker credentials, uploads, orders, or history reads. MT5 initialize may
start the specified terminal. Open it and confirm investor login first.
"""
import argparse
import sys


def probe(mt5, terminal_path, timeout_ms):
    try:
        if not mt5.initialize(terminal_path, timeout=timeout_ms):
            err = mt5.last_error()
            print(f"IPC unavailable (MT5 error code {err[0]}).", file=sys.stderr)
            return 3
        info = mt5.account_info()
        if info is None:
            print("IPC available, but no account session is visible.", file=sys.stderr)
            return 4
        if getattr(info, "trade_allowed", None) is not False:
            print("Stop: MT5 did not report account trading disabled.", file=sys.stderr)
            return 5
        print("IPC available and account trading is disabled.")
        print("Confirm the Investor Password login in MT5 before starting collection.")
        return 0
    finally:
        mt5.shutdown()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--terminal-path", required=True, help="Windows path to terminal64.exe")
    parser.add_argument("--timeout-ms", type=int, default=15000)
    args = parser.parse_args()
    if not 1000 <= args.timeout_ms <= 60000:
        parser.error("--timeout-ms must be between 1000 and 60000")
    if sys.platform != "win32":
        print("Run this with Windows Python in the MT5 Wine prefix.", file=sys.stderr)
        return 2
    try:
        import MetaTrader5 as mt5
    except ImportError:
        print("Install MetaTrader5 in this Windows Python environment.", file=sys.stderr)
        return 2
    return probe(mt5, args.terminal_path, args.timeout_ms)


if __name__ == "__main__":
    raise SystemExit(main())

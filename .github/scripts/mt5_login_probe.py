"""CI-only helper: ask the already-running MT5 terminal to log in through the official Python bridge.

Unlike the config-file login, this returns a concrete error code when the broker refuses, which is
turned into an actionable explanation. Credentials come from the environment only and are never printed.
It always exits 0 so the collector step still runs and reports its own result; the verdict is written to
the job summary.
"""
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "mt5-collector"))

import MetaTrader5 as mt5  # noqa: E402

from collector.mt5_client import explain_mt5_error  # noqa: E402


def summary(line: str) -> None:
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    print(line)
    if path:
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(line + "\n\n")


path = os.environ["MT5_TERMINAL"]
login = int(os.environ["MT5_LOGIN"])
password = os.environ["MT5_PASSWORD"]
server = os.environ["MT5_SERVER"]

verdict = None
for attempt in range(1, 4):
    ok = mt5.initialize(path=path, login=login, password=password, server=server, portable=True, timeout=120000)
    err = mt5.last_error()
    print(f"attempt {attempt}: initialize ok={ok} last_error={err}")
    if ok:
        info = mt5.terminal_info()
        acc = mt5.account_info()
        connected = bool(getattr(info, "connected", False))
        can_trade = bool(getattr(acc, "trade_allowed", False))
        print("terminal connected:", connected, "| account found:", acc is not None,
              "| server matches:", getattr(acc, "server", None) == server)
        mt5.shutdown()
        if can_trade:
            verdict = (
                "**MT5 login OK, but this credential can trade.** The collector will refuse it unless the "
                "policy is `allow_trading_session`. Prefer your broker's Investor password; prop firms "
                "without one can opt in (repository variable `MT5_SESSION_POLICY`)."
            )
        else:
            verdict = "**MT5 login OK (read-only Investor session).**"
        break
    mt5.shutdown()
    verdict = f"**MT5 login failed:** {explain_mt5_error(err)} (raw: `{err}`)"
    time.sleep(20)

summary(verdict or "MT5 login probe produced no result.")
sys.exit(0)

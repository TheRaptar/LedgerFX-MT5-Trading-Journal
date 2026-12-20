"""Manual CI validation only. No history, orders, screenshots, uploads or account logs."""
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from ledgerfx_worker import mt5_login
from collector.event_sync import SIGNAL_NAME


def validate(mt5, terminal, job, marker, sleep=time.sleep):
    if (job["server"] != "MetaQuotes-Demo" or not job["login"].isascii()
            or not job["login"].isdigit() or int(job["login"]) <= 0):
        return False
    if not mt5.initialize(path=str(terminal), portable=True, timeout=15000):
        print("Could not reattach to the demo terminal.")
        return False
    try:
        for _ in range(60):
            account = mt5.account_info()
            info = mt5.terminal_info()
            if (not account or not info or info.connected is not True
                    or account.trade_mode != getattr(mt5, 'ACCOUNT_TRADE_MODE_DEMO', 0)
                    or account.trade_allowed is not False
                    or str(account.login) != job["login"] or account.server != job["server"]
                    or Path(info.data_path).resolve() != terminal.parent.resolve()
                    or Path(info.path).resolve() != terminal.parent.resolve()):
                print("Account, demo, investor or terminal isolation check failed.")
                return False
            if marker.is_file() and marker.stat().st_size == 8:
                print("Verified demo investor session and fresh EA startup marker.")
                return True
            sleep(1)
        print("Investor IPC passed but EA startup marker was absent.")
        return False
    finally:
        mt5.shutdown()


def main():
    import subprocess
    job = dict(login=os.environ.pop("DEMO_LOGIN", ""), server=os.environ.pop("DEMO_SERVER", ""),
               password=os.environ.pop("DEMO_INVESTOR", ""))
    if (os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("GITHUB_REF") != "refs/heads/main"
            or os.environ.get("GITHUB_EVENT_NAME") != "workflow_dispatch"
            or not job["password"] or job["server"] != "MetaQuotes-Demo"
            or not job["login"].isascii() or not job["login"].isdigit() or int(job["login"]) <= 0):
        print("Use manual dispatch on main with all three demo secrets.")
        return 1
    import MetaTrader5 as mt5
    from shutil import copy2, copytree
    root = Path(os.environ["RUNNER_TEMP"])
    base = root / "CFInvestor"
    copytree(Path(os.environ["ProgramFiles"]) / "MetaTrader 5", base)
    terminal = base / "terminal64.exe"
    experts = base / "MQL5" / "Experts"
    experts.mkdir(parents=True, exist_ok=True)
    copy2(root / "CFValidation" / "CurrencyFiedTradeEvents.ex5", experts)
    marker = base / "MQL5" / "Files" / SIGNAL_NAME
    marker.parent.mkdir(parents=True, exist_ok=True)
    marker.unlink(missing_ok=True)
    startup = root / "CFInvestor.ini"
    startup.write_text(
        "[Common]\nKeepPrivate=0\nNewsEnable=0\n"
        "[Experts]\nEnabled=1\nAllowLiveTrading=0\nAllowDllImport=0\nAccount=0\nProfile=0\n"
        "[StartUp]\nExpert=CurrencyFiedTradeEvents\nSymbol=EURUSD\nPeriod=M1\n",
        encoding="utf-16")
    os.environ["MT5_PORTABLE"] = "1"
    process = subprocess.Popen([str(terminal), "/portable", f"/config:{startup}"],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    time.sleep(8)
    if process.poll() is not None:
        return 1
    ok, error, trading = mt5_login(job, str(terminal), mt5, attempts=2)
    job["password"] = ""
    if not ok or trading:
        print("Investor login refused.", error[0] if isinstance(error, tuple) and type(error[0]) is int else "")
        return 1
    return 0 if validate(mt5, terminal, job, marker) else 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        print("Demo validation stopped. No terminal diagnostics exported.")
        sys.exit(1)

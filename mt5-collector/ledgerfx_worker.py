"""LedgerFX managed-sync worker (runs on a Windows machine with the MT5 terminal installed).

It holds NO user credentials. Each run it asks LedgerFX which accounts are due (`/api/worker/claim`), receives
each account's login for that moment only, logs the terminal in, pulls history READ-ONLY with the existing
collector, pushes it to LedgerFX, and reports the result per account. One account failing never stops the rest.

Environment:
  LEDGERFX_URL      e.g. https://currencyfied.com
  WORKER_TOKEN      the single worker secret shared with LedgerFX
  MT5_TERMINAL      path to terminal64.exe
  MT5_PORTABLE      "1" when the terminal runs in portable mode (GitHub runner)
Passwords are never printed, written to disk or placed on command lines.
"""
from __future__ import annotations

import io
import json
import math
import os
import sys
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

sys.path.insert(0, str(Path(__file__).resolve().parent))

from collector.config import CollectorConfig  # noqa: E402

LOG_KEYWORDS = ("authoriz", "network", "connect", "invalid", "account", "server", "login", "expired", "disabled")


USER_AGENT = "LedgerFX-Worker/1.0 (+https://github.com/TheRaptar/LedgerFX-MT5-Trading-Journal)"


def _error_hint(exc: "urllib.error.HTTPError") -> str:
    """Short, secret-free hint from the response body (never includes request headers or the token)."""
    try:
        body = exc.read(300).decode("utf-8", errors="replace")
    except Exception:  # noqa: BLE001
        return ""
    body = " ".join(body.split())[:200]
    return f" - {body}" if body else ""


class WorkerApi:
    def __init__(self, base_url: str, token: str, timeout: int = 60) -> None:
        base = base_url.rstrip("/")
        if not (base.startswith("https://") or base.startswith("http://localhost") or base.startswith("http://127.0.0.1")):
            raise ValueError("LEDGERFX_URL must be https:// (http only for localhost).")
        self.base = base
        self._token = token
        self._timeout = timeout

    def _post(self, path: str, body: Dict[str, Any]) -> Dict[str, Any]:
        req = urllib.request.Request(
            self.base + path,
            data=json.dumps(body).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                # Cloudflare rejects the default "Python-urllib" agent (error 1010 / HTTP 403).
                "User-Agent": USER_AGENT,
                "Authorization": f"Bearer {self._token}",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as resp:
                return json.loads(resp.read().decode("utf-8") or "{}")
        except urllib.error.HTTPError as exc:
            raise RuntimeError(f"LedgerFX returned HTTP {exc.code} for {path}{_error_hint(exc)}") from None

    def claim(self, max_jobs: int = 10) -> List[Dict[str, Any]]:
        return list(self._post("/api/worker/claim", {"max": max_jobs}).get("jobs", []))

    def report(self, payload: Dict[str, Any]) -> None:
        self._post("/api/worker/report", payload)

    def ingest_url(self, job: Dict[str, Any]) -> str:
        return f"{self.base}/api/worker/ingest/{job['storeName']}/{job['accountId']}"


def read_terminal_log_tail(terminal_path: Optional[str], max_lines: int = 40) -> str:
    """Last connection-related lines from the terminal's own log (UTF-16), used to tell failure causes apart."""
    if not terminal_path:
        return ""
    logs = Path(terminal_path).parent / "logs"
    try:
        files = sorted(logs.glob("*.log"), key=lambda p: p.stat().st_mtime, reverse=True)
        if not files:
            return ""
        text = files[0].read_bytes().decode("utf-16", errors="ignore") if files[0].read_bytes()[:2] in (b"\xff\xfe", b"\xfe\xff") else files[0].read_text(errors="ignore")
    except OSError:
        return ""
    lines = [ln.strip() for ln in text.splitlines() if any(k in ln.lower() for k in LOG_KEYWORDS) and "compil" not in ln.lower()]
    return "\n".join(lines[-max_lines:])[-3500:]


def redact(text: str, secret: str) -> str:
    return text.replace(secret, "***") if secret else text


def lookback_days_for(since_iso: Optional[str], now: Optional[datetime] = None) -> int:
    """Days to re-read: from the last sync with a 2-day overlap (ingest is duplicate-safe), at least 3, at most 365."""
    if not since_iso:
        return 30
    try:
        since = datetime.fromisoformat(since_iso.replace("Z", "+00:00"))
    except ValueError:
        return 30
    delta = ((now or datetime.now(timezone.utc)) - since).total_seconds() / 86400
    return int(min(365, max(3, math.ceil(delta) + 2)))


def mt5_login(job: Dict[str, Any], terminal_path: Optional[str], mt5: Any, attempts: int = 3, sleep: Callable[[float], None] = time.sleep):
    """Log the terminal into this account via the official Python bridge. Returns (ok, mt5_error, tradeAllowed)."""
    last_err: Any = None
    for attempt in range(1, attempts + 1):
        kwargs: Dict[str, Any] = dict(login=int(job["login"]), password=job["password"], server=job["server"], timeout=120000)
        if terminal_path:
            kwargs["path"] = terminal_path
        if os.environ.get("MT5_PORTABLE") == "1":
            kwargs["portable"] = True
        ok = mt5.initialize(**kwargs)
        last_err = mt5.last_error()
        if ok:
            acc = mt5.account_info()
            trade_allowed = bool(getattr(acc, "trade_allowed", False))
            mt5.shutdown()
            return True, None, trade_allowed
        mt5.shutdown()
        code = last_err[0] if isinstance(last_err, (tuple, list)) and last_err else None
        if code in (-6, -2):  # authorization failed / invalid params: retrying will not help
            break
        if attempt < attempts:
            sleep(20)
    return False, last_err, False


def process_job(
    job: Dict[str, Any],
    api: WorkerApi,
    *,
    mt5: Any,
    collect: Callable[[CollectorConfig, io.StringIO], int],
    terminal_path: Optional[str] = None,
    state_root: Optional[Path] = None,
    sleep: Callable[[float], None] = time.sleep,
) -> Dict[str, Any]:
    """Run one account. Always returns the report payload; never raises."""
    base = {"storeName": job["storeName"], "accountId": job["accountId"]}
    password = job.get("password", "")
    try:
        ok, err, trade_allowed = mt5_login(job, terminal_path, mt5, sleep=sleep)
        if not ok:
            code = err[0] if isinstance(err, (tuple, list)) and err else None
            return {**base, "ok": False, "mt5Code": code, "terminalLog": redact(read_terminal_log_tail(terminal_path), password),
                    "detail": redact(f"MT5 last_error={err}", password)}
        if trade_allowed and job.get("sessionPolicy") != "allow_trading_session":
            return {**base, "ok": False, "errorCode": "trade_session_refused", "detail": "Session allows trading but only a read-only login was approved."}

        state_dir = (state_root or Path(tempfile.mkdtemp(prefix="lfx-state-"))) / job["accountId"]
        os.environ["LEDGERFX_WORKER_PUSH_TOKEN"] = os.environ.get("WORKER_TOKEN", "")
        config = CollectorConfig(
            mode="full" if not job.get("since") else "incremental",
            output_dir=state_dir / "out",
            state_dir=state_dir / "state",
            terminal_path=terminal_path,
            lookback_days=lookback_days_for(job.get("since")),
            confirm_investor_session=True,
            push_url=api.ingest_url(job),
            token_env="LEDGERFX_WORKER_PUSH_TOKEN",
            no_csv=True,
            session_policy=job.get("sessionPolicy", "investor_only"),
        )
        out = io.StringIO()
        code = collect(config, out)
        text = redact(out.getvalue(), password)
        if code == 0:
            return {**base, "ok": True}
        if code == 2:
            return {**base, "ok": False, "errorCode": "trade_session_refused", "detail": text[-300:]}
        lowered = text.lower()
        if "rejected" in lowered or "mismatch" in lowered or "push" in lowered:
            return {**base, "ok": False, "errorCode": "ingest_rejected", "detail": text[-400:]}
        return {**base, "ok": False, "terminalLog": read_terminal_log_tail(terminal_path), "detail": text[-400:]}
    except Exception as exc:  # one broken account must never stop the others
        return {**base, "ok": False, "detail": redact(f"{type(exc).__name__}: {exc}", password)[:300]}


def run(api: WorkerApi, *, mt5: Any, collect: Callable[[CollectorConfig, io.StringIO], int], terminal_path: Optional[str],
        max_rounds: int = 5, budget_seconds: int = 17 * 60, sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic) -> Dict[str, int]:
    started = clock()
    done = failed = 0
    for _ in range(max_rounds):
        if clock() - started > budget_seconds:
            break
        jobs = api.claim(10)
        if not jobs:
            break
        for job in jobs:
            if clock() - started > budget_seconds:
                break  # unprocessed jobs stay leased and are retried by the next run
            report = process_job(job, api, mt5=mt5, collect=collect, terminal_path=terminal_path, sleep=sleep)
            print(f"account {job['login']} @ {job['server']} ({job['passwordType']}): {'ok' if report['ok'] else 'FAILED ' + str(report.get('errorCode') or report.get('mt5Code') or 'error')}")
            if not report["ok"] and report.get("detail"):
                print(f"  detail: {str(report['detail'])[-400:]}")  # already redacted of the account password
            try:
                api.report(report)
            except Exception as exc:
                print(f"  could not report result: {exc}")
            done += 1 if report["ok"] else 0
            failed += 0 if report["ok"] else 1
    print(f"worker finished: {done} synced, {failed} failed")
    return {"synced": done, "failed": failed}


def main() -> int:
    url = os.environ.get("LEDGERFX_URL", "")
    token = os.environ.get("WORKER_TOKEN", "")
    if not url or not token:
        print("LEDGERFX_URL and WORKER_TOKEN are required.")
        return 1
    import MetaTrader5 as mt5  # type: ignore[import-not-found]
    from collect_mt5 import run_collection

    api = WorkerApi(url, token)
    summary = run(api, mt5=mt5, collect=lambda cfg, out: run_collection(cfg, output_stream=out),
                  terminal_path=os.environ.get("MT5_TERMINAL"))
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if path:
        with open(path, "a", encoding="utf-8") as fh:
            fh.write(f"### LedgerFX sync\n\nSynced **{summary['synced']}**, failed **{summary['failed']}** (failures are shown to each user with the reason).\n")
    return 0  # per-account failures are reported to users, not treated as a broken run


if __name__ == "__main__":
    sys.exit(main())

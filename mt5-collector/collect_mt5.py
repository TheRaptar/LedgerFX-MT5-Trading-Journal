#!/usr/bin/env python3
"""
LedgerFX Standalone Periodic MT5 Data Collector (Method 5)

Connects strictly read-only to your already-running Windows MetaTrader 5 Desktop terminal
using the official MetaTrader5 Python package and exports LedgerFX-compatible CSV files locally.

Safeguards:
- Never requests, stores, transmits, or logs any MT5 Master or Investor password.
- Never performs trading, order placement, modification, copying, or account management.
- Makes zero network requests by default. Only if you pass --push-url does it send history (never
  passwords) over HTTPS to YOUR OWN LedgerFX server, authenticated by a revocable per-account token.
- Displays a clear Investor Password session verification warning and requires explicit
  manual confirmation before reading real account history (unless explicitly acknowledged
  for scheduled runs via --confirm-investor-session).
- Separates exports and checkpoints strictly by (broker_server, account_login).
- Never silently overwrites existing exports or checkpoint files.
"""

from __future__ import annotations

import argparse
import io
import os
import sys
import time
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Callable, Optional, Sequence

from collector.config import (
    AccountNamespace,
    CollectorConfig,
    DEFAULT_CHUNK_DAYS,
    DEFAULT_FULL_HISTORY_START_YEAR,
    DEFAULT_LOOKBACK_DAYS,
    SESSION_POLICIES,
)
from collector.candles import collect_and_push as collect_and_push_candles
from collector.exporter import export_collection_bundle
from collector.mt5_client import (
    AccountSnapshot,
    MT5BackendProtocol,
    MT5CollectorError,
    ReadOnlyMT5Client,
)
from collector.payload import (
    build_account_info,
    build_deal_rows,
    build_open_position_rows,
    collection_stats,
    positions_missing_entry,
)
from collector.pusher import (
    DEFAULT_TOKEN_ENV,
    PushError,
    PushSummary,
    push_in_chunks,
    read_ingest_token,
    validate_push_url,
)
from collector.sample_generator import write_synthetic_sample_directory
from collector.state import load_checkpoint, save_checkpoint_with_backup


def _parse_iso_date(value: str) -> datetime:
    cleaned = value.strip()
    for fmt in ("%Y-%m-%d", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M:%SZ"):
        try:
            dt = datetime.strptime(cleaned, fmt)
            return dt.replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    raise argparse.ArgumentTypeError(
        f"Invalid date '{value}'. Expected YYYY-MM-DD (for example: 2025-01-01)."
    )


def format_session_verification_notice(snapshot: AccountSnapshot) -> str:
    """
    Build a clear operator warning explaining that trade_allowed alone does NOT prove
    Investor Password access, and showing the exact detected session details.
    """
    lines = [
        "=" * 76,
        "MT5 SESSION VERIFICATION — MANUAL INVESTOR PASSWORD CHECK REQUIRED",
        "=" * 76,
        f"  Detected Account Login : {snapshot.login}",
        f"  Broker / Company       : {snapshot.company}",
        f"  Broker Server          : {snapshot.server}",
        f"  Account Currency       : {snapshot.currency}",
        f"  Account trade_allowed  : {snapshot.trade_allowed}",
        f"  Terminal trade_allowed : {snapshot.terminal_trade_allowed}",
        "-" * 76,
        "IMPORTANT SECURITY NOTICE:",
        "  1. The MT5 'trade_allowed' flag alone does NOT prove that this terminal is",
        "     logged in with a read-only Investor Password (for example, disabled",
        "     Algo Trading or broker restrictions can also report trade_allowed=False).",
    ]
    if snapshot.trade_allowed:
        lines.extend(
            [
                "  2. WARNING: account.trade_allowed is True, which strongly indicates this",
                "     MT5 terminal may be logged in with your MASTER trading password!",
                "     Switch MT5 to your read-only Investor Password before continuing.",
            ]
        )
    else:
        lines.extend(
            [
                "  2. Even though account.trade_allowed is False, confirm inside MT5",
                "     (File -> Login to Trade Account) that you signed in using your",
                "     read-only Investor Password.",
            ]
        )
    lines.extend(
        [
            "  3. This collector performs strictly READ-ONLY local exports and never",
            "     requests, stores, transmits, or logs any password.",
            "=" * 76,
        ]
    )
    return "\n".join(lines)


TRADING_SESSION_ABORT_HELP = (
    "ABORTED: this MT5 session can place trades (account.trade_allowed is True), so it is not a read-only\n"
    "Investor-password session. Nothing was read or sent.\n"
    "  Fix 1 (best): log in with the account's INVESTOR password (read-only). Most brokers show it in the\n"
    "                client portal; many let you reset it there.\n"
    "  Fix 2 (prop firms / brokers with NO investor password): re-run with --session-policy\n"
    "                allow_trading_session. The collector never sends orders (enforced by tests), but the\n"
    "                password you stored could trade if it leaked, so use a demo/challenge account where possible."
)

TRADING_SESSION_WARNING = (
    "WARNING: running with --session-policy allow_trading_session. This session can place trades.\n"
    "         This collector only READS history and contains no order-sending code, but protect the\n"
    "         credential: keep it only in encrypted secrets, rotate it if exposed, and prefer an\n"
    "         Investor password whenever your broker offers one."
)


def verify_operator_confirmation(
    snapshot: AccountSnapshot,
    confirm_flag: bool,
    input_fn: Callable[[str], str] = input,
    output_stream=None,
    allow_trading_session: bool = False,
) -> tuple[bool, str]:
    """
    Require explicit manual confirmation before reading real account history.
    Returns (confirmed, confirmation_method).
    """
    out = output_stream or sys.stdout
    print(format_session_verification_notice(snapshot), file=out)

    if confirm_flag:
        if snapshot.trade_allowed and allow_trading_session:
            print(TRADING_SESSION_WARNING, file=out)
            return True, "cli_flag_trading_session_allowed"
        if snapshot.trade_allowed:
            print(TRADING_SESSION_ABORT_HELP, file=out)
            return False, "rejected_trade_allowed_true"
        print(
            "Unattended confirmation flag (--confirm-investor-session) supplied and "
            "account.trade_allowed is False. Proceeding with read-only local collection.",
            file=out,
        )
        return True, "cli_flag_confirmed"

    if not sys.stdin.isatty() and input_fn is input:
        print(
            "ABORTED: Interactive terminal required for manual Investor Password confirmation.\n"
            "Run from Windows Command Prompt/PowerShell to confirm interactively, or pass\n"
            "--confirm-investor-session only after verifying your MT5 Investor Password session.",
            file=out,
        )
        return False, "non_interactive_abort"

    prompt = (
        f"Confirm that MT5 account #{snapshot.login} on '{snapshot.server}' is logged in\n"
        "with your read-only INVESTOR PASSWORD. Type YES to proceed (anything else cancels): "
    )
    try:
        answer = input_fn(prompt).strip()
    except (EOFError, KeyboardInterrupt):
        print("\nCollection cancelled by user.", file=out)
        return False, "user_cancelled"

    if answer != "YES":
        print("Collection cancelled. No account history was read or written.", file=out)
        return False, "user_declined"

    return True, "interactive_yes"


def compute_fetch_window(
    config: CollectorConfig,
    last_deal_server_epoch: int,
    now_utc: datetime,
) -> tuple[datetime, datetime]:
    """Determine (date_from, date_to) for incremental vs full collection."""
    # Add a 1-day forward buffer because MT5 broker server time may be ahead of UTC (e.g. GMT+2/GMT+3).
    date_to = config.to_date or (now_utc + timedelta(days=1))

    if config.from_date is not None:
        return config.from_date, date_to

    if config.mode == "incremental" and last_deal_server_epoch > 0:
        last_dt = datetime.fromtimestamp(last_deal_server_epoch, tz=timezone.utc)
        date_from = last_dt - timedelta(days=config.lookback_days)
        return date_from, date_to

    # Full history or first-ever incremental run with no prior checkpoint
    return datetime(DEFAULT_FULL_HISTORY_START_YEAR, 1, 1, tzinfo=timezone.utc), date_to


def run_collection(
    config: CollectorConfig,
    backend: Optional[MT5BackendProtocol] = None,
    input_fn: Callable[[str], str] = input,
    output_stream=None,
    now_utc: Optional[datetime] = None,
) -> int:
    """Execute one local read-only MT5 collection cycle and print a clear report."""
    out = output_stream or sys.stdout
    config.validate()
    run_now = now_utc or datetime.now(timezone.utc)

    push_url: Optional[str] = None
    push_token = ""
    if config.push_url:
        try:
            push_url = validate_push_url(config.push_url)
            push_token = read_ingest_token(config.token_env, config.token_file)
        except (ValueError, PushError) as exc:
            print(f"LEDGERFX PUSH CONFIGURATION ERROR: {exc}", file=out)
            return 1

    try:
        with ReadOnlyMT5Client(terminal_path=config.terminal_path, backend=backend) as client:
            snapshot = client.get_account_snapshot(require_trade_flag=config.expected_account is not None)

            def matches_lease(account):
                login, server = config.expected_account
                return (account.login == login and account.server.casefold() == server.casefold()
                        and account.connected and not account.trade_allowed)

            if config.expected_account and not matches_lease(snapshot):
                return 2

            confirmed, confirmation_method = verify_operator_confirmation(
                snapshot=snapshot,
                confirm_flag=config.confirm_investor_session,
                input_fn=input_fn,
                output_stream=out,
                allow_trading_session=config.session_policy == "allow_trading_session",
            )
            if not confirmed:
                return 2

            namespace = AccountNamespace(
                broker_server=snapshot.server,
                account_login=snapshot.login,
            )
            checkpoint = load_checkpoint(config.state_dir, namespace)
            date_from, date_to = compute_fetch_window(
                config=config,
                last_deal_server_epoch=checkpoint.last_deal_server_epoch,
                now_utc=run_now,
            )

            raw_deals = client.get_history_deals(date_from, date_to, chunk_days=config.chunk_days)
            raw_orders = client.get_history_orders(date_from, date_to, chunk_days=config.chunk_days)
            open_positions = client.get_open_positions()

            push_summary: Optional[PushSummary] = None
            push_warnings: list[str] = []
            if push_url:
                # Push mode: a trading-enabled session is never acceptable, regardless of confirmation.
                if snapshot.trade_allowed and config.session_policy != "allow_trading_session":
                    print(TRADING_SESSION_ABORT_HELP, file=out)
                    return 2
                # Recover original SL/TP for positions opened before the fetch window.
                missing = positions_missing_entry(raw_deals)
                extra_orders = client.get_orders_for_positions(missing) if missing else []
                deal_rows, balance_rows, push_warnings = build_deal_rows(
                    raw_deals, list(raw_orders) + list(extra_orders)
                )
                # Discard the batch if the terminal changed accounts during history reads.
                if config.expected_account and not matches_lease(client.get_account_snapshot(require_trade_flag=True)):
                    return 2
                push_summary = push_in_chunks(
                    push_url,
                    push_token,
                    build_account_info(snapshot),
                    deal_rows,
                    balance_rows,
                    build_open_position_rows(open_positions),
                )
                # Best-effort, read-only historical candles for the chart. Never allowed to fail a trade sync.
                if os.environ.get("LEDGERFX_CANDLES", "1").strip() != "0" and not config.skip_candles:
                    try:
                        be = client._load_backend()
                        cs = collect_and_push_candles(
                            be, push_url, push_token, raw_deals, open_positions, int(run_now.timestamp())
                        )
                        print(
                            f"  candles: {cs.windows} windows, {cs.bars_sent} bars sent, "
                            f"{cs.bars_stored} stored, {cs.bars_rejected} rejected, {cs.skipped} skipped",
                            file=out,
                        )
                        for note in cs.notes[:5]:
                            print(f"  candles note: {note}", file=out)
                    except Exception as exc:  # noqa: BLE001
                        print(f"  candles skipped: {exc.__class__.__name__}: {str(exc)[:160]}", file=out)

            if config.no_csv and push_summary is not None:
                artifacts = None
                highest_deal, highest_order, last_epoch = collection_stats(raw_deals, raw_orders)
            else:
                artifacts = export_collection_bundle(
                    output_dir=config.output_dir,
                    namespace=namespace,
                    snapshot=snapshot,
                    raw_deals=raw_deals,
                    raw_orders=raw_orders,
                    open_positions=open_positions,
                    mode=config.mode,
                    previous_highest_deal_ticket=checkpoint.highest_deal_ticket,
                    previous_highest_order_ticket=checkpoint.highest_order_ticket,
                    now_utc=run_now,
                    investor_session_confirmation_method=confirmation_method,
                )
                highest_deal = artifacts.highest_deal_ticket
                highest_order = artifacts.highest_order_ticket
                last_epoch = artifacts.last_deal_server_epoch

            # Checkpoint only moves after the data is safely delivered (CSV written and/or push confirmed).
            checkpoint.highest_deal_ticket = max(checkpoint.highest_deal_ticket, highest_deal)
            checkpoint.highest_order_ticket = max(checkpoint.highest_order_ticket, highest_order)
            if last_epoch > checkpoint.last_deal_server_epoch:
                checkpoint.last_deal_server_epoch = last_epoch
            checkpoint.last_collection_utc = run_now.strftime("%Y-%m-%dT%H:%M:%SZ")
            checkpoint.last_mode = config.mode
            checkpoint.total_runs += 1
            if artifacts is not None:
                checkpoint.last_deals_export_file = str(artifacts.deals_csv)

            cp_path, cp_backup = save_checkpoint_with_backup(
                state_dir=config.state_dir,
                namespace=namespace,
                checkpoint=checkpoint,
                now_utc=run_now,
            )

            print("", file=out)
            print("=" * 76, file=out)
            print("LEDGERFX MT5 COLLECTION REPORT — SUCCESS", file=out)
            print("=" * 76, file=out)
            print(f"  Account           : #{snapshot.login} ({snapshot.company})", file=out)
            print(f"  Broker Server     : {snapshot.server}", file=out)
            print(f"  Collection Mode   : {config.mode}", file=out)
            print(
                "  Session Type      : "
                + ("trading-enabled credential (read-only use, explicitly allowed)" if snapshot.trade_allowed else "read-only (Investor)"),
                file=out,
            )
            print(f"  History Window    : {date_from.strftime('%Y-%m-%d')} -> {date_to.strftime('%Y-%m-%d')} (UTC)", file=out)
            if artifacts is not None:
                print(f"  Deals Exported    : {artifacts.deals_exported} ({artifacts.trade_deals_exported} trade, {artifacts.balance_ops_exported} balance ops)", file=out)
                print(f"  Orders Exported   : {artifacts.orders_exported}", file=out)
                print(f"  Open Positions    : {artifacts.open_positions_exported}", file=out)
            print(f"  Highest Ticket    : #{highest_deal}", file=out)
            if push_summary is not None:
                print("-" * 76, file=out)
                print("  PUSHED TO LEDGERFX (duplicate-safe):", file=out)
                print(f"    New deals        : {push_summary.deals_inserted}", file=out)
                print(f"    Corrected deals  : {push_summary.deals_updated}", file=out)
                print(f"    Already present  : {push_summary.deals_unchanged}", file=out)
                print(f"    Rejected rows    : {push_summary.deals_rejected}", file=out)
                print(f"    New balance ops  : {push_summary.balance_ops_inserted}", file=out)
                if push_summary.open_positions is not None:
                    print(f"    Open positions   : {push_summary.open_positions}", file=out)
                if push_summary.reconciliation:
                    rec = push_summary.reconciliation
                    print(
                        f"    Balance check    : broker {rec.get('reportedBalance')} vs imported "
                        f"{rec.get('computedBalance')} (difference {rec.get('difference')})",
                        file=out,
                    )
            if artifacts is not None:
                print("-" * 76, file=out)
                print(f"  LedgerFX Deals CSV: {artifacts.deals_csv}", file=out)
                print(f"  Account Info CSV  : {artifacts.account_info_csv}", file=out)
                print(f"  Open Positions CSV: {artifacts.open_positions_csv}", file=out)
                print(f"  Orders CSV        : {artifacts.orders_csv}", file=out)
                print(f"  Run Report JSON   : {artifacts.report_json}", file=out)
            print(f"  Checkpoint File   : {cp_path}", file=out)
            if cp_backup:
                print(f"  Checkpoint Backup : {cp_backup}", file=out)
            all_warnings = (artifacts.warnings if artifacts is not None else []) + push_warnings
            if push_summary is not None:
                all_warnings += push_summary.rejections
            if all_warnings:
                print("-" * 76, file=out)
                print("  Warnings:", file=out)
                for w in all_warnings[:30]:
                    print(f"    - {w}", file=out)
            print("-" * 76, file=out)
            if push_summary is None:
                print(
                    "  Next Step: In LedgerFX -> Accounts -> Import CSV, upload the Deals CSV above.",
                    file=out,
                )
            else:
                print("  Next Step: open LedgerFX — your journal is already up to date.", file=out)
            print("=" * 76, file=out)
            return 0

    except (MT5CollectorError, PushError, RuntimeError, ValueError, OSError) as exc:
        print("", file=out)
        print("=" * 76, file=out)
        print("LEDGERFX MT5 COLLECTION REPORT — FAILED", file=out)
        print("=" * 76, file=out)
        print(f"  Error: {exc}", file=out)
        print("=" * 76, file=out)
        return 1


MIN_WATCH_SECONDS = 15
MAX_WATCH_BACKOFF_SECONDS = 300


def watch_collection(
    config: CollectorConfig,
    interval_seconds: int,
    *,
    run: Callable[..., int] = None,  # type: ignore[assignment]
    sleep: Callable[[float], None] = time.sleep,
    clock: Callable[[], datetime] = lambda: datetime.now(timezone.utc),
    max_cycles: Optional[int] = None,
    out=None,
) -> int:
    """Live mode: repeat the read-only incremental collection every ``interval_seconds``.

    Each cycle only fetches deals newer than the checkpoint (plus the small overlap window, duplicate-safe) and
    pushes them with the same revocable ingest token, so a trade shows up in the journal within about one interval
    of being opened or closed. A failing cycle (terminal closed, network down) is retried with a growing delay,
    capped at five minutes, and never stops the loop. Returns 0 when stopped by Ctrl+C or ``max_cycles``.
    """
    run = run or run_collection
    out = out or sys.stdout
    interval = max(MIN_WATCH_SECONDS, int(interval_seconds))
    failures = 0
    cycles = 0
    print(f"CurrencyFied live sync started: checking MetaTrader 5 every {interval}s. Press Ctrl+C to stop.", file=out)
    try:
        while max_cycles is None or cycles < max_cycles:
            buf = io.StringIO()
            try:
                # Candles are bulky: refresh them on the first cycle and then about every 10 minutes.
                every = max(1, 600 // interval)
                cycle_config = replace(config, skip_candles=(cycles % every != 0)) if hasattr(config, "skip_candles") else config
                code = run(cycle_config, output_stream=buf)
            except Exception as exc:  # the loop must survive anything a single cycle throws
                code = 1
                buf.write(f"{exc.__class__.__name__}: {exc}")
            cycles += 1
            stamp = clock().strftime("%H:%M:%S")
            if code == 0:
                if failures:
                    print(f"[{stamp}] connection restored.", file=out)
                failures = 0
                text = buf.getvalue()
                new = [ln.strip() for ln in text.splitlines() if "new deals" in ln.lower() or "pushed" in ln.lower()]
                print(f"[{stamp}] checked" + (f" - {new[-1]}" if new else ""), file=out, flush=True)
                delay = interval
            elif code == 2:
                print(f"[{stamp}] stopped: this MT5 session can trade, but only an Investor (read-only) login is approved.", file=out)
                return 2
            else:
                failures += 1
                delay = min(MAX_WATCH_BACKOFF_SECONDS, interval * (2 ** min(failures, 4)))
                reason = [ln.strip() for ln in buf.getvalue().splitlines() if "error" in ln.lower()]
                print(f"[{stamp}] could not sync ({reason[-1] if reason else 'see above'}); retrying in {delay}s.", file=out, flush=True)
            if max_cycles is not None and cycles >= max_cycles:
                break
            sleep(delay)
    except KeyboardInterrupt:
        print("Live sync stopped.", file=out)
    return 0


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="collect_mt5.py",
        description="Read-only local MetaTrader 5 CSV collector for LedgerFX (no passwords stored or requested).",
    )
    parser.add_argument(
        "--mode",
        choices=("incremental", "full"),
        default="incremental",
        help="Collection mode: 'incremental' exports only new deals since the last checkpoint; 'full' exports complete history.",
    )
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(__file__).resolve().parent / "exports",
        help="Base local folder for exported CSV files (subfolders created per broker server and account login).",
    )
    parser.add_argument(
        "--state-dir",
        type=Path,
        default=Path(__file__).resolve().parent / "state",
        help="Base local folder for per-account incremental checkpoints and backups.",
    )
    parser.add_argument(
        "--terminal-path",
        type=str,
        default=None,
        help="Optional full path to terminal64.exe if you have multiple MetaTrader 5 installations.",
    )
    parser.add_argument(
        "--from-date",
        type=_parse_iso_date,
        default=None,
        help="Optional start date override (YYYY-MM-DD, UTC).",
    )
    parser.add_argument(
        "--to-date",
        type=_parse_iso_date,
        default=None,
        help="Optional end date override (YYYY-MM-DD, UTC).",
    )
    parser.add_argument(
        "--lookback-days",
        type=int,
        default=DEFAULT_LOOKBACK_DAYS,
        help=f"Safety overlap window in days for incremental runs (default: {DEFAULT_LOOKBACK_DAYS}). Deduplicated by deal ticket.",
    )
    parser.add_argument(
        "--chunk-days",
        type=int,
        default=DEFAULT_CHUNK_DAYS,
        help=f"Date chunk size in days for multi-year history pulls (default: {DEFAULT_CHUNK_DAYS}).",
    )
    parser.add_argument(
        "--confirm-investor-session",
        action="store_true",
        help=(
            "For intentional Windows Task Scheduler runs ONLY: acknowledges you have manually verified "
            "MT5 is logged in with a read-only Investor Password (still refuses if account.trade_allowed is True)."
        ),
    )
    parser.add_argument(
        "--push-url",
        type=str,
        default=None,
        help=(
            "Optional: push history straight into your LedgerFX server, e.g. "
            "https://your-host/api/ingest/<accountId> (HTTPS required except localhost). "
            "The token is read from an environment variable or --token-file, never from the command line."
        ),
    )
    parser.add_argument(
        "--token-env",
        type=str,
        default=DEFAULT_TOKEN_ENV,
        help=f"Environment variable holding the LedgerFX ingest token (default: {DEFAULT_TOKEN_ENV}).",
    )
    parser.add_argument(
        "--token-file",
        type=Path,
        default=None,
        help="Optional file containing the LedgerFX ingest token (alternative to the environment variable).",
    )
    parser.add_argument(
        "--no-csv",
        action="store_true",
        help="With --push-url: skip writing local CSV files (data goes only to LedgerFX).",
    )
    parser.add_argument(
        "--session-policy",
        choices=SESSION_POLICIES,
        default=os.environ.get("LEDGERFX_SESSION_POLICY", "investor_only"),
        help=(
            "investor_only (default): refuse sessions that can trade. allow_trading_session: for prop firms "
            "and brokers that issue no Investor password; read-only use of a trading-capable credential."
        ),
    )
    live_mode = parser.add_mutually_exclusive_group()
    live_mode.add_argument(
        "--watch",
        type=int,
        default=0,
        metavar="SECONDS",
        help=f"Live mode: keep running and push new trades every SECONDS (minimum {MIN_WATCH_SECONDS}). Needs --push-url; always incremental.",
    )
    live_mode.add_argument(
        "--watch-events",
        type=Path,
        metavar="MARKER",
        help="Event-driven sync on the EA-created CurrencyFied.trade-signal file; no periodic history polling.",
    )
    parser.add_argument(
        "--generate-sample",
        action="store_true",
        help="Generate synthetic sample CSVs into sample_output/ without connecting to MetaTrader 5.",
    )
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    if args.generate_sample:
        sample_dir = Path(__file__).resolve().parent / "sample_output"
        written = write_synthetic_sample_directory(sample_dir)
        print("Generated synthetic sample CSV files (no MT5 connection made):")
        for label, path in written.items():
            print(f"  - {label}: {path}")
        return 0

    config = CollectorConfig(
        mode=args.mode,
        output_dir=args.output_dir,
        state_dir=args.state_dir,
        terminal_path=args.terminal_path,
        from_date=args.from_date,
        to_date=args.to_date,
        lookback_days=args.lookback_days,
        chunk_days=args.chunk_days,
        confirm_investor_session=args.confirm_investor_session,
        push_url=args.push_url,
        session_policy=args.session_policy,
        token_env=args.token_env,
        token_file=args.token_file,
        no_csv=args.no_csv,
    )
    if args.watch_events is not None:
        if not args.push_url or not args.confirm_investor_session or args.session_policy != "investor_only":
            parser.error("--watch-events needs --push-url, --confirm-investor-session and investor_only.")
        if args.mode != "incremental" or args.from_date or args.to_date:
            parser.error("--watch-events needs incremental mode without fixed dates.")
        from collector.event_sync import watch_trade_events
        return watch_trade_events(replace(config, no_csv=True), args.watch_events, run=run_collection)
    if args.watch:
        if not args.push_url:
            parser.error("--watch needs --push-url (live mode pushes to CurrencyFied).")
        config = replace(config, mode="incremental", lookback_days=min(config.lookback_days, 2))
        return watch_collection(config, args.watch)
    return run_collection(config)


if __name__ == "__main__":
    raise SystemExit(main())

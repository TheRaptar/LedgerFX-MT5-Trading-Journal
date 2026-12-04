"""
Read-only historical candle export for the LedgerFX chart.

Only MT5 *market data* calls are used (symbol_select + copy_rates_range). Nothing here can place, modify or close
an order, and nothing is invented: if the broker has no bars for a window, nothing is sent for it.

Candles are collected only around the user's own trades so the free LedgerFX storage allowance stays small:
  * M1  : each trade's window, 3 hours before entry to 3 hours after exit (overlapping windows merged)
  * H1  : one range per symbol, 30 days before the first trade to 7 days after the last (to now if traded in the last 30 days)
  * D1  : one range per symbol, 1 year before the first trade to 30 days after the last
Higher timeframes (M5/M15/M30, H4, W1, MN1) are aggregated by LedgerFX from these real bars.

Times: MT5 reports bar times as the broker's server wall clock encoded as epoch seconds, exactly like deal times.
They are sent unchanged and LedgerFX converts them to UTC with the account's server time zone, the same way it
converts deals, so trades and candles always line up.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any, Callable, Dict, Iterable, List, Optional, Sequence, Tuple

from .pusher import post_json

TF_CODES = {"M1": 1, "H1": 16385, "D1": 16408}  # MetaTrader5 TIMEFRAME_* values (used when the package constant is unavailable)
H = 3600
DAY = 86400
M1_PAD = 3 * H
H1_BEFORE, H1_AFTER = 30 * DAY, 7 * DAY
D1_BEFORE, D1_AFTER = 365 * DAY, 30 * DAY
RECENT_DAYS = 30
MAX_M1_BARS_PER_RUN = 150_000
MAX_H1_BARS_PER_SYMBOL = 20_000
MAX_D1_BARS_PER_SYMBOL = 5_000
CANDLES_PER_REQUEST = 5000


@dataclass(frozen=True)
class Window:
    symbol: str  # symbol exactly as the broker names it (case-sensitive for MT5)
    key: str  # symbol as LedgerFX stores it (upper-case, same as the trade rows)
    tf: str
    start: int  # server-clock epoch seconds
    end: int


def _merge(spans: List[Tuple[int, int]]) -> List[Tuple[int, int]]:
    out: List[Tuple[int, int]] = []
    for s, e in sorted(spans):
        if out and s <= out[-1][1]:
            out[-1] = (out[-1][0], max(out[-1][1], e))
        else:
            out.append((s, e))
    return out


def plan_windows(raw_deals: Iterable[Any], open_positions: Iterable[Any], now_server_epoch: int) -> List[Window]:
    """Windows to fetch, derived only from the user's own deals and open positions."""
    positions: Dict[Tuple[str, int], List[int]] = {}
    raw_name: Dict[str, str] = {}
    for d in raw_deals:
        sym = str(getattr(d, "symbol", "") or "").strip()
        pos = int(getattr(d, "position_id", 0) or 0)
        t = int(getattr(d, "time", 0) or 0)
        if not sym or pos <= 0 or t <= 0:
            continue
        raw_name.setdefault(sym.upper(), sym)
        positions.setdefault((sym.upper(), pos), []).append(t)
    for p in open_positions:
        sym = str(getattr(p, "symbol", "") or "").strip()
        pos = int(getattr(p, "ticket", 0) or 0)
        t = int(getattr(p, "time", 0) or 0)
        if not sym or pos <= 0 or t <= 0:
            continue
        raw_name.setdefault(sym.upper(), sym)
        positions.setdefault((sym.upper(), pos), []).extend([t, now_server_epoch])

    by_symbol: Dict[str, List[Tuple[int, int]]] = {}
    for (key, _pos), times in positions.items():
        by_symbol.setdefault(key, []).append((min(times), max(times)))

    windows: List[Window] = []
    m1_budget = MAX_M1_BARS_PER_RUN
    m1: List[Window] = []
    for key, spans in by_symbol.items():
        first = min(s for s, _ in spans)
        last = max(e for _, e in spans)
        name = raw_name[key]
        h1_start = max(first - H1_BEFORE, last - MAX_H1_BARS_PER_SYMBOL * H)
        d1_start = max(first - D1_BEFORE, last - MAX_D1_BARS_PER_SYMBOL * DAY)
        # Instruments traded in the last 30 days are exported up to "now" so the chart shows the market up to the
        # latest sync (still historical data, never real time). Older instruments stop shortly after their last trade.
        recent = now_server_epoch - last <= RECENT_DAYS * DAY
        windows.append(Window(name, key, "D1", d1_start, max(last + D1_AFTER, now_server_epoch) if recent else last + D1_AFTER))
        windows.append(Window(name, key, "H1", h1_start, max(last + H1_AFTER, now_server_epoch) if recent else last + H1_AFTER))
        for s, e in _merge([(s - M1_PAD, e + M1_PAD) for s, e in spans]):
            m1.append(Window(name, key, "M1", s, e))
    # Most recent M1 windows first so the newest trades always get their minute bars within the budget.
    for w in sorted(m1, key=lambda w: w.end, reverse=True):
        bars = max(1, (w.end - w.start) // 60)
        if bars > m1_budget:
            continue
        m1_budget -= bars
        windows.append(w)
    return windows


def _dt(epoch: int) -> datetime:
    return datetime.fromtimestamp(epoch, tz=timezone.utc)


def fetch_window(mt5: Any, w: Window) -> List[List[float]]:
    """Bars for one window as [time, open, high, low, close, tick_volume]. Returns [] when the broker has none."""
    code = getattr(mt5, f"TIMEFRAME_{w.tf}", TF_CODES[w.tf])
    try:
        mt5.symbol_select(w.symbol, True)  # market-data subscription only; required for the terminal to serve bars
    except Exception:  # noqa: BLE001
        pass
    rates = mt5.copy_rates_range(w.symbol, code, _dt(w.start), _dt(w.end))
    if rates is None:
        return []
    rows: List[List[float]] = []
    for r in rates:
        try:
            get = (lambda k: r[k]) if not hasattr(r, "_asdict") else (lambda k: getattr(r, k))
            rows.append([int(get("time")), float(get("open")), float(get("high")), float(get("low")), float(get("close")), int(get("tick_volume"))])
        except (KeyError, IndexError, TypeError, ValueError):
            continue
    return rows


@dataclass
class CandleSummary:
    windows: int = 0
    bars_sent: int = 0
    bars_stored: int = 0
    bars_rejected: int = 0
    skipped: int = 0
    notes: List[str] = None  # type: ignore[assignment]

    def __post_init__(self) -> None:
        if self.notes is None:
            self.notes = []


def collect_and_push(
    mt5: Any,
    push_url: str,
    token: str,
    raw_deals: Sequence[Any],
    open_positions: Sequence[Any],
    now_server_epoch: int,
    *,
    sender: Callable[..., Dict[str, Any]] = post_json,
) -> CandleSummary:
    """Fetch every planned window and push it. A failure in one window never stops the others, and the caller
    treats the whole step as best-effort: candles must never make a trade sync fail."""
    summary = CandleSummary()
    url = push_url.rstrip("/") + "/candles"
    for w in plan_windows(raw_deals, open_positions, now_server_epoch):
        summary.windows += 1
        try:
            rows = fetch_window(mt5, w)
        except Exception as exc:  # noqa: BLE001
            summary.skipped += 1
            summary.notes.append(f"{w.key} {w.tf}: could not read bars ({exc.__class__.__name__}).")
            continue
        if not rows:
            summary.skipped += 1
            continue
        for i in range(0, len(rows), CANDLES_PER_REQUEST):
            part = rows[i : i + CANDLES_PER_REQUEST]
            try:
                result = sender(url, token, {"symbol": w.key, "tf": w.tf, "candles": part})
            except Exception as exc:  # noqa: BLE001 - includes PushError
                summary.skipped += 1
                summary.notes.append(f"{w.key} {w.tf}: upload failed ({str(exc)[:120]}).")
                break
            summary.bars_sent += len(part)
            summary.bars_stored += int(result.get("stored", 0))
            summary.bars_rejected += int(result.get("rejected", 0))
    return summary

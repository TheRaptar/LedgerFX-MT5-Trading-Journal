import sys
import unittest
from pathlib import Path
from types import SimpleNamespace as NS

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from collector import candles as C  # noqa: E402


class FakeMT5:
    TIMEFRAME_M1, TIMEFRAME_H1, TIMEFRAME_D1 = 1, 16385, 16408

    def __init__(self):
        self.calls = []

    def symbol_select(self, s, e=True):
        self.calls.append(("select", s))
        return True

    def copy_rates_range(self, s, tf, a, b):
        self.calls.append(("rates", s, tf))
        return [(1700000000, 1.1, 1.2, 1.0, 1.15, 10, 0, 0)] if False else [
            {"time": 1700000000, "open": 1.1, "high": 1.2, "low": 1.0, "close": 1.15, "tick_volume": 10}
        ]

    def __getattr__(self, name):
        if name.startswith("order_") or name in ("positions_close", "history_deals_get_write"):
            raise AssertionError(f"forbidden MT5 call {name}")
        raise AttributeError(name)


class CandleTests(unittest.TestCase):
    def deals(self):
        return [NS(symbol="eurusd", position_id=1, time=1700000000), NS(symbol="eurusd", position_id=1, time=1700003600)]

    def test_plan_windows(self):
        w = C.plan_windows(self.deals(), [], 1700100000)
        self.assertEqual({x.tf for x in w}, {"M1", "H1", "D1"})
        m1 = [x for x in w if x.tf == "M1"][0]
        self.assertEqual(m1.start, 1700000000 - C.M1_PAD)
        self.assertEqual(m1.key, "EURUSD")

    def test_recent_symbol_runs_to_now_old_symbol_does_not(self):
        now = 1700003600 + 10 * C.DAY
        h1 = [x for x in C.plan_windows(self.deals(), [], now) if x.tf == "H1"][0]
        self.assertEqual(h1.end, now)
        far = 1700000000 + 400 * C.DAY
        h1_old = [x for x in C.plan_windows(self.deals(), [], far) if x.tf == "H1"][0]
        self.assertEqual(h1_old.end, 1700003600 + C.H1_AFTER)

    def test_no_trades_no_windows(self):
        self.assertEqual(C.plan_windows([], [], 1), [])

    def test_push_and_read_only(self):
        sent = []
        sender = lambda url, tok, body: sent.append((url, body)) or {"stored": len(body["candles"]), "rejected": 0}
        m = FakeMT5()
        s = C.collect_and_push(m, "https://x/api/worker/ingest/a/b", "t", self.deals(), [], 1700100000, sender=sender)
        self.assertEqual(s.bars_sent, len(sent))
        self.assertTrue(all(u.endswith("/b/candles") for u, _ in sent))
        self.assertEqual(sent[0][1]["candles"][0], [1700000000, 1.1, 1.2, 1.0, 1.15, 10])
        self.assertTrue(all(c[0] in ("select", "rates") for c in m.calls))

    def test_failure_is_contained(self):
        def boom(*a, **k):
            raise RuntimeError("net")
        s = C.collect_and_push(FakeMT5(), "https://x/a", "t", self.deals(), [], 1700100000, sender=boom)
        self.assertEqual(s.bars_sent, 0)
        self.assertTrue(s.notes)


if __name__ == "__main__":
    unittest.main()

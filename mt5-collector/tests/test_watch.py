"""Live (watch) mode of the collector: loop, back-off and stop conditions. Run: python -m unittest discover -s tests"""
import io
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from collect_mt5 import MAX_WATCH_BACKOFF_SECONDS, MIN_WATCH_SECONDS, build_arg_parser, watch_collection  # noqa: E402


from dataclasses import dataclass  # noqa: E402


@dataclass(frozen=True)
class _Cfg:
    skip_candles: bool = False


class FakeRun:
    def __init__(self, codes, notes=None):
        self.codes, self.calls, self.notes, self.skips = list(codes), 0, notes or {}, []

    def __call__(self, config, output_stream=None, **_):
        self.skips.append(config.skip_candles)
        code = self.codes[min(self.calls, len(self.codes) - 1)]
        if isinstance(code, BaseException):
            self.calls += 1
            raise code
        output_stream.write(self.notes.get(self.calls, ""))
        self.calls += 1
        return code


class WatchTests(unittest.TestCase):
    def run_watch(self, codes, interval=30, cycles=4, notes=None):
        sleeps, out = [], io.StringIO()
        fake = FakeRun(codes, notes)
        rc = watch_collection(_Cfg(), interval, run=fake, sleep=sleeps.append, max_cycles=cycles, out=out)
        return rc, sleeps, out.getvalue(), fake

    def test_repeats_at_interval_and_reports_new_deals(self):
        rc, sleeps, text, fake = self.run_watch([0], notes={1: "  Collector sync: 2 new deals\n"})
        self.assertEqual(rc, 0)
        self.assertEqual(fake.calls, 4)
        self.assertEqual(sleeps, [30, 30, 30])
        self.assertIn("2 new deals", text)

    def test_candles_only_on_first_and_every_tenth_minute(self):
        _, _, _, fake = self.run_watch([0], interval=30, cycles=41)
        self.assertEqual([i for i, skip in enumerate(fake.skips) if not skip], [0, 20, 40])

    def test_interval_has_a_floor(self):
        _, sleeps, _, _ = self.run_watch([0], interval=1, cycles=2)
        self.assertEqual(sleeps, [MIN_WATCH_SECONDS])

    def test_failures_back_off_then_recover_and_never_stop_the_loop(self):
        rc, sleeps, text, fake = self.run_watch([1, 1, RuntimeError("boom"), 0], interval=30, cycles=4)
        self.assertEqual(rc, 0)
        self.assertEqual(fake.calls, 4)
        self.assertEqual(sleeps, [60, 120, 240])
        self.assertTrue(all(s <= MAX_WATCH_BACKOFF_SECONDS for s in sleeps))
        self.assertIn("could not sync", text)
        self.assertIn("RuntimeError: boom", text)

    def test_trading_session_stops_the_loop(self):
        rc, sleeps, text, fake = self.run_watch([0, 2], cycles=10)
        self.assertEqual(rc, 2)
        self.assertEqual(fake.calls, 2)
        self.assertIn("Investor", text)

    def test_ctrl_c_stops_cleanly(self):
        rc, _, text, _ = self.run_watch([KeyboardInterrupt()], cycles=5)
        self.assertEqual(rc, 0)
        self.assertIn("stopped", text)

    def test_cli_accepts_watch(self):
        args = build_arg_parser().parse_args(["--watch", "45", "--push-url", "https://x.example/api/ingest/a"])
        self.assertEqual(args.watch, 45)


if __name__ == "__main__":
    unittest.main()

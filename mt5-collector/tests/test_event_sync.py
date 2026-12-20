"""Synthetic event-sync tests. No terminal, filesystem observer or broker required."""
import io
import sys
import tempfile
import time
import unittest
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from collect_mt5 import build_arg_parser, main
from collector.config import CollectorConfig
from collector.event_sync import collect_on_signals, is_marker_event, SIGNAL_NAME, DEBOUNCE_SECONDS


class NativeMarkerTest(unittest.TestCase):
    @unittest.skipUnless(sys.platform == "win32", "Requires Windows directory notifications")
    def test_two_terminals_with_identical_marker_names(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Event
        from collector.event_sync import watch_trade_events

        with tempfile.TemporaryDirectory() as directory:
            paths = [Path(directory) / name / SIGNAL_NAME for name in ("first", "second")]
            ready = [Event(), Event()]
            delivered = [Event(), Event()]
            calls = [[], []]
            deadline = time.monotonic() + 25

            def observe(index):
                config = CollectorConfig(push_url=f"https://test.invalid/api/ingest/{index}",
                                         confirm_investor_session=True, no_csv=True,
                                         expected_account=(str(index + 1), "Demo"))

                def consume(current, **kwargs):
                    calls[index].append((current.expected_account, paths[index].read_bytes()))
                    if len(calls[index]) == 1:
                        ready[index].set()
                        return 0
                    delivered[index].set()
                    return 2

                return watch_trade_events(config, paths[index], run=consume, out=io.StringIO(),
                                          health_check=lambda: time.monotonic() < deadline)

            for path in paths:
                path.parent.mkdir()
                path.write_bytes(bytes(8))
            with ThreadPoolExecutor(max_workers=2) as pool:
                workers = [pool.submit(observe, i) for i in range(2)]
                for event in ready:
                    self.assertTrue(event.wait(5))
                paths[0].write_bytes((1).to_bytes(8, "little"))
                self.assertTrue(delivered[0].wait(5))
                self.assertFalse(delivered[1].wait(0.6))
                paths[1].write_bytes((2).to_bytes(8, "little"))
                for i, worker in enumerate(workers):
                    self.assertEqual(worker.result(timeout=10), 2)
                    account = (str(i + 1), "Demo")
                    self.assertEqual(calls[i], [(account, bytes(8)), (account, (i + 1).to_bytes(8, "little"))])

    @unittest.skipUnless(sys.platform == "win32", "Requires Windows directory notifications")
    def test_marker_written_during_catchup_wakes_native_observer(self):
        from collector.event_sync import watch_trade_events

        config = CollectorConfig(push_url="https://test.invalid/api/ingest/test",
                                 confirm_investor_session=True, no_csv=True)
        with tempfile.TemporaryDirectory() as directory:
            marker = Path(directory) / SIGNAL_NAME
            marker.write_bytes(bytes(8))
            calls = []
            deadline = time.monotonic() + 15

            def synthetic_import(config, **kwargs):
                calls.append(marker.read_bytes())
                if len(calls) == 1:
                    marker.write_bytes((1).to_bytes(8, "little"))
                    return 0
                return 2  # End the watcher after the first real notification.

            code = watch_trade_events(config, marker, run=synthetic_import, out=io.StringIO(),
                                      health_check=lambda: time.monotonic() < deadline)
            self.assertEqual(code, 2)
            self.assertEqual(calls, [bytes(8), (1).to_bytes(8, "little")])


class FakeWake:
    def __init__(self, idle_actions=()):
        self.pending = False
        self.idle_actions = list(idle_actions)
        self.waits = 0

    def set(self):
        self.pending = True

    def clear(self):
        self.pending = False

    def wait(self, _timeout):
        self.waits += 1
        if not self.pending:
            if not self.idle_actions:
                raise KeyboardInterrupt
            action = self.idle_actions.pop(0)
            if callable(action):
                action()
            elif action:
                self.set()
        return self.pending


class EventTests(unittest.TestCase):
    def setUp(self):
        self.cfg = CollectorConfig(push_url="https://test.invalid/api/ingest/test",
                                   confirm_investor_session=True, no_csv=True)
        self.out = io.StringIO()
        self.sleeps = []
        self.calls = []

    def drive(self, wake, codes, alive=lambda: True, during=None, max_cycles=None, clock=lambda: 0):
        def run(config, output_stream):
            self.calls.append(config)
            if during:
                during(len(self.calls))
            output_stream.write("New deals : 1\n")
            return codes[len(self.calls) - 1]

        return collect_on_signals(self.cfg, wake, alive, run=run,
                                  sleep=self.sleeps.append, clock=clock, max_cycles=max_cycles, out=self.out)

    def test_idle_does_not_fetch_again(self):
        wake = FakeWake([False, False, False])
        self.assertEqual(self.drive(wake, [0]), 0)
        self.assertEqual(len(self.calls), 1)
        self.assertEqual(wake.waits, 5)
        self.assertEqual(self.sleeps, [DEBOUNCE_SECONDS])

    def test_event_after_idle_triggers_catchup(self):
        wake = FakeWake([False, False, True])
        self.assertEqual(self.drive(wake, [0, 0], max_cycles=2), 0)
        self.assertEqual(len(self.calls), 2)
        self.assertFalse(self.calls[0].skip_candles)
        self.assertTrue(self.calls[1].skip_candles)

    def test_event_during_import_preserved_and_burst_coalesced(self):
        wake = FakeWake()
        def during(n):
            if n == 1:
                for _ in range(10):
                    wake.set()
        self.assertEqual(self.drive(wake, [0, 0], during=during, max_cycles=2), 0)
        self.assertEqual(len(self.calls), 2)
        self.assertFalse(wake.pending)

    def test_failure_retries_without_a_new_trade(self):
        wake = FakeWake()
        self.assertEqual(self.drive(wake, [1, 1, 0], max_cycles=3), 0)
        self.assertEqual(self.sleeps, [DEBOUNCE_SECONDS, 2, 4])
        self.assertIn("retrying this pending catch-up", self.out.getvalue())

    def test_investor_refusal_stops(self):
        self.assertEqual(self.drive(FakeWake(), [2]), 2)
        self.assertEqual(len(self.calls), 1)

    def test_observer_failure_stops_instead_of_polling(self):
        alive = iter([True, False])
        self.assertEqual(self.drive(FakeWake([False]), [0], alive=lambda: next(alive)), 1)
        self.assertEqual(len(self.calls), 1)

    def test_candles_at_next_actual_event_not_a_periodic_run(self):
        times = iter([0, 20, 800])
        self.assertEqual(self.drive(FakeWake([True, True]), [0, 0, 0], max_cycles=3,
                                    clock=lambda: next(times)), 0)
        self.assertEqual([x.skip_candles for x in self.calls], [False, True, False])

    def test_rejects_trading_session(self):
        self.cfg = replace(self.cfg, session_policy="allow_trading_session")
        with self.assertRaises(ValueError):
            self.drive(FakeWake(), [0])

    def test_marker_filter(self):
        marker = Path("terminal/MQL5/Files") / SIGNAL_NAME
        def event(kind, src, dest=None, directory=False):
            return SimpleNamespace(event_type=kind, src_path=str(src), dest_path=dest, is_directory=directory)
        self.assertTrue(is_marker_event(event("modified", marker), marker))
        self.assertTrue(is_marker_event(event("moved", "x", str(marker)), marker))
        self.assertFalse(is_marker_event(event("modified", "unrelated"), marker))
        self.assertFalse(is_marker_event(event("opened", marker), marker))
        self.assertFalse(is_marker_event(event("deleted", marker), marker))
        self.assertFalse(is_marker_event(event("modified", marker, directory=True), marker))

    def test_cli_modes_exclusive_and_confirmed(self):
        with self.assertRaises(SystemExit), patch("sys.stderr", io.StringIO()):
            build_arg_parser().parse_args(["--watch", "30", "--watch-events", SIGNAL_NAME])
        with self.assertRaises(SystemExit), patch("sys.stderr", io.StringIO()):
            main(["--watch-events", SIGNAL_NAME, "--push-url", self.cfg.push_url])
        with patch("collector.event_sync.watch_trade_events", return_value=0) as watch:
            self.assertEqual(main(["--watch-events", SIGNAL_NAME, "--push-url", self.cfg.push_url,
                                   "--confirm-investor-session", "--session-policy", "investor_only"]), 0)
            cfg = watch.call_args.args[0]
            self.assertTrue(cfg.no_csv)
            self.assertEqual(cfg.session_policy, "investor_only")

    def test_ea_contains_transaction_handler_and_no_trade_or_network_calls(self):
        source = (Path(__file__).resolve().parent.parent / "mql5/CurrencyFiedTradeEvents.mq5").read_text()
        self.assertIn("void OnTradeTransaction(", source)
        self.assertNotIn("OrderSend(", source)
        self.assertNotIn("OrderSendAsync(", source)
        self.assertNotIn("WebRequest(", source)
        self.assertNotIn("HistorySelect(", source)
        self.assertNotIn("#import", source)


if __name__ == "__main__":
    unittest.main()

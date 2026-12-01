import io
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import ledgerfx_worker as w  # noqa: E402


class FakeMT5:
    """Accepts only the logins in `good`; records every call so tests can assert on credentials handling."""

    def __init__(self, good, trade_allowed=False):
        self.good, self.trade_allowed, self.calls, self._err = set(good), trade_allowed, [], (1, "Success")

    def initialize(self, **kw):
        self.calls.append(kw)
        ok = str(kw.get("login")) in self.good
        self._err = (1, "Success") if ok else (-6, "Authorization failed")
        return ok

    def last_error(self):
        return self._err

    def account_info(self):
        return type("A", (), {"trade_allowed": self.trade_allowed})()

    def shutdown(self):
        pass


class FakeApi:
    base = "https://example.test"

    def __init__(self, jobs):
        self._jobs, self.reports = list(jobs), []

    def claim(self, n):
        jobs, self._jobs = self._jobs, []
        return jobs

    def report(self, payload):
        self.reports.append(payload)

    def ingest_url(self, job):
        return f"{self.base}/api/worker/ingest/{job['storeName']}/{job['accountId']}"


def job(login, pw="secret-pw", policy="investor_only", since=None):
    return {"storeName": "u_" + login, "accountId": "acc_" + login, "login": login, "server": "Srv-1", "password": pw,
            "passwordType": "investor", "sessionPolicy": policy, "mode": "stored", "since": since}


def ok_collect(cfg, out):
    out.write("done")
    return 0


class WorkerTests(unittest.TestCase):
    def test_one_failure_does_not_stop_other_accounts(self):
        api = FakeApi([job("111"), job("222"), job("333")])
        mt5 = FakeMT5(good={"111", "333"})
        summary = w.run(api, mt5=mt5, collect=ok_collect, terminal_path=None, sleep=lambda s: None)
        self.assertEqual(summary, {"synced": 2, "failed": 1})
        by = {r["accountId"]: r for r in api.reports}
        self.assertTrue(by["acc_111"]["ok"] and by["acc_333"]["ok"])
        self.assertFalse(by["acc_222"]["ok"])
        self.assertEqual(by["acc_222"]["mt5Code"], -6)

    def test_exception_in_one_job_is_contained_and_password_redacted(self):
        def boom(cfg, out):
            raise RuntimeError("login failed with password secret-pw!")
        api = FakeApi([job("111")])
        w.run(api, mt5=FakeMT5(good={"111"}), collect=boom, terminal_path=None, sleep=lambda s: None)
        self.assertFalse(api.reports[0]["ok"])
        self.assertNotIn("secret-pw", str(api.reports[0]))

    def test_trading_enabled_session_refused_unless_master_policy(self):
        api = FakeApi([job("111")])
        w.run(api, mt5=FakeMT5(good={"111"}, trade_allowed=True), collect=ok_collect, terminal_path=None, sleep=lambda s: None)
        self.assertEqual(api.reports[0]["errorCode"], "trade_session_refused")
        api2 = FakeApi([job("111", policy="allow_trading_session")])
        w.run(api2, mt5=FakeMT5(good={"111"}, trade_allowed=True), collect=ok_collect, terminal_path=None, sleep=lambda s: None)
        self.assertTrue(api2.reports[0]["ok"])

    def test_collector_gets_read_only_config_and_per_account_push_url(self):
        seen = {}

        def capture(cfg, out):
            seen["cfg"] = cfg
            return 0
        api = FakeApi([job("111", since="2026-11-20T00:00:00Z")])
        w.run(api, mt5=FakeMT5(good={"111"}), collect=capture, terminal_path=None, sleep=lambda s: None)
        cfg = seen["cfg"]
        self.assertEqual(cfg.push_url, "https://example.test/api/worker/ingest/u_111/acc_111")
        self.assertTrue(cfg.no_csv and cfg.confirm_investor_session)
        self.assertEqual(cfg.session_policy, "investor_only")
        self.assertEqual(cfg.mode, "incremental")

    def test_first_sync_is_full_history(self):
        seen = {}
        w.run(FakeApi([job("111")]), mt5=FakeMT5(good={"111"}), collect=lambda c, o: seen.setdefault("c", c) and 0, terminal_path=None, sleep=lambda s: None)
        self.assertEqual(seen["c"].mode, "full")

    def test_lookback_covers_gap_since_last_sync(self):
        now = datetime(2026, 11, 29, tzinfo=timezone.utc)
        self.assertEqual(w.lookback_days_for("2026-11-28T00:00:00Z", now), 3)
        self.assertEqual(w.lookback_days_for("2026-11-09T00:00:00Z", now), 22)
        self.assertEqual(w.lookback_days_for(None, now), 30)
        self.assertEqual(w.lookback_days_for("2020-01-01T00:00:00Z", now), 365)

    def test_time_budget_leaves_remaining_jobs_for_next_run(self):
        ticks = iter([0, 0, 10_000, 10_000, 10_000])
        api = FakeApi([job("111"), job("222")])
        w.run(api, mt5=FakeMT5(good={"111", "222"}), collect=ok_collect, terminal_path=None, budget_seconds=60,
              sleep=lambda s: None, clock=lambda: next(ticks))
        self.assertLessEqual(len(api.reports), 1)

    def test_api_refuses_insecure_url(self):
        with self.assertRaises(ValueError):
            w.WorkerApi("http://example.com", "t")
        w.WorkerApi("https://currencyfied.com", "t")
        w.WorkerApi("http://localhost:3000", "t")

    def test_login_never_prints_or_persists_password(self):
        buf = io.StringIO()
        old, sys.stdout = sys.stdout, buf
        try:
            w.run(FakeApi([job("111", pw="super-secret-xyz")]), mt5=FakeMT5(good={"111"}), collect=ok_collect, terminal_path=None, sleep=lambda s: None)
        finally:
            sys.stdout = old
        self.assertNotIn("super-secret-xyz", buf.getvalue())


if __name__ == "__main__":
    unittest.main()


class WorkerApiHeadersTest(unittest.TestCase):
    def test_sends_user_agent_and_reports_body_on_error(self):
        import io
        import urllib.error
        from unittest import mock
        import ledgerfx_worker as w

        seen = {}

        def fake_urlopen(req, timeout=0):
            seen.update({k.lower(): v for k, v in req.header_items()})
            raise urllib.error.HTTPError(req.full_url, 403, "Forbidden", {}, io.BytesIO(b"error code: 1010"))

        api = w.WorkerApi("https://example.com", "tok")
        with mock.patch("urllib.request.urlopen", fake_urlopen):
            with self.assertRaises(RuntimeError) as ctx:
                api.claim(1)
        self.assertTrue(seen["user-agent"].startswith("LedgerFX-Worker/"))
        self.assertIn("HTTP 403", str(ctx.exception))
        self.assertIn("1010", str(ctx.exception))
        self.assertNotIn("tok", str(ctx.exception).replace("LedgerFX", ""))

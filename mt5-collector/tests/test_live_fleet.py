"""Synthetic host tests; no Oracle, Windows, network or broker required."""
import io
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from oracle import live_supervisor as host
from oracle import live_session as child
from collector.pusher import validate_push_url

def job(login="12345", store="u_first"):
    return {"storeName": store, "accountId": "acc_1", "sessionToken": "S" * 43,
            "login": login, "server": "Broker-Demo", "password": "investor-secret", "leaseSeconds": 180}

class FakeProcess:
    def __init__(self, *args, **kwargs):
        self.argv = args[0]
        self.env = kwargs["env"]
        self.payload = b""
        stream = self
        class Pipe:
            def write(self, data):
                stream.payload += data
            def close(self):
                pass
        self.stdin = Pipe()

class LiveFleetTests(unittest.TestCase):
    def test_account_validation(self):
        account = SimpleNamespace(login=12345, server="Broker-Demo", trade_allowed=False)
        terminal = SimpleNamespace(connected=True, data_path=str(child.PORTABLE_DIR))
        mt5 = SimpleNamespace(account_info=lambda: account, terminal_info=lambda: terminal)
        self.assertTrue(child.read_only_account(mt5, job()))
        terminal.data_path = "other-terminal"
        self.assertFalse(child.read_only_account(mt5, job()))
        terminal.data_path = str(child.PORTABLE_DIR)
        self.assertFalse(child.read_only_account(mt5, job(login="99999")))
        account.trade_allowed = True
        self.assertFalse(child.read_only_account(mt5, job()))
        account.trade_allowed = False
        terminal.connected = False
        self.assertFalse(child.read_only_account(mt5, job()))

    def test_session_paths_and_https(self):
        host.validate_job(job())
        with self.assertRaises(ValueError):
            host.validate_job(job(store="../another-user"))
        with self.assertRaises(ValueError):
            host.Api("http://example.com", "H"*43)
        with self.assertRaises(ValueError):
            host.Api("https://example.com/path", "H"*43)
        self.assertTrue(validate_push_url("https://example.com/api/worker/live/ingest/u_first/acc_1"))

    def test_two_clones_never_share_prefix_or_host_credentials(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            template = root / "template"
            (template / "drive_c/CurrencyFied").mkdir(parents=True)
            (template / "dosdevices").mkdir()
            (template / "dosdevices/z:").symlink_to("/")
            state = root / "sessions"
            state.mkdir()
            fake_api = SimpleNamespace(origin="https://example.test")
            first_job, second_job = job(), job("77777", "u_second")
            second_job["sessionToken"] = "B"*43
            with patch.object(host.subprocess,"Popen",side_effect=FakeProcess), patch.dict(os.environ,{"CF_LIVE_HOST_TOKEN_FILE":"/private/token","WORKER_TOKEN":"global-secret"}):
                ready = host.prepare_prefix(state, template)
                with patch.object(host.shutil, "copytree", side_effect=AssertionError("late copy")):
                    first = host.launch(fake_api, state, template, ":97", first_job,
                                        time.monotonic(), prepared=ready)
                self.assertEqual(first.path, ready)
                second = host.launch(fake_api,state,template,":97",second_job,time.monotonic())
            self.assertNotEqual(first.path,second.path)
            for s, login, token in [(first,"12345","S"*43),(second,"77777","B"*43)]:
                self.assertEqual(s.path.stat().st_mode & 0o777,0o700)
                self.assertFalse((s.path/"dosdevices/z:").is_symlink())
                self.assertEqual(s.process.env["WINEPREFIX"],str(s.path))
                self.assertEqual(s.process.env["HOME"],str(s.path))
                self.assertEqual(s.process.env["WINEDLLOVERRIDES"],"mscoree,mshtml=")
                self.assertNotIn("WORKER_TOKEN",s.process.env)
                self.assertNotIn("CF_LIVE_HOST_TOKEN_FILE",s.process.env)
                self.assertNotIn("investor-secret"," ".join(s.process.argv))
                payload = json.loads(s.process.payload)
                self.assertEqual(payload["login"],login)
                self.assertEqual(payload["sessionToken"],token)
                self.assertNotIn("password",s.job)
                self.assertFalse(s.healthy())
            with patch.object(host,"stop_prefix"):
                first.dispose()
                self.assertFalse(first.path.exists())
                self.assertTrue(second.path.exists())
                second.dispose()
            self.assertNotIn("password",first_job)
            self.assertNotIn("password",second_job)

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

    def test_demo_startup_fails_closed_and_removes_config(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            ini = folder / "startup.ini"
            data = dict(job(), demoStartup=True, server="MetaQuotes-Demo")
            def inspect(args, **kwargs):
                self.assertNotIn(data["password"], " ".join(args))
                config = ini.read_text(encoding="utf-16")
                for setting in ("KeepPrivate=0", "AllowLiveTrading=0", "AllowDllImport=0",
                                "Symbol=EURUSD", "Password=" + data["password"]):
                    self.assertIn(setting, config)
                self.assertNotIn(data["sessionToken"], config)
                raise OSError("test failure")
            with patch.object(child, "Path", return_value=ini), patch.object(
                    child.subprocess, "Popen", side_effect=inspect):
                with self.assertRaises(OSError):
                    child.start_terminal("terminal", folder, folder / "signal", data)
                self.assertFalse(ini.exists())
                for changes in ({"password": "test\nAllowLiveTrading=1"}, {"server": "Other"}):
                    with self.assertRaises(ValueError):
                        child.start_terminal("terminal", folder, folder / "signal", dict(data, **changes))
                self.assertFalse(ini.exists())

    def test_reconnect_retries_only_transient_failures(self):
        account = SimpleNamespace(login=12345, server="Broker-Demo", trade_allowed=False)
        info = SimpleNamespace(data_path=str(child.PORTABLE_DIR), connected=True)
        attempts, pauses, closed = [], [], []
        def initialize(**kwargs):
            attempts.append(kwargs)
            return len(attempts) > 1
        api = SimpleNamespace(initialize=initialize, last_error=lambda: (-10005, ""),
                              shutdown=lambda: closed.append(True), account_info=lambda: account,
                              terminal_info=lambda: info)
        self.assertTrue(child.reconnect(api, "terminal", job(), pauses.append))
        self.assertEqual(pauses, [5])
        self.assertEqual(len(closed), 2)
        self.assertTrue(all(set(a) == {"path", "portable", "timeout"} for a in attempts))
        info.connected = False
        self.assertFalse(child.reconnect(api, "terminal", job(), pauses.append))
        self.assertEqual(len(closed), 5)
        self.assertFalse(child.reconnect(api, "terminal", job(login="777"), pauses.append))
        self.assertEqual(len(closed), 6)
        account.trade_allowed = True
        self.assertFalse(child.reconnect(api, "terminal", job(), pauses.append))
        self.assertEqual(len(closed), 7)
        api.initialize = lambda **kw: False
        api.last_error = lambda: (-6, "")
        self.assertFalse(child.reconnect(api, "terminal", job(), pauses.append))
        self.assertEqual(len(closed), 8)
        self.assertEqual(pauses, [5, 5, 5])

    def test_host_identifies_itself_and_requires_a_queue_response(self):
        api = host.Api("https://example.test", "H"*43)
        with patch.object(api.opener, "open", return_value=io.BytesIO(b'{"job":null}')) as send:
            self.assertIsNone(api.claim())
            request = send.call_args.args[0]
            self.assertTrue(request.get_header("User-agent").startswith("CurrencyFied/"))
        with patch.object(api.opener, "open", return_value=io.BytesIO(b'{}')):
            with self.assertRaises(KeyError):
                api.claim()

    def test_session_paths_and_https(self):
        host.validate_job(job())
        with self.assertRaises(ValueError):
            host.validate_job(job(store="../another-user"))
        with self.assertRaises(ValueError):
            host.Api("http://example.com", "H"*43)
        with self.assertRaises(ValueError):
            host.Api("https://example.com/path", "H"*43)
        self.assertTrue(validate_push_url("https://example.com/api/worker/live/ingest/u_first/acc_1"))

    def test_restart_removes_interrupted_session_before_claim(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            state, template = base / "state", base / "template"
            stale = state / "lease-interrupted"
            stale.mkdir(parents=True)
            ram = base / "private"
            ram.mkdir()
            (ram / "test.ini").write_text("synthetic")
            for name in ("MT5/terminal64.exe", "MT5/MQL5/Experts/CurrencyFiedTradeEvents.ex5",
                         "Python/python.exe"):
                target = template / "drive_c/CurrencyFied" / name
                target.parent.mkdir(parents=True, exist_ok=True)
                target.touch()
            (template / ".currencyfied-template-validated").touch()
            token = base / "token"
            token.write_text("T" * 43)
            token.chmod(0o600)
            args = ["host", "--state", str(state), "--template", str(template), "--display", ":97"]
            with patch.object(sys, "argv", args), patch.object(host, "STOP", True), \
                    patch.object(host, "login_dir", return_value=ram), patch.object(host, "stop_prefix") as stop, \
                    patch.dict(os.environ, {"CF_ORIGIN": "https://example.invalid",
                                            "CF_LIVE_HOST_TOKEN_FILE": str(token)}):
                self.assertEqual(host.main(), 0)
                stop.assert_called_once_with(stale, ":97")
            self.assertFalse(stale.exists())
            self.assertFalse(ram.exists())
            self.assertTrue(template.is_dir())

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
            first_job.update(server="MetaQuotes-Demo")
            second_job.update(demoStartup=True)
            second_job["sessionToken"] = "B"*43
            with patch.object(host.subprocess, "check_output", return_value=b"tmpfs"), \
                    patch.object(host.subprocess,"Popen",side_effect=FakeProcess), patch.dict(os.environ,{"CF_DEMO_STARTUP":"1","CF_LIVE_HOST_TOKEN_FILE":"/private/token","WORKER_TOKEN":"global-secret"}):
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
                self.assertEqual(bool(payload.get("demoStartup")), s is first)
                self.assertEqual((s.path/"dosdevices/r:").is_symlink(), s is first)
                self.assertEqual(payload["login"],login)
                self.assertEqual(payload["sessionToken"],token)
                self.assertNotIn("password",s.job)
                self.assertFalse(s.healthy())
            with patch.object(host,"stop_prefix"):
                first.dispose()
                self.assertFalse(first.path.exists())
                self.assertFalse(host.login_dir(first.path).exists())
                self.assertTrue(second.path.exists())
                second.dispose()
            self.assertNotIn("password",first_job)
            self.assertNotIn("password",second_job)

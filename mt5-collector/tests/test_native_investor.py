"""Synthetic demo gate checks. No credentials or terminal required."""
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
from native_investor import validate


class DemoTests(unittest.TestCase):
    def test_demo_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            marker = base / 'marker'
            marker.write_bytes(bytes(8))
            job = dict(server='MetaQuotes-Demo', login='123')
            for change in ({}, dict(login=124), dict(server='Other'), dict(trade_mode=2),
                           dict(trade_allowed=True), dict(trade_allowed=None)):
                account = dict(login=123, server=job['server'], trade_mode=0, trade_allowed=False)
                account.update(change)
                api = Mock(ACCOUNT_TRADE_MODE_DEMO=0)
                api.account_info.return_value = SimpleNamespace(**account)
                api.terminal_info.return_value = SimpleNamespace(connected=True, path=tmp, data_path=tmp)
                self.assertEqual(validate(api, base/'terminal64.exe', job, marker), not change)
                api.shutdown.assert_called_once()
            account['trade_allowed'] = False
            api.account_info.return_value = SimpleNamespace(**account)
            marker.unlink()
            self.assertFalse(validate(api, base/'terminal64.exe', job, marker, lambda _: None))

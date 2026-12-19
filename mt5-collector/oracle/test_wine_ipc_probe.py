import contextlib
import io
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from wine_ipc_probe import probe


class ProbeTests(unittest.TestCase):
    def verify(self, mt5, expected):
        output = io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            self.assertEqual(probe(mt5, "terminal64.exe", 15000), expected)
        mt5.initialize.assert_called_once_with("terminal64.exe", timeout=15000)
        mt5.shutdown.assert_called_once_with()
        self.assertNotIn("private-broker", output.getvalue())
        self.assertNotIn("123456789", output.getvalue())

    def test_initialization_failure_does_not_read_account(self):
        mt5 = Mock()
        mt5.initialize.return_value = False
        mt5.last_error.return_value = (-1, "private-broker")
        self.verify(mt5, 3)
        mt5.account_info.assert_not_called()

    def test_no_account(self):
        mt5 = Mock()
        mt5.account_info.return_value = None
        self.verify(mt5, 4)

    def test_read_only_or_fail_closed(self):
        for flag, result in ((False, 0), (True, 5), (None, 5)):
            with self.subTest(flag=flag):
                mt5 = Mock()
                mt5.account_info.return_value = SimpleNamespace(
                    trade_allowed=flag, login=123456789, server="private-broker"
                )
                self.verify(mt5, result)


if __name__ == "__main__":
    unittest.main()

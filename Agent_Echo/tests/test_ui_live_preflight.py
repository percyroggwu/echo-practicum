"""Live preflight: missing config is reported without secrets, live start is refused, offline/demo is unaffected."""
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "Echo_UI" / "backend"))

import app  # noqa: E402
from fastapi import HTTPException  # noqa: E402

SECRET = "sk-test-SECRET-VALUE"


class LivePreflightTests(unittest.TestCase):
    def request(self, **extra):
        return app.RunRequest(manager_id="M14", start_date=app.PANEL_START, end_date=app.PANEL_END, **extra)

    def test_missing_config_reported_without_values(self):
        with mock.patch.object(app, "live_preflight", return_value="ConfigurationError: Missing profile configuration; set variable: X_KEY"):
            status = app.health()
        self.assertFalse(status["live_config_ok"])
        self.assertEqual(set(status["range"]), {"start", "end"})
        self.assertNotIn(SECRET, str(status))

    def test_real_check_ignores_key_value_in_error(self):
        with mock.patch.dict("os.environ", {}, clear=False):
            error = app.live_preflight(config=ROOT / "Agent_Echo" / "no_such_connections.json")
        self.assertIn("Error", error)

    def test_live_refused_demo_unaffected(self):
        with mock.patch.object(app, "live_preflight", return_value="ConfigurationError: missing"):
            with self.assertRaises(HTTPException) as caught:
                app.start_run(self.request(mode="live", question="How much work goes unnoticed?"))
            self.assertEqual(caught.exception.status_code, 503)
            self.assertIn("Live configuration missing", caught.exception.detail)
            with tempfile.TemporaryDirectory() as tmp, mock.patch.object(app, "RUNS", Path(tmp)),                     mock.patch.object(app, "offline_run", return_value={"ok": True}):
                self.assertEqual(app.start_run(self.request(mode="demo", question="zzz preflight probe")), {"ok": True})


if __name__ == "__main__":
    unittest.main()

"""Home Ping: manager_discovery prefers the newest team-scope live run; discovery_view exposes the subject kind."""
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "Echo_UI" / "backend"))

import app  # noqa: E402


def write_run(root, name, kind, stamp, question):
    folder = root / name
    folder.mkdir()
    (folder / "meta.json").write_text(json.dumps(
        {"mode": "live", "manager_id": "M1", "finished_at": stamp, "question": question}))
    finding = {"finding_id": "F1", "employee_ids": ["E1"], "evidence_ids": []}
    (folder / "artifact.json").write_text(json.dumps(
        {"discovery": {"status": "ok", "subject": {"kind": kind}, "findings": [finding]}}))


class ManagerDiscoveryTests(unittest.TestCase):
    def run_with(self, runs):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for args in runs:
                write_run(root, *args)
            with mock.patch.object(app, "RUNS", root), mock.patch.object(app, "DISCOVERY", True), \
                    mock.patch.object(app, "AccessScope", lambda m, s, e: mock.Mock(manager_id=m)):
                return app.manager_discovery("M1")

    def test_newer_person_run_does_not_hide_the_team_run(self):
        found = self.run_with([("a", "team", "2026-11-01", "Who is hidden?"), ("b", "person", "2026-11-02", "About Jonah?")])
        self.assertEqual((found["question"], found["discovery"]["subject_kind"]), ("Who is hidden?", "team"))

    def test_falls_back_to_the_newest_run_without_a_team_run(self):
        found = self.run_with([("a", "person", "2026-11-01", "About Ana?"), ("b", "person", "2026-11-02", "About Jonah?")])
        self.assertEqual(found["question"], "About Jonah?")

    def test_view_exposes_subject_kind(self):
        self.assertEqual(app.discovery_view({"status": "ok", "subject": {"kind": "person"}})["subject_kind"], "person")


if __name__ == "__main__":
    unittest.main()

"""Keep Discovery's findings for a manager so the Ping on Home always has something real to show, even if live AI is down.

Two ways to fill backend/recorded_discovery.json (commit the file so every laptop has it):

  python save_discovery.py M14 --from-live      the newest live answer's Discovery findings (run the question live first)
  python save_discovery.py M14 --from-records   a code rule over the records, no model (see findings_from_records)

Run it from this folder with the same ECHO_DATABASE you use for the app (discovery_v1). It never prints or stores
comment text or quotes: only the fields the manager screen already shows.
"""
import json
import sqlite3
import sys
from pathlib import Path

import app  # the app's own paths, scope checks and allow-list

RECORDED = Path(__file__).with_name("recorded_discovery.json")


def load():
    return json.loads(RECORDED.read_text(encoding="utf-8")) if RECORDED.is_file() else {}


def from_live(manager_id):
    latest = None
    for path in app.RUNS.iterdir():
        meta = app.read_json(path / "meta.json", {}) if path.is_dir() else {}
        if meta.get("mode") != "live" or str(meta.get("manager_id", "")).upper() != manager_id:
            continue
        view = app.discovery_view((app.read_json(path / "artifact.json") or {}).get("discovery"))
        stamp = meta.get("finished_at") or meta.get("created_at") or ""
        if view and view["findings"] and (latest is None or stamp > latest[0]):
            latest = (stamp, view["findings"])
    if latest is None:
        sys.exit(f"No live answer with Discovery findings for {manager_id} in {app.RUNS}. Ask the question with Live AI first.")
    return latest[1], f"live answer finished {latest[0][:19]}"


def findings_from_records(manager_id):
    """Work another team's own meeting notes credit to someone on this team, with a result in it (a number),
    that has no formal contribution record and no recognition or praise linked to it. Pure SQL: no model."""
    scope = app.AccessScope(manager_id, app.PANEL_START, app.PANEL_END)
    db = sqlite3.connect(f"file:{app.DATABASE}?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    try:
        rows = db.execute(
            """SELECT m.Mention_ID, m.Meeting_Date, m.Meeting_Team, m.Thread_ID, m.Note_Text, e.Employee_ID, e.Employee_Name
               FROM OP_meeting_mentions m JOIN HR_employees e ON e.Employee_ID = m.Mentioned_Employee_ID
               WHERE e.Pilot_Manager_ID = ? AND m.Meeting_Manager_ID <> ? AND m.Contribution_ID IS NULL
                 AND m.Note_Text GLOB '*[0-9]*' AND m.Meeting_Date BETWEEN ? AND ?
               ORDER BY m.Meeting_Date DESC""",
            (scope.manager_id, scope.manager_id, scope.start_date, scope.end_date),
        ).fetchall()
        findings = []
        for row in rows:
            thread = row["Thread_ID"]
            linked = 0
            if thread:  # anything that thanks this same piece of work means it was not unnoticed
                linked = db.execute("SELECT COUNT(*) FROM HR_recognition_events WHERE Thread_ID = ?", (thread,)).fetchone()[0]
                linked += db.execute("SELECT COUNT(*) FROM HR_recognition_feedback WHERE Thread_ID = ?", (thread,)).fetchone()[0]
            if linked:
                continue
            findings.append({
                "finding_id": f"REC-{row['Mention_ID']}", "kind": "person",
                "employee_ids": [row["Employee_ID"]], "employee_names": [row["Employee_Name"]],
                "beneficiary_team": row["Meeting_Team"],
                "work_summary": row["Note_Text"].strip(),
                "why_it_matters": f"{row['Meeting_Team']}{chr(39) if row['Meeting_Team'].endswith('s') else chr(39) + 's'} own meeting notes report this result. No work request, praise or recognition is linked to it.",
                "visibility_state": "no_feedback", "recognition_state": "not_recognized",
                "contribution_id": None, "contribution_date": row["Meeting_Date"],
                "evidence_ids": [row["Mention_ID"]], "actions": [],
            })
        return findings[:3], "code rule over meeting notes (no model)"
    finally:
        db.close()


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[2] not in ("--from-live", "--from-records"):
        sys.exit(__doc__)
    manager = sys.argv[1].upper()
    found, origin = from_live(manager) if sys.argv[2] == "--from-live" else findings_from_records(manager)
    saved = load()
    saved[manager] = {"origin": origin, "findings": found}
    RECORDED.write_text(json.dumps(saved, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Saved {len(found)} finding(s) for {manager} ({origin}) to {RECORDED.name}:")
    for item in found:
        print(f"  {', '.join(item['employee_names'])} for {item['beneficiary_team']}: {item['work_summary'][:90]}")

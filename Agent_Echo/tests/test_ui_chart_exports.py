"""Chart exports (Power BI, Tableau, Excel, PowerPoint) for every chart kind: synthetic run in a temp folder, no server."""
import io
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "Echo_UI" / "backend"))

from fastapi import HTTPException  # noqa: E402
from openpyxl import load_workbook  # noqa: E402
from pptx import Presentation  # noqa: E402

import app as ui  # noqa: E402

CATEGORY = [{"team": t, "quarter": q, "score": 3 + i + j / 2, "n": 10 + i}
            for i, t in enumerate(("North", "South")) for j, q in enumerate(("2026-Q1", "2026-Q2", "2026-Q3"))]
POINTS = [{"x": 1.0 + i, "y": 2.0 + i * i, "group": "A" if i % 2 else "B", "weight": 5 + i} for i in range(6)]
SPECS = {
    "bar": ("category", dict(x="quarter", y="score")),
    "line": ("category", dict(x="quarter", y="score")),
    "histogram": ("category", dict(x="quarter", y="score")),
    "stacked_bar": ("category", dict(x="quarter", y="score", series="team")),
    "pie": ("category", dict(x="quarter", y="score")),
    "scatter": ("points", dict(x="x", y="y", series="group")),
    "bubble": ("points", dict(x="x", y="y", series="group", size="weight")),
    "heatmap": ("category", dict(x="quarter", y="score", series="team")),
}


def build_run(root, kind):
    source, fields = SPECS[kind]
    spec = {"source_id": "S1", "kind": kind, "title": f"{kind} chart", "x_label": fields["x"], "y_label": fields["y"], **fields}
    artifact = {"question": "How is it going?", "status": "complete", "visualization": {"charts": [spec]},
                "evidence": [{"citation_id": "S1", "sql": "SELECT 1", "rows": CATEGORY if source == "category" else POINTS}],
                "findings": [], "verification": {"decision": "accept"}}
    run = root / f"run_{kind}"
    run.mkdir(exist_ok=True)
    (run / "meta.json").write_text(json.dumps({"manager_id": "M0", "question": "How is it going?"}), encoding="utf-8")
    (run / "artifact.json").write_text(json.dumps(artifact), encoding="utf-8")
    return run.name, artifact


class ChartExportTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.original, ui.RUNS = ui.RUNS, Path(self.tmp.name)
        self.addCleanup(setattr, ui, "RUNS", self.original)

    def export(self, kind, handler):
        run_id, _ = build_run(ui.RUNS, kind)
        return handler(run_id, "S1")

    def test_excel_draws_each_kind_natively(self):
        expected = {"bar": "barChart", "histogram": "barChart", "stacked_bar": "barChart", "line": "lineChart", "pie": "pieChart",
                    "scatter": "scatterChart", "bubble": "bubbleChart"}
        for kind, tag in expected.items():
            with self.subTest(kind=kind):
                body = self.export(kind, ui.chart_excel).body
                with zipfile.ZipFile(io.BytesIO(body)) as archive:
                    xml = archive.read("xl/charts/chart1.xml").decode("utf-8")
                self.assertRegex(xml, rf"<(c:)?{tag}[ >]")
                if kind == "stacked_bar":
                    self.assertIn('val="stacked"', xml)
                if kind == "histogram":
                    self.assertRegex(xml, r'gapWidth val="0"')

    def test_excel_numbers_sheet_includes_size_column(self):
        sheet = load_workbook(io.BytesIO(self.export("bubble", ui.chart_excel).body))["Numbers"]
        self.assertEqual([c.value for c in sheet[1]], ["x", "y", "weight", "group"])

    def test_tableau_and_power_bi_produce_files_for_each_kind(self):
        for kind in ("bar", "line", "histogram", "stacked_bar", "pie", "scatter", "bubble"):
            with self.subTest(kind=kind):
                with zipfile.ZipFile(io.BytesIO(self.export(kind, ui.chart_tableau).body)) as archive:
                    twb = next(n for n in archive.namelist() if n.endswith(".twb"))
                    mark = {"line": "Line", "scatter": "Circle", "bubble": "Circle", "pie": "Pie"}.get(kind, "Bar")
                    self.assertIn(f'<mark class="{mark}"', archive.read(twb).decode("utf-8"))
                with zipfile.ZipFile(io.BytesIO(self.export(kind, ui.chart_powerbi).body)) as archive:
                    visuals = [archive.read(n).decode("utf-8") for n in archive.namelist() if n.endswith("visual.json")]
                    visual = {"line": "lineChart", "stacked_bar": "stackedColumnChart", "pie": "pieChart", "scatter": "scatterChart",
                              "bubble": "scatterChart"}.get(kind, "clusteredColumnChart")
                    self.assertTrue(any(f'"visualType": "{visual}"' in v for v in visuals))

    def test_tableau_data_file_includes_size_column(self):
        with zipfile.ZipFile(io.BytesIO(self.export("bubble", ui.chart_tableau).body)) as archive:
            self.assertEqual(archive.read("Data/Datafiles/chart.csv").decode("utf-8").splitlines()[0], "x,group,y,weight")

    def test_csv_includes_size_column(self):
        run_id, _ = build_run(ui.RUNS, "bubble")
        self.assertEqual(ui.chart_csv(run_id, "S1").body.decode("utf-8").splitlines()[0], "x,group,y,weight")

    def test_csv_keeps_bubble_label_column(self):
        run_id, artifact = build_run(ui.RUNS, "bubble")
        artifact["evidence"][0]["rows"] = [{**r, "Label": f"Team {i}"} for i, r in enumerate(POINTS)]
        (ui.RUNS / run_id / "artifact.json").write_text(json.dumps(artifact), encoding="utf-8")
        lines = ui.chart_csv(run_id, "S1").body.decode("utf-8").splitlines()
        self.assertEqual((lines[0], lines[1].split(",")[-1]), ("x,group,y,weight,Label", "Team 0"))

    def test_chart_table_and_run_response_use_post_prep_rows(self):
        run_id, artifact = build_run(ui.RUNS, "bubble")
        long = [{"Team": f"T{i}", "Metric": m, "Value": i + k} for i in range(3) for k, m in enumerate(("Hours", "Score"))]
        artifact["evidence"][0]["rows"] = long
        artifact["visualization"]["charts"][0].update(x="Hours", y="Score", series=None, size=None, prep=[{"op": "pivot", "label": "Metric", "value": "Value"}])
        (ui.RUNS / run_id / "artifact.json").write_text(json.dumps(artifact), encoding="utf-8")
        _, columns, rows = ui.chart_table(run_id, "S1")
        self.assertEqual((columns, rows[0]), (["Hours", "Score", "Team"], [0, 1, "T0"]))  # Team is the point label
        spec = ui.get_run(run_id)["artifact"]["visualization"]["charts"][0]
        self.assertEqual(spec["rows"][0], {"Team": "T0", "Hours": 0, "Score": 1})
        self.assertNotIn("rows", json.loads((ui.RUNS / run_id / "artifact.json").read_text(encoding="utf-8"))["visualization"]["charts"][0])

    def test_powerpoint_charts(self):
        expected = {"bar": "COLUMN_CLUSTERED", "histogram": "COLUMN_CLUSTERED", "line": "LINE_MARKERS", "stacked_bar": "COLUMN_STACKED", "pie": "PIE", "scatter": "XY_SCATTER", "bubble": "BUBBLE"}
        for kind, name in expected.items():
            with self.subTest(kind=kind):
                run_id, artifact = build_run(ui.RUNS, kind)
                deck = ui.build_presentation({"Manager_ID": "M0", "Primary_Team": "North"}, [("How is it going?", {}, artifact)])
                charts = [s.chart for slide in Presentation(io.BytesIO(deck)).slides for s in slide.shapes if s.has_chart]
                self.assertEqual(len(charts), 1)
                self.assertEqual(charts[0].chart_type.name, name)

    def test_heatmap_is_refused_with_422(self):
        run_id, artifact = build_run(ui.RUNS, "heatmap")
        for handler in (ui.chart_excel, ui.chart_tableau, ui.chart_powerbi):
            with self.subTest(handler=handler.__name__):
                with self.assertRaises(HTTPException) as caught:
                    handler(run_id, "S1")
                self.assertEqual(caught.exception.status_code, 422)
                self.assertIn("does not support heatmap charts; download the SVG or CSV instead", caught.exception.detail)
        # The deck keeps a text slide instead of failing every question for one heatmap.
        deck = ui.build_presentation({"Manager_ID": "M0", "Primary_Team": "North"}, [("q", {}, artifact)])
        self.assertFalse(any(s.has_chart for slide in Presentation(io.BytesIO(deck)).slides for s in slide.shapes))


if __name__ == "__main__":
    unittest.main()

import csv
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from agents.chart_export import ChartError, apply_prep, export_charts
from agents import AccessScope
from agents.visualizer import validate_visuals, source_facts, chart_schema

SCOPE = AccessScope("M14", "2026-07-01", "2026-09-30")


def source(rows, **extra):
    return [{"citation_id": "SQL1", "producer": "DataBuilder", "sql": "SELECT 1", "scope": SCOPE.__dict__, "truncated": False, "rows": rows, **extra}]


def spec(kind, x, y, series=None, prep=None, size=None, unit="Contributions"):
    return {"source_id": "SQL1", "kind": kind, "x": x, "y": y, "series": series, "title": "t", "x_label": x, "y_label": y,
            "unit": unit, "denominator": None, "size": size, "prep": prep}


def plan(*charts):
    return {"charts": list(charts), "reason": "r"}


class ChartPrepTests(unittest.TestCase):
    def test_schema_describes_heatmap_field_roles(self):
        props = chart_schema["properties"]
        for field, role in (("x", "column category"), ("series", "row category"), ("y", "cell value"), ("x_label", "column title"), ("y_label", "color legend")):
            self.assertIn(role, props[field]["description"])

    def test_heatmap_total_rows_filtered_by_where(self):
        months = [f"2026-{m:02d}" for m in range(1, 13)]
        rows = [{"Team": f"T{t}", "Month": m, "Value": t + 1} for t in range(7) for m in months + ["2026-Q2"]]
        self.assertEqual(len(rows), 91)
        prep = [{"op": "where", "column": "Month", "not_in": ["2026-Q2"]}]
        out = validate_visuals(plan(spec("heatmap", "Month", "Value", "Team", prep)), source(rows), SCOPE)
        self.assertEqual(len(apply_prep(rows, prep)), 84)
        self.assertEqual(len(out["charts"]), 1)

    def test_bar_units_split_into_two_charts(self):
        rows = [{"X_Label": u, "Team": t, "Value": 1.5} for u in ("Contributions", "Hours") for t in "ABC"]
        charts = [spec("bar", "Team", "Value", None, [{"op": "where", "column": "X_Label", "in": [u]}], unit=u) for u in ("Contributions", "Hours")]
        self.assertEqual(len(validate_visuals(plan(*charts), source(rows), SCOPE)["charts"]), 2)  # same y/x but different prep: not duplicates
        mixed = spec("bar", "X_Label", "Value", unit="Contributions")
        with self.assertRaises(ChartError):
            validate_visuals(plan(mixed), source(rows), SCOPE)

    def test_bubble_pivot_then_cap_after_prep(self):
        rows = [{"Team": f"T{i}", "Group_Label": g, "Value": i + j} for i in range(31) for j, g in enumerate(("Contributions", "Hours", "People"))]
        prep = [{"op": "pivot", "label": "Group_Label", "value": "Value"}]
        self.assertEqual(len(rows), 93)
        with self.assertRaises(ChartError):
            validate_visuals(plan(spec("bubble", "Hours", "Contributions", size="People")), source(rows), SCOPE)
        wide = apply_prep(rows, prep)
        self.assertEqual(len(wide), 31)
        validate_visuals(plan(spec("bubble", "Hours", "Contributions", size="People", prep=prep)), source(rows), SCOPE)

    def test_wide_row_unpivoted_to_bars(self):
        row = {f"Metric_{i}": i for i in range(16)}
        prep = [{"op": "unpivot", "columns": list(row), "label": "Item", "value": "Value"}]
        out = validate_visuals(plan(spec("bar", "Item", "Value", prep=prep)), source([row]), SCOPE)
        self.assertEqual(len(out["charts"]), 1)
        self.assertEqual(len(apply_prep([row], prep)), 16)

    def test_bad_prep_rejected_with_facts(self):
        dup = [{"Team": "A", "G": "x", "V": 1}, {"Team": "A", "G": "x", "V": 2}]
        with self.assertRaises(ChartError) as caught:
            apply_prep(dup, [{"op": "pivot", "label": "G", "value": "V"}])
        self.assertIn("duplicate", str(caught.exception))
        with self.assertRaises(ChartError) as caught:
            apply_prep(dup, [{"op": "where", "column": "Nope", "in": ["x"]}])
        self.assertIn("Available columns", str(caught.exception))
        self.assertIn("2 rows", str(caught.exception))
        with self.assertRaises(ChartError):
            apply_prep(dup, [{"op": "select", "columns": ["Team"]}] * 5)
        self.assertEqual(apply_prep(dup, [{"op": "sort", "column": "V", "desc": True, "limit": 1}]), [dup[1]])

    def test_truncated_chart_blocks_and_chart_rows_used(self):
        rows = [{"Team": f"T{i}", "Value": i} for i in range(10)]
        with self.assertRaises(ChartError):
            validate_visuals(plan(spec("bar", "Team", "Value")), source(rows, chart_rows=rows, truncated_chart=True), SCOPE)
        with self.assertRaises(ChartError):
            validate_visuals(plan(spec("bar", "Team", "Value")), source(rows, truncated=True), SCOPE)
        big = [{"Team": f"T{i}", "Value": i} for i in range(200)]
        top = [{"op": "sort", "column": "Value", "desc": True, "limit": 10}]
        validate_visuals(plan(spec("bar", "Team", "Value", prep=top)), source(big[:100], chart_rows=big, truncated=True), SCOPE)
        facts = source_facts(source(big[:100], chart_rows=big, truncated=True))["sources"][0]
        self.assertEqual(facts["rows"], 200)
        self.assertEqual(facts["columns"]["Team"]["distinct"], 200)
        self.assertEqual(len(facts["columns"]["Team"]["values"]), 20)

    def test_export_rows_equal_validated_rows(self):
        rows = [{"U": u, "Team": t, "Value": 1} for u in ("Hours", "Contributions") for t in "AB"]
        prep = [{"op": "where", "column": "U", "in": ["Hours"]}]
        evidence = source(rows)
        checked = validate_visuals(plan(spec("bar", "Team", "Value", prep=prep)), evidence, SCOPE)
        with TemporaryDirectory() as out:
            files = export_charts(checked["charts"], evidence, SCOPE, out)
            with Path(files[0]["csv"]).open(encoding="utf-8-sig", newline="") as handle:
                self.assertEqual(len(list(csv.DictReader(handle))), 2)


if __name__ == "__main__":
    unittest.main()

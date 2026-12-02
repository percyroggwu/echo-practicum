"""Evidence-bound visuals, retrieval context and real-connection failure boundaries."""

from dataclasses import asdict
import csv
from copy import deepcopy
from contextlib import redirect_stderr, redirect_stdout
import io
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

from agents import AccessScope, TextBuilderAgent, VisualizerAgent, VerifierAgent, OrchestratorAgent
from agents.connections import ModelRegistry
from agents.model import ConfigurationError, ModelTurn, ScriptedDemoModel
from agents.preflight import check_connections
from agents.visualizer import validate_visuals, ChartError, ChartPlanError, source_facts
from agents.chart_export import KINDS, svg_chart
from agents.text_builder import sentiment_summary, validate_sentiment_labels, SENTIMENT_LABELS
from agents.sentiment_rubric import SENTIMENT_RUBRIC_VERSION
from agents.data_access import ScopedData
from agents.runtime import RunBudget
from test_agents import SequenceModel, tool_turn
from test_workflow import report
import run_agent

SCOPE = AccessScope("M14", "2026-07-01", "2026-09-30")
DATABASE = Path(__file__).resolve().parents[1] / "data" / "echo.db"


def evidence():
    return [{"citation_id": "SQL1", "producer": "DataBuilder", "sql": "SELECT Team, Survey_Date, Mean_Score, Responses FROM survey_summary",
        "scope": SCOPE.__dict__, "truncated": False, "rows": [
            {"Team": "A", "Survey_Date": "2026-07-01", "Mean_Score": 3.2, "Responses": 10},
            {"Team": "A", "Survey_Date": "2026-08-01", "Mean_Score": None, "Responses": 8},
            {"Team": "A", "Survey_Date": "2026-09-01", "Mean_Score": 3.7, "Responses": 12}]}]


def plan():
    return {"charts": [{"source_id": "SQL1", "kind": "line", "x": "Survey_Date", "y": "Mean_Score",
        "series": "Team", "denominator": "Responses", "title": "Recognition trend <synthetic>",
        "x_label": "Survey date", "y_label": "Mean recognition score", "unit": "Score (1-5)"}],
        "reason": "The question asks for the quarterly trend; missing values remain missing."}


class VisualizationTests(unittest.TestCase):
    def test_facts_note_denominator_that_differs_from_roster_and_reject_nothing(self):
        def source(cid, denominators):
            return {"citation_id": cid, "rows": [{"Month": f"2026-0{i + 1}", "Avg_Per_Person": 2.0, "Denominator": d} for i, d in enumerate(denominators)]}
        facts = source_facts([source("SQL1", [35, 35, 35]), source("SQL2", [29, 30, 27])], roster_size=35)
        self.assertEqual(facts["roster_size"], 35)
        self.assertNotIn("note", facts["sources"][0])
        self.assertEqual(facts["sources"][1]["denominator_values"], {"Denominator": [27, 29, 30]})
        self.assertIn("Denominator 27/29/30; roster in scope 35", facts["sources"][1]["note"])
        self.assertNotIn("note", source_facts([source("SQL2", [29, 30, 27])])["sources"][0])  # no roster, no claim

    def test_export_preserves_exact_rows_missing_values_provenance_and_escaping(self):
        model = SequenceModel([tool_turn("submit_visuals", plan())])
        result = VisualizerAgent(SCOPE, model, "offline-scripted-demo").plan("Show the trend.", "Trend [SQL1].", evidence())
        with TemporaryDirectory() as output:
            files = VisualizerAgent.export(asdict(result), evidence(), SCOPE, output)
            svg = Path(files[0]["svg"]).read_text(encoding="utf-8")
            ET.fromstring(svg)
            self.assertIn("&lt;synthetic&gt;", svg)
            self.assertIn("N/A", svg)
            # The line cannot bridge the null August value.
            self.assertEqual(svg.count("<polyline"), 2)
            with Path(files[0]["csv"]).open(encoding="utf-8-sig", newline="") as handle:
                rows = list(csv.DictReader(handle))
            self.assertEqual([row["Mean_Score"] for row in rows], ["3.2", "", "3.7"])
            meta = json.loads(Path(files[0]["metadata"]).read_text())
            self.assertEqual(meta["scope"], SCOPE.__dict__)
            self.assertEqual(meta["source_sql"], evidence()[0]["sql"])
            self.assertEqual(meta["row_count"], 3)
            # A category comparison is rendered from the same SQL rows, without re-aggregation.
            bar = plan(); bar["charts"][0]["kind"] = "bar"
            validate_visuals(bar, evidence(), SCOPE)
            bar_files = VisualizerAgent.export(bar, evidence(), SCOPE, Path(output) / "bars")
            bar_svg = Path(bar_files[0]["svg"]).read_text(encoding="utf-8")
            ET.fromstring(bar_svg)
            self.assertIn('Mean_Score=3.2; Responses=10', bar_svg)
            self.assertIn('Mean_Score=3.7; Responses=12', bar_svg)
            self.assertIn("N/A", bar_svg)

    def test_declared_unit_must_name_one_unit_kind(self):
        rows = [{"Item": "Recognition survey", "Value": 72.22}, {"Item": "Alpha", "Value": 4}]
        def chart(unit, y_label="y"):
            proposed = {"charts": [{"source_id": "SQL1", "kind": "bar", "x": "Item", "y": "Value", "series": None, "title": "t",
                "x_label": "x", "y_label": y_label, "unit": unit, "denominator": None}], "reason": "r"}
            return validate_visuals(proposed, [{**evidence()[0], "rows": rows}], SCOPE)
        for unit, label in (("Count or percent", "y"), ("Hours and contributions", "y"), ("count / %", "y"), ("Count", "Count or percent")):
            with self.assertRaises(ChartError) as caught:
                chart(unit, label)
            self.assertEqual(caught.exception.owner, "DataBuilder")
        for unit in ("Contributions", "Hours", "hours", "Percent", "Contributions per person", "Distinct contributions",
                     "Distinct Contribution_ID", "distinct cross-team contributions", "percent of responses rated 4 or 5",
                     "Score (1-5)", "unspecified in exploratory query", "Contributions per month / average per person",
                     "Contributions per month / average contributions per person"):
            chart(unit, unit)

    def test_one_y_axis_must_not_mix_units(self):
        def chart(rows, x, series, kind="bar"):
            source = {**evidence()[0], "rows": rows}
            proposed = {"charts": [{"source_id": "SQL1", "kind": kind, "x": x, "y": "Value", "series": series, "title": "t",
                "x_label": "x", "y_label": "y", "unit": "u", "denominator": None}], "reason": "r"}
            return validate_visuals(proposed, [source], SCOPE)
        long = [{"Group_Label": g, "Metric": m, "Value": v} for g, m, v in (
            ("Jonah", "Contributions", 8), ("Team average", "Contributions", 4.97),
            ("Jonah", "Effort hours", 117), ("Team average", "Effort hours", 57.9))]
        for kind in ("bar", "stacked_bar"):
            with self.assertRaises(ChartError) as caught:
                chart(long, "Group_Label", "Metric", kind)
            self.assertEqual(caught.exception.owner, "DataBuilder")
            self.assertNotIn("117", str(caught.exception))
            self.assertIn("'Contributions' (count), 'Effort hours' (hours)", str(caught.exception))
            self.assertIn("one query per unit", str(caught.exception))
        same_unit = [{"Group_Label": g, "Metric": "Contributions", "Value": v} for g, v in (("Jonah", 8), ("Team average", 4.97))]
        chart(same_unit, "Metric", "Group_Label")
        chart(same_unit, "Group_Label", None)
        teams = [{"Team": t, "Month": m, "Value": 1} for t in ("Alpha", "Beta") for m in ("Jan", "Feb")]
        chart(teams, "Team", "Month")
        # a measure-named column passes when every label shares one known unit kind
        chart([{"Metric": m, "Month": "2026-01", "Value": v} for m, v in (("Jonah contributions", 8), ("Team avg contributions per person", 5))],
              "Month", "Metric", "line")
        for labels in (("Contributions", "Effort hours"), ("Contributions", "Jonah")):
            with self.assertRaises(ChartError):
                chart([{"Metric": m, "Month": "2026-01", "Value": 1} for m in labels], "Month", "Metric", "line")
        # scatter/bubble unit lists the x, y and size units: not a mixed y axis
        bubble = {"source_id": "SQL1", "kind": "bubble", "x": "X", "y": "Y", "size": "S", "series": None, "title": "t",
                  "x_label": "x", "y_label": "Contributions", "unit": "Hours, contributions, people", "denominator": None}
        validate_visuals({"charts": [bubble], "reason": "r"}, [{**evidence()[0], "rows": [{"X": 1, "Y": 2, "S": 3}, {"X": 2, "Y": 3, "S": 4}]}], SCOPE)
        # One unit per label, and a category column that merely contains "unit" is not a measure column.
        hours = [{"Business_Unit": u, "Measure_Group": g, "Value": 1} for u in ("Community", "Sales")
                 for g in ("Contribution hours", "Team contribution hours")]
        chart(hours, "Business_Unit", "Measure_Group")
        # Team names that merely contain a unit-like word (Accounts, HR) are categories, not measures.
        names = ("Accounting Operations Brand Content;Budget Controls;Business Systems;Campaign Operations;Commercial Finance;Customer Care;"
                 "Customer Insights;Customer Renewals;Data Platforms;Demand Programs;Employee Experience;Enterprise Accounts;Escalation Services;"
                 "Financial Planning;HR Business Partners;Infrastructure;Order Fulfillment;People Operations;Process Improvement;Product Research;"
                 "Prototype Testing;Regional Accounts;Release Engineering;Research Operations;Resource Planning;Sales Operations;Service Delivery;"
                 "Support Quality;Talent Development;Technical Support").replace("Operations Brand", "Operations;Brand").split(";")
        self.assertEqual(len(names), 31)
        grid = [{"Partner_Team": t, "Month": m, "Value": 1.5} for t in names for m in ("2026-08", "2026-09", "2026-10")]
        chart(grid, "Partner_Team", "Month", "heatmap")
        chart(grid, "Month", "Partner_Team", "heatmap")
        # The replay case still fails: every label names a unit and two kinds appear (also under a Category column).
        for column in ("Metric", "Category"):
            mixed = [{"Group_Label": g, column: m, "Value": 1} for g in ("Jonah", "Team") for m in ("Other-team contributions", "Other-team hours")]
            with self.assertRaises(ChartError):
                chart(mixed, "Group_Label", column)

    def test_chart_export_names_points_and_skips_repeated_unit(self):
        from agents.chart_export import axis_caption, label_column
        spec = {"kind": "bubble", "x": "X", "y": "Y", "series": None, "size": "S", "denominator": None}
        rows = [{"X": 1, "Y": 2, "S": 3, "Team": "t", "Label": "Alpha"}, {"X": 2, "Y": 3, "S": 4, "Team": "u", "Label": "Beta"}]
        self.assertEqual(label_column(spec, rows), "Label")
        self.assertIsNone(label_column({**spec, "kind": "bar"}, rows))
        self.assertEqual(axis_caption({"y_label": "Hours", "unit": "hours"}), "Hours")
        self.assertEqual(axis_caption({"y_label": "Mean score", "unit": "Score (1-5)"}), "Mean score · Score (1-5)")

    def test_bubble_series_with_one_row_each_becomes_point_labels(self):
        from agents.chart_export import label_column
        rows = [{"Label": f"Team {i}", "X": i, "Y": i + 1, "S": 2} for i in range(31)]
        spec = {"source_id": "SQL1", "kind": "bubble", "x": "X", "y": "Y", "series": "Label", "title": "t", "x_label": "x",
                "y_label": "y", "unit": "Hours", "denominator": None, "size": "S"}
        source = [{**evidence()[0], "rows": rows}]
        checked = validate_visuals({"charts": [dict(spec)], "reason": "r"}, source, SCOPE)["charts"][0]
        self.assertIsNone(checked["series"])
        self.assertEqual(label_column(checked, rows), "Label")
        # A real grouping of 31 points into 31 > 6 series is still a spec error owned by Visualizer.
        grouped = [{**row, "Label": f"P{i}", "G": f"g{i % 8}"} for i, row in enumerate(rows)]
        with self.assertRaises(ChartError) as caught:
            validate_visuals({"charts": [{**spec, "series": "G"}], "reason": "r"}, [{**source[0], "rows": grouped}], SCOPE)
        self.assertEqual(caught.exception.owner, "Visualizer")

    def test_rejects_unknown_sources_columns_truncation_and_foreign_scope(self):
        for mutation in ("source", "column", "truncated", "scope", "producer"):
            proposed, sources = plan(), evidence()
            if mutation == "source": proposed["charts"][0]["source_id"] = "survey:comment"
            if mutation == "column": proposed["charts"][0]["y"] = "invented"
            if mutation == "truncated": sources[0]["truncated"] = True
            if mutation == "scope": sources[0]["scope"] = AccessScope("M15").__dict__
            if mutation == "producer": sources[0]["producer"] = "TextBuilder"
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                validate_visuals(proposed, sources, SCOPE)

    def test_rejects_duplicate_points_fake_numbers_nonfinite_values_and_missing_denominators(self):
        for mutation in ("duplicate", "string", "nan", "denominator", "zero_denominator", "invalid_date"):
            proposed, sources = plan(), evidence()
            if mutation == "duplicate": sources[0]["rows"].append(deepcopy(sources[0]["rows"][0]))
            if mutation == "string": sources[0]["rows"][0]["Mean_Score"] = "3.2"
            if mutation == "nan": sources[0]["rows"][0]["Mean_Score"] = float("nan")
            if mutation == "denominator": proposed["charts"][0]["denominator"] = None
            if mutation == "zero_denominator": sources[0]["rows"][0]["Responses"] = 0
            if mutation == "invalid_date": sources[0]["rows"][0]["Survey_Date"] = "2026-99-99"
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                validate_visuals(proposed, sources, SCOPE)

    def test_text_only_evidence_produces_no_chart_and_no_files(self):
        proposed = {"charts": [], "reason": "Only selected text examples exist; no indicator table."}
        model = SequenceModel([tool_turn("submit_visuals", proposed)])
        result = VisualizerAgent(SCOPE, model).plan("Explain themes.", "Limited context.", [
            {"citation_id": "survey:1", "text": "An anonymous comment", "anonymous": True}])
        self.assertEqual(json.loads(model.histories[0][0]["content"])["evidence"], [])
        with TemporaryDirectory() as output:
            self.assertEqual(VisualizerAgent.export(asdict(result), [], SCOPE, output), [])
            self.assertEqual(list(Path(output).iterdir()), [])

    def test_visualizer_repairs_invalid_plan_using_tool_feedback(self):
        invalid = plan(); invalid["charts"][0]["source_id"] = "SQL999"
        model = SequenceModel([tool_turn("submit_visuals", invalid), tool_turn("submit_visuals", plan())])
        result = VisualizerAgent(SCOPE, model).plan("Show trend.", "Trend [SQL1].", evidence())
        self.assertEqual(len(result.tool_trace), 2)
        self.assertIn("existing SQL", model.histories[1][-1]["output"])


    def month_rows(self, months):
        return [{"Team": "A", "Month": m, "Mean_Score": 3.0 + i, "Responses": 5} for i, m in enumerate(months)]

    def test_line_accepts_year_month_and_sorts_chronologically(self):
        sources = evidence(); sources[0]["rows"] = self.month_rows(["2026-09", "2026-07", "2026-08"])
        proposed = plan(); proposed["charts"][0]["x"] = "Month"
        validate_visuals(proposed, sources, SCOPE)
        svg = svg_chart(proposed["charts"][0], sources[0]["rows"], SCOPE)
        self.assertLess(svg.index(">2026-07<"), svg.index(">2026-08<"))
        self.assertLess(svg.index(">2026-08<"), svg.index(">2026-09<"))
        xs = [float(m) for m in re.findall(r'<circle cx="([\d.]+)"', svg)]
        self.assertEqual(xs, sorted(xs))
        self.assertEqual(re.findall(r"Mean_Score=([\d.]+)", svg), ["4.0", "5.0", "3.0"])

    def test_renderer_rejects_unknown_kind(self):
        chart = plan()["charts"][0]; chart["kind"] = "radar"
        with self.assertRaisesRegex(ValueError, "Unsupported chart kind 'radar'"):
            svg_chart(chart, evidence()[0]["rows"], SCOPE)

    def test_every_supported_kind_validates_and_exports(self):
        # scatter and bubble need numeric x columns: they have their own tests below.
        for kind in sorted(set(KINDS) - {"scatter", "bubble"}):
            proposed = plan(); proposed["charts"][0]["kind"] = kind
            if kind in ("histogram", "pie"): proposed["charts"][0]["series"] = None
            with self.subTest(kind=kind), TemporaryDirectory() as output:
                validate_visuals(proposed, evidence(), SCOPE)
                files = VisualizerAgent.export(proposed, evidence(), SCOPE, output)
                ET.fromstring(Path(files[0]["svg"]).read_text(encoding="utf-8"))

    def test_histogram_is_bar_over_prebinned_rows(self):
        bins = ["0-10", "10-20", "20-30", "5-9"]
        sources = evidence(); sources[0]["rows"] = [{"Bin": b, "Count": i + 1} for i, b in enumerate(bins)]
        proposed = {"charts": [{"source_id": "SQL1", "kind": "bar", "x": "Bin", "y": "Count", "series": None, "denominator": None,
            "title": "Distribution", "x_label": "Bin", "y_label": "Count", "unit": "Employees"}], "reason": "Data Builder binned the scores."}
        validate_visuals(proposed, sources, SCOPE)
        svg = svg_chart(proposed["charts"][0], sources[0]["rows"], SCOPE)
        positions = [svg.index(f">{b}<") for b in bins]
        self.assertEqual(positions, sorted(positions))

    def case(self, kind, rows, x, y, **fields):
        """A one-chart plan and its evidence for the given rows; fields override the chart defaults."""
        chart = {"source_id": "SQL1", "kind": kind, "x": x, "y": y, "series": None, "denominator": None, "size": None,
                 "title": f"{kind} <t>", "x_label": x, "y_label": y, "unit": "Units", **fields}
        return {"charts": [chart], "reason": "Test."}, [{**evidence()[0], "rows": rows}]

    def check_kind(self, proposed, sources, *labels):
        """Validate, export, parse the SVG and require the labels in it."""
        validate_visuals(proposed, sources, SCOPE)
        with TemporaryDirectory() as output:
            files = VisualizerAgent.export(proposed, sources, SCOPE, output)
            svg = Path(files[0]["svg"]).read_text(encoding="utf-8")
            ET.fromstring(svg)
            with Path(files[0]["csv"]).open(encoding="utf-8-sig", newline="") as handle:
                header = next(csv.reader(handle))
        for label in labels:
            self.assertIn(label, svg)
        return svg, header

    def assertRejected(self, proposed, sources, owner, text):
        with self.assertRaises(ChartError) as caught:
            validate_visuals(proposed, sources, SCOPE)
        self.assertEqual(caught.exception.owner, owner)
        self.assertIn(text, str(caught.exception))

    def test_null_denominator_rows_are_allowed(self):
        rows = [{"Entity": "2026-07", "Mean_Score": 4.0, "Responses": None}, {"Entity": "2026-08", "Mean_Score": 3.5, "Responses": 35}]  # Jonah, then the team
        for kind in ("bar", "line"):
            proposed, sources = self.case(kind, rows, "Entity", "Mean_Score", denominator="Responses")
            self.check_kind(proposed, sources, "Responses")
        for bad in (0, -1, "35"):
            proposed, sources = self.case("bar", [dict(rows[0], Responses=bad), rows[1]], "Entity", "Mean_Score", denominator="Responses")
            with self.subTest(denominator=bad):
                self.assertRejected(proposed, sources, "DataBuilder", "NULL means not applicable")
        proposed, sources = self.case("bar", rows, "Entity", "Mean_Score")
        self.assertRejected(proposed, sources, "Visualizer", "name the source denominator column")

    def test_requested_chart_rejects_empty_plan(self):
        empty = lambda reason: tool_turn("submit_visuals", {"charts": [], "reason": reason})
        model = SequenceModel([empty("one"), empty("two"), empty("three")])
        with self.assertRaises(ChartPlanError) as caught:
            VisualizerAgent(SCOPE, model).plan("Plot the recognition trend.", "Trend [SQL1].", evidence())
        self.assertEqual((len(model.histories), caught.exception.owner), (3, "Visualizer"))
        self.assertIn("A chart was requested", str(caught.exception))
        self.assertIn("insufficient_evidence", model.histories[1][-1]["output"])
        model = SequenceModel([empty("one"), tool_turn("submit_visuals", plan())])
        result = VisualizerAgent(SCOPE, model).plan("Show a heat map.", "", evidence())
        self.assertEqual(len(result.charts), 1)
        result = VisualizerAgent(SCOPE, SequenceModel([empty("No chart helps.")])).plan("Explain the themes.", "", evidence())
        self.assertEqual(result.charts, [])

    def test_first_decline_is_final_and_payload_carries_code_facts(self):
        decline = tool_turn("decline_task", {"reason_code": "insufficient_evidence", "reason": "No usable columns."})
        model = SequenceModel([decline, tool_turn("submit_visuals", plan())])
        result = VisualizerAgent(SCOPE, model).plan("Plot the recognition trend.", "Trend [SQL1].", evidence())
        self.assertEqual((result.charts, result.task_outcome["status"], len(model.histories)), ([], "declined", 1))
        facts = json.loads(model.histories[0][0]["content"])["facts"]
        self.assertEqual(facts["sources"], [{"citation_id": "SQL1", "rows": 3, "truncated": False, "columns": {
            "Team": {"type": "text", "distinct": 1, "values": ["A"]},
            "Survey_Date": {"type": "text", "distinct": 3, "values": ["2026-07-01", "2026-08-01", "2026-09-01"]},
            "Mean_Score": {"type": "numeric", "distinct": 2}, "Responses": {"type": "numeric", "distinct": 3}},
            "heatmap": {"x": "Survey_Date", "x_categories": 3, "series": "Team", "series_count": 1, "cells": 3, "fits": True, "exceeded": []}}])
        self.assertEqual((facts["limits"]["max_rows"], facts["limits"]["heatmap_max_rows"], facts["limits"]["max_series"],
                          facts["limits"]["max_x_categories"]), (48, 100, 6, KINDS))

    def two_charts(self, second_unit_rows=False):
        rows = [{"Who": w, "Metric": m, "Value": 1} for w in ("Jonah", "Team") for m in ("Jonah contributions", "Jonah hours")]
        source = {**evidence()[0], "citation_id": "SQL2", "rows": rows}
        good = {**plan()["charts"][0]}
        bad = {**good, "source_id": "SQL2", "kind": "bar", "x": "Who", "y": "Value", "series": "Metric", "denominator": None, "y_label": "v", "unit": "u"}
        return [evidence()[0], source], {"charts": [good, bad], "reason": "Two measures."}

    def test_valid_chart_survives_a_failed_sibling_and_failure_is_reported(self):
        sources, both = self.two_charts()
        failed = []
        kept = validate_visuals(both, sources, SCOPE, failed)
        self.assertEqual((len(kept["charts"]), [i for i, _ in failed], failed[0][1].owner), (1, [1], "DataBuilder"))
        with self.assertRaises(ChartError):
            validate_visuals(both, sources, SCOPE)
        model = SequenceModel([tool_turn("submit_visuals", both), tool_turn("submit_visuals", {**both, "reason": "again"}), tool_turn("submit_visuals", {**both, "reason": "third"})])
        result = VisualizerAgent(SCOPE, model).plan("Plot both measures.", "", sources)
        self.assertEqual(len(result.charts), 1)
        entry, = result.diagnostics["failed_charts"]
        self.assertEqual((entry["index"], entry["owner"]), (1, "DataBuilder"))
        self.assertIn("one query per unit", entry["message"])
        retry = json.loads(model.histories[1][-1]["output"])["error"]
        self.assertTrue(retry.startswith("charts[0] ok; charts[1] failed: "))

    def test_partial_failure_is_fixed_on_retry_without_failed_charts(self):
        sources, both = self.two_charts()
        fixed = {**both, "charts": both["charts"][:1]}
        model = SequenceModel([tool_turn("submit_visuals", both), tool_turn("submit_visuals", fixed)])
        result = VisualizerAgent(SCOPE, model).plan("Plot both measures.", "", sources)
        self.assertEqual((len(result.charts), "failed_charts" in result.diagnostics), (1, False))

    def test_decline_after_partial_success_returns_the_valid_chart(self):
        sources, both = self.two_charts()
        decline = tool_turn("decline_task", {"reason_code": "insufficient_evidence", "reason": "Cannot split."})
        result = VisualizerAgent(SCOPE, SequenceModel([tool_turn("submit_visuals", both), decline])).plan("Plot both.", "", sources)
        self.assertEqual((len(result.charts), result.diagnostics["failed_charts"][0]["index"], result.task_outcome), (1, 1, None))

    def test_all_charts_invalid_keeps_failure(self):
        sources, both = self.two_charts()
        both["charts"][0]["y"] = "Nope"
        model = SequenceModel([tool_turn("submit_visuals", both), tool_turn("submit_visuals", {**both, "reason": "b"}),
                               tool_turn("submit_visuals", {**both, "reason": "c"})])
        with self.assertRaises(ChartPlanError) as caught:
            VisualizerAgent(SCOPE, model).plan("Plot both measures.", "", sources)
        self.assertIn("charts[1] failed", str(caught.exception))

    def test_out_of_role_decline_is_accepted_immediately(self):
        model = SequenceModel([tool_turn("decline_task", {"reason_code": "out_of_role", "reason": "Pie charts are unsupported."})])
        result = VisualizerAgent(SCOPE, model).plan("Plot the recognition trend.", "Trend [SQL1].", evidence())
        self.assertEqual((result.task_outcome["status"], len(model.histories)), ("declined", 1))

    def test_decline_without_chart_request_is_accepted_immediately(self):
        decline = tool_turn("decline_task", {"reason_code": "insufficient_evidence", "reason": "No usable columns."})
        model = SequenceModel([decline])
        result = VisualizerAgent(SCOPE, model).plan("Explain the recognition trend.", "Trend [SQL1].", evidence())
        self.assertEqual((result.task_outcome["status"], len(model.histories)), ("declined", 1))

    def test_decline_after_code_rejection_is_accepted_without_override(self):
        invalid = plan(); invalid["charts"][0]["source_id"] = "SQL999"
        decline = tool_turn("decline_task", {"reason_code": "insufficient_evidence", "reason": "No usable columns."})
        model = SequenceModel([tool_turn("submit_visuals", invalid), decline])
        result = VisualizerAgent(SCOPE, model).plan("Plot the recognition trend.", "Trend [SQL1].", evidence())
        self.assertEqual((result.task_outcome["status"], len(model.histories)), ("declined", 2))

    def test_duplicate_and_axis_swapped_charts_rejected(self):
        proposed = plan(); proposed["charts"].append({**proposed["charts"][0], "title": "Same again"})
        self.assertRejected(proposed, evidence(), "Visualizer", "charts[1] duplicates charts[0]")
        proposed["charts"][1]["series"] = None  # another series is a different chart
        proposed["charts"][1]["denominator"] = "Responses"
        validate_visuals(proposed, evidence(), SCOPE)
        rows = [{"A": 1, "B": 5}, {"A": 2, "B": 3}, {"A": 4, "B": 8}]
        proposed, sources = self.case("scatter", rows, "A", "B")
        proposed["charts"].append({**proposed["charts"][0], "x": "B", "y": "A"})
        self.assertRejected(proposed, sources, "Visualizer", "charts[1] repeats charts[0] with the axes inverted")

    def test_histogram_validates_and_exports(self):
        rows = [{"Bin": b, "Count": c} for b, c in (("0-10", 3), ("10-20", 5), ("20-30", 2))]
        proposed, sources = self.case("histogram", rows, "Bin", "Count")
        svg, _ = self.check_kind(proposed, sources, "histogram chart", "&lt;t&gt;")
        positions = [svg.index(f">{b}<") for b in ("0-10", "10-20", "20-30")]
        self.assertEqual(positions, sorted(positions))
        for mutation, owner, text in (("series", "Visualizer", "series must be null"), ("negative", "DataBuilder", "must be >= 0"), ("duplicate", "DataBuilder", "duplicate")):
            proposed, sources = self.case("histogram", deepcopy(rows), "Bin", "Count", series="Bin" if mutation == "series" else None)
            if mutation == "negative": sources[0]["rows"][0]["Count"] = -1
            if mutation == "duplicate": sources[0]["rows"][1]["Bin"] = "0-10"
            with self.subTest(mutation=mutation):
                self.assertRejected(proposed, sources, owner, text)

    def test_stacked_bar_validates_and_exports(self):
        rows = [{"Month": m, "Team": t, "Count": c} for m, t, c in (("Jul", "Alpha", 4), ("Jul", "Beta", 6), ("Aug", "Alpha", 5), ("Aug", "Beta", 1))]
        proposed, sources = self.case("stacked_bar", rows, "Month", "Count", series="Team")
        svg, _ = self.check_kind(proposed, sources, "stacked_bar chart", ">Jul<", ">Alpha<", ">Beta<")
        self.assertEqual(len(re.findall(r"<rect[^>]*><title>", svg)), 4)  # one segment per (month, team)
        proposed, sources = self.case("stacked_bar", rows, "Month", "Count")
        self.assertRejected(proposed, sources, "Visualizer", "series is required for stacked_bar")
        proposed, sources = self.case("stacked_bar", deepcopy(rows), "Month", "Count", series="Team")
        sources[0]["rows"][0]["Count"] = -4
        self.assertRejected(proposed, sources, "DataBuilder", "must be >= 0")
        sources[0]["rows"][0].update(Count=4, Team="Beta")
        self.assertRejected(proposed, sources, "DataBuilder", "duplicate (x, series)")

    def test_scatter_validates_and_exports(self):
        rows = [{"Team": t, "Hours": h, "Score": s} for t, h, s in (("A", 10, 3.5), ("A", 10, 3.9), ("B", 20, 4.1))]
        proposed, sources = self.case("scatter", rows, "Hours", "Score", series="Team")  # duplicate (x, series) is allowed
        svg, _ = self.check_kind(proposed, sources, "scatter chart", ">A<", ">B<")
        self.assertEqual(len(re.findall(r'<circle [^>]*r="5"', svg)), 3)
        proposed, sources = self.case("scatter", deepcopy(rows), "Hours", "Score")
        sources[0]["rows"][0]["Hours"] = "10"
        self.assertRejected(proposed, sources, "DataBuilder", "never strings")
        sources[0]["rows"] = rows[:1]
        self.assertRejected(proposed, sources, "DataBuilder", "at least 2 points")

    def test_bubble_validates_and_exports(self):
        rows = [{"Team": "A", "Hours": 10, "Score": 3.5, "Size": 100}, {"Team": "B", "Hours": 20, "Score": 4.1, "Size": 400}]
        proposed, sources = self.case("bubble", rows, "Hours", "Score", size="Size", series="Team")
        svg, header = self.check_kind(proposed, sources, "bubble chart", "Size=400")
        self.assertEqual(header, ["Hours", "Score", "Team", "Size"])
        small, large = map(float, re.findall(r'<circle [^>]*r="([\d.]+)" fill=', svg))
        self.assertAlmostEqual(large / small, 2, places=1)  # area proportional to size

    def test_bubble_requires_size(self):
        rows = [{"Hours": 10, "Score": 3.5, "Size": 100}, {"Hours": 20, "Score": 4.1, "Size": -1}]
        proposed, sources = self.case("bubble", rows, "Hours", "Score")
        self.assertRejected(proposed, sources, "Visualizer", "size is required for bubble")
        proposed, sources = self.case("bubble", rows, "Hours", "Score", size="Size")
        self.assertRejected(proposed, sources, "DataBuilder", "size column 'Size'")

    def test_size_only_for_bubble(self):
        for kind in ("bar", "line", "scatter"):
            proposed = plan(); proposed["charts"][0].update(kind=kind, size="Responses")
            with self.subTest(kind=kind):
                self.assertRejected(proposed, evidence(), "Visualizer", f"size must be null for {kind}")

    def test_old_spec_without_size_still_validates(self):
        old = plan()
        self.assertNotIn("size", old["charts"][0])
        checked = validate_visuals(old, evidence(), SCOPE)
        self.assertIsNone(checked["charts"][0]["size"])
        with TemporaryDirectory() as output:
            files = VisualizerAgent.export(old, evidence(), SCOPE, output)
            ET.fromstring(Path(files[0]["svg"]).read_text(encoding="utf-8"))
            with Path(files[0]["csv"]).open(encoding="utf-8-sig", newline="") as handle:
                self.assertNotIn("size", next(csv.reader(handle)))

    def test_pie_validates_and_exports(self):
        rows = [{"Program": p, "Count": c} for p, c in (("Peer awards", 30), ("Spot bonus", 10), ("Thanks", 10))]
        proposed, sources = self.case("pie", rows, "Program", "Count")
        self.check_kind(proposed, sources, "pie chart", "Peer awards", "60.0%", "20.0%")
        many = [{"Program": f"P{i}", "Count": 1} for i in range(9)]
        for mutation, owner, text in (("slices", "DataBuilder", "exceed the pie maximum of 8"), ("zero", "DataBuilder", "sum to more than 0"),
                                      ("negative", "DataBuilder", "must be >= 0"), ("series", "Visualizer", "series must be null")):
            proposed, sources = self.case("pie", deepcopy(many if mutation == "slices" else rows), "Program", "Count", series="Program" if mutation == "series" else None)
            if mutation == "zero": [row.update(Count=0) for row in sources[0]["rows"]]
            if mutation == "negative": sources[0]["rows"][0]["Count"] = -1
            with self.subTest(mutation=mutation):
                self.assertRejected(proposed, sources, owner, text)

    def test_heatmap_validates_and_exports(self):
        rows = [{"Team": t, "Quarter": q, "Score": s} for t, q, s in (("Alpha", "Q1", 3.0), ("Alpha", "Q2", 4.5), ("Beta", "Q1", None), ("Beta", "Q2", 2.0))]
        proposed, sources = self.case("heatmap", rows, "Quarter", "Score", series="Team")
        svg, _ = self.check_kind(proposed, sources, "heatmap chart", ">Q1<", ">Alpha<", ">4.5<", ">N/A<", "linearGradient")
        proposed, sources = self.case("heatmap", rows, "Quarter", "Score")
        self.assertRejected(proposed, sources, "Visualizer", "series is required for heatmap")
        wide = [{"Team": f"T{i}", "Quarter": "Q1", "Score": i} for i in range(37)]
        proposed, sources = self.case("heatmap", wide, "Quarter", "Score", series="Team")
        self.assertRejected(proposed, sources, "DataBuilder", "37 x categories exceed the heatmap maximum of 36")
        proposed, sources = self.case("heatmap", wide[:7], "Quarter", "Score", series="Team")  # more than MAX_SERIES is fine here
        validate_visuals(proposed, sources, SCOPE)

    def test_heatmap_swap_relabels_x(self):
        rows = [{"Month": m, "Partner_Team": f"T{i}", "Value": i} for m in ("Jan", "Feb") for i in range(4)]
        proposed, sources = self.case("heatmap", rows, "Month", "Value", series="Partner_Team", x_label="Month")
        chart = validate_visuals(proposed, sources, SCOPE)["charts"][0]
        self.assertEqual((chart["x"], chart["series"], chart["x_label"]), ("Partner_Team", "Month", "Partner Team"))

    def test_heatmap_puts_larger_category_on_x_and_allows_one_row_per_cell(self):
        # Live run 2026-11-28: 31 partner teams x 3 months (93 rows) was declined with the teams as series.
        rows = [{"Month": m, "Partner_Team": f"Team {t:02d}", "Contribution_Count": t % 5 + 1}
                for m in ("2026-04-01", "2026-05-01", "2026-06-01") for t in range(31)]
        proposed, sources = self.case("heatmap", rows, "Month", "Contribution_Count", series="Partner_Team")
        chart = validate_visuals(proposed, sources, SCOPE)["charts"][0]
        self.assertEqual((chart["x"], chart["series"]), ("Partner_Team", "Month"))
        self.check_kind(proposed, sources, "Team 30", "2026-06-01")
        proposed, sources = self.case("bar", rows, "Partner_Team", "Contribution_Count", series="Month")
        self.assertRejected(proposed, sources, "DataBuilder", "must have 1-48 complete rows")

    def test_source_facts_report_heatmap_orientation_and_fit(self):
        def facts(teams):
            rows = [{"Month": m, "Partner_Team": f"T{t}", "N": 1} for m in ("a", "b", "c") for t in range(teams)]
            return source_facts([{"citation_id": "S", "rows": rows}])
        fit = facts(31)["sources"][0]["heatmap"]
        self.assertEqual((fit["x"], fit["x_categories"], fit["series_count"], fit["cells"], fit["fits"]), ("Partner_Team", 31, 3, 93, True))
        fit = facts(40)["sources"][0]["heatmap"]
        self.assertFalse(fit["fits"])
        self.assertTrue(any("40 x categories exceed the heatmap maximum of 36" in e for e in fit["exceeded"]))
        self.assertNotIn("heatmap_max_series", facts(3)["limits"])

    def test_visual_errors_name_field_columns_and_counts(self):
        proposed = plan(); proposed["charts"][0]["denominator"] = "the number of responses"
        with self.assertRaises(ChartError) as caught:
            validate_visuals(proposed, evidence(), SCOPE)
        self.assertIn("charts[0].denominator", str(caught.exception))
        self.assertIn("Available columns", str(caught.exception))
        self.assertEqual(caught.exception.owner, "Visualizer")
        sources = evidence(); sources[0]["rows"][0]["Survey_Date"] = None; sources[0]["rows"][1]["Survey_Date"] = None
        with self.assertRaises(ChartError) as caught:
            validate_visuals(plan(), sources, SCOPE)
        self.assertIn("2 of", str(caught.exception))
        self.assertEqual(caught.exception.owner, "DataBuilder")

    def test_identical_resubmission_stops_visualizer_after_two_calls(self):
        invalid = plan(); invalid["charts"][0]["denominator"] = "prose here"
        model = SequenceModel([tool_turn("submit_visuals", invalid), tool_turn("submit_visuals", invalid), tool_turn("submit_visuals", plan())])
        with self.assertRaises(ChartPlanError) as caught:
            VisualizerAgent(SCOPE, model).plan("Show trend.", "Trend [SQL1].", evidence())
        self.assertEqual(len(model.histories), 2)
        self.assertEqual(caught.exception.owner, "Visualizer")
        self.assertIn("Available columns", str(caught.exception))

    def test_null_x_rows_report_data_builder_as_owner(self):
        sources = evidence(); sources[0]["rows"][2]["Survey_Date"] = None
        bad = plan()
        model = SequenceModel([tool_turn("submit_visuals", bad)] * 1 + [tool_turn("submit_visuals", {**bad, "reason": "second"}), tool_turn("submit_visuals", {**bad, "reason": "third"})])
        with self.assertRaises(ChartPlanError) as caught:
            VisualizerAgent(SCOPE, model).plan("Show trend.", "Trend [SQL1].", sources)
        self.assertEqual(caught.exception.owner, "DataBuilder")


class RagAndConnectionTests(unittest.TestCase):
    def test_retrieved_text_is_in_the_next_generation_call_and_cited_in_output(self):
        agent = TextBuilderAgent(DATABASE, SCOPE, ScriptedDemoModel("TextBuilder"), "offline-scripted-demo")
        first = agent.searcher.search("recognition", "HR_survey_comments", "Recognition", 2)
        self.assertTrue(first["passages"])
        citation = first["passages"][0]["citation_id"]
        model = SequenceModel([tool_turn("search_text", {"query": "recognition", "source": "HR_survey_comments",
            "dimension": "Recognition", "limit": 2}), ModelTurn(text=f"Selected example [{citation}].")])
        agent.model = model
        try:
            result = agent.run("Show recognition comments.")
            context = json.loads(model.histories[1][-1]["output"])
            self.assertEqual(context["passages"][0]["text"], first["passages"][0]["text"])
            self.assertTrue(result.rag["context_supplied_to_generator"])
            self.assertIn(citation, result.rag["cited_ids"])
            self.assertEqual(result.rag["retrieval_calls"][0]["metadata"]["returned_count"], 2)
            self.assertEqual(result.rag["generation_mode"], "offline-scripted-demo")
        finally:
            agent.close()

    def test_empty_retrieval_cannot_be_marked_as_context_supplied(self):
        model = SequenceModel([tool_turn("search_text", {"query": "zzzxxyynevermatch", "source": None,
            "dimension": None, "limit": 2}), ModelTurn(text="No matching context was found.")])
        agent = TextBuilderAgent(DATABASE, SCOPE, model, "offline-scripted-demo")
        try:
            result = agent.run("Find an unavailable topic.")
            self.assertFalse(result.rag["context_supplied_to_generator"])
            self.assertEqual(result.rag["retrieval_calls"][0]["returned_ids"], [])
        finally:
            agent.close()

    def test_live_cli_without_configuration_writes_failed_artifact_without_a_demo(self):
        with TemporaryDirectory() as output, patch.dict("os.environ", {}, clear=True), \
             patch.object(ModelRegistry, "_local_value", return_value=""), \
             redirect_stdout(io.StringIO()) as stdout, redirect_stderr(io.StringIO()) as stderr:
            target = Path(output) / "live.json"
            code = run_agent.main(["orchestrator", "--manager", "M14", "--profile", "google_test",
                                   "--question", "Review recognition.", "--output", str(target)])
            self.assertEqual(code, 1)
            self.assertTrue(target.exists())
            saved = json.loads(target.read_text(encoding="utf-8"))
            self.assertEqual(saved["status"], "failed")
            self.assertEqual(saved["execution"]["generation_api_calls"], 0)
            self.assertEqual(saved["mode"], "live")
            self.assertIn("no offline fallback", stdout.getvalue())
            self.assertIn("GOOGLE_API_KEY", stderr.getvalue())

    def test_charts_export_on_the_scope_the_question_narrowed(self):
        # Live run 2026-11-18 20:46 UTC: an accepted Q2 answer failed visual_source because export used the CLI window.
        from agents.orchestrator import OrchestratorAgent
        real_run = OrchestratorAgent.run
        narrowed = {"manager_id": "M14", "start_date": "2026-04-01", "end_date": "2026-06-30"}

        def run_and_narrow(agent, *args, **kwargs):
            result = real_run(agent, *args, **kwargs)
            result.scope = dict(narrowed)
            for item in result.evidence:
                if item.get("producer") == "DataBuilder":
                    item["scope"] = dict(narrowed)
            return result
        with TemporaryDirectory() as output, patch.object(OrchestratorAgent, "run", run_and_narrow), \
             redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            target = Path(output) / "demo.json"
            code = run_agent.main(["orchestrator", "--manager", "M14", "--demo", "--output", str(target),
                                   "--charts-dir", str(Path(output) / "charts")])
            saved = json.loads(target.read_text(encoding="utf-8"))
            self.assertEqual((code, saved["status"]), (0, "complete"))
            self.assertTrue(saved["visualization"]["files"] and Path(saved["visualization"]["files"][0]["svg"]).is_file())

    def test_real_connection_probe_requires_credentials_instead_of_running_fixture(self):
        with patch.dict("os.environ", {}, clear=True):
            registry = ModelRegistry(force_profile="google_test", env_file=None)
            with self.assertRaises(ConfigurationError):
                check_connections(registry, ["Visualizer"])
            self.assertEqual(registry.execution_summary()["generation_api_calls"], 0)


class SentimentTests(unittest.TestCase):
    def documents(self):
        responses = ["I feel appreciated.", "I feel overlooked.", "We meet on Mondays.",
                     "Helpful feedback, but little recognition.", "N/A", "I feel appreciated."]
        return [dict(citation_id=f"survey:{index}", record_id=str(index), source="HR_survey_comments",
                     team="A", date="2026-09-01", dimension="Recognition", anonymous=True,
                     question="How is recognition?", response_text=text) for index, text in enumerate(responses)]

    def labels(self):
        return [dict(citation_id=doc["citation_id"], label=label, quote=doc["response_text"], reason="Test fixture.")
                for doc, label in zip(self.documents(), [*SENTIMENT_LABELS, "positive"])]

    def agent(self, turns):
        agent = TextBuilderAgent(DATABASE, SCOPE, SequenceModel(turns), "offline-unit-test")
        agent.sentiment_documents = self.documents()
        self.addCleanup(agent.close)
        return agent

    def test_complete_population_preserves_duplicate_text_and_denominators(self):
        agent = self.agent([tool_turn("submit_sentiment_batch", {"labels": self.labels()})])
        summary = agent.analyze_sentiment("Recognition")
        self.assertEqual(summary["eligible_comments"], 6)
        self.assertEqual(summary["classified_comments"], 6)
        row = summary["rows"][0]
        self.assertEqual(row["positive_count"], 2)
        self.assertEqual(row["positive_percent"], 33.33)
        self.assertEqual(row["indeterminate_percent"], 16.67)
        self.assertEqual(sum(row[label + "_count"] for label in SENTIMENT_LABELS), 6)
        self.assertFalse(summary["human_validated"])
        self.assertEqual(summary["rubric_version"], SENTIMENT_RUBRIC_VERSION)
        for version in ("survey-sentiment-v1", "survey-sentiment-v2"):
            historical = {**agent.sentiment_reports["SENTIMENT1"], "rubric_version": version}
            self.assertEqual(sentiment_summary(historical, agent.sentiment_documents)["rubric_version"], version)
        unversioned = dict(agent.sentiment_reports["SENTIMENT1"])
        unversioned.pop("rubric_version")
        self.assertEqual(sentiment_summary(unversioned, agent.sentiment_documents)["rubric_version"], "survey-sentiment-v1")
        self.assertEqual(len(agent.sentiment_reports["SENTIMENT1"]["source_hashes"]), 6)
        context = json.loads(agent.model.histories[0][0]["content"])
        self.assertEqual(len(context["comments"]), 6)
        self.assertNotIn("Response_Score", json.dumps(context))
        self.assertEqual(agent.analyze_sentiment("Recognition"), summary)
        self.assertEqual(len(agent.model.histories), 1)

    def test_unknown_duplicate_missing_ids_fake_quotes_and_empty_labels_are_rejected(self):
        for mutation in ("unknown", "duplicate", "missing", "quote", "category", "empty"):
            labels, documents = self.labels(), self.documents()
            if mutation == "unknown": labels[0]["citation_id"] = "survey:foreign"
            if mutation == "duplicate": labels[1]["citation_id"] = labels[0]["citation_id"]
            if mutation == "missing": labels.pop()
            if mutation == "quote": labels[0]["quote"] = "invented text"
            if mutation == "category": labels[0]["label"] = "happy"
            if mutation == "empty": documents[0]["response_text"] = ""; labels[0]["quote"] = None
            with self.subTest(mutation=mutation), self.assertRaises(ValueError):
                validate_sentiment_labels(labels, documents)

    def test_small_groups_are_suppressed_and_not_used_as_examples(self):
        documents = self.documents(); documents[-1]["team"] = "B"
        report = dict(citation_id="SENTIMENT1", dimension=None, scope=SCOPE.__dict__, mode="offline-unit-test", labels=self.labels())
        summary = sentiment_summary(report, documents)
        self.assertEqual(len(summary["rows"]), 1)
        self.assertEqual(summary["rows"][0]["Eligible_Comments"], 5)
        self.assertEqual(summary["suppressed_groups"], 1)
        self.assertNotIn("survey:5", [item["citation_id"] for item in summary["examples"]])

    def test_failed_classification_never_publishes_partial_percentages(self):
        invalid = self.labels()[:-1]
        agent = self.agent([tool_turn("submit_sentiment_batch", {"labels": invalid}),
                            tool_turn("submit_sentiment_batch", {"labels": []}),
                            tool_turn("submit_sentiment_batch", {"labels": []})])
        result = agent.analyze_sentiment("Recognition")
        self.assertEqual(result["status"], "incomplete")
        self.assertNotIn("rows", result)
        self.assertEqual(result["validated_comments"], 5)
        self.assertEqual(agent.sentiment_reports, {})

    def test_budget_preflight_refuses_large_population_without_model_calls(self):
        agent = self.agent([])
        agent.budget = RunBudget(model_limit=6)
        with self.assertRaisesRegex(ValueError, "No comments were classified"):
            agent.analyze_sentiment("Recognition")
        self.assertEqual(agent.model.histories, [])
        self.assertEqual(agent.sentiment_reports, {})

    def test_real_scope_population_has_no_identity_or_response_scores(self):
        backend = ScopedData(DATABASE, SCOPE)
        try:
            documents = backend.sentiment_documents()
            _, rows = backend.survey_rows(comments=True)
            self.assertEqual(len(documents), len(rows))
            self.assertEqual({doc["record_id"] for doc in documents}, {row["Comment_ID"] for row in rows})
            for doc in documents:
                self.assertTrue(SCOPE.start_date <= doc["date"] <= SCOPE.end_date)
                self.assertTrue(doc["anonymous"])
                self.assertFalse({"Employee_ID", "Employee_Name", "Anonymous_Response_Token", "Response_Score"} & doc.keys())
        finally:
            backend.close()

    def test_verifier_recomputes_sentiment_and_rejects_altered_counts(self):
        agent = self.agent([tool_turn("submit_sentiment_batch", {"labels": self.labels()})])
        summary = agent.analyze_sentiment("Recognition")
        verifier = VerifierAgent(SCOPE, None, "offline-unit-test", sentiment_reports=agent.sentiment_reports,
                                 sentiment_documents=agent.sentiment_documents)
        self.assertEqual(verifier.audit("Provisional result [SENTIMENT1].", [summary]), [])
        altered = deepcopy(summary); altered["rows"][0]["positive_count"] = 999
        self.assertTrue(verifier.audit("Result [SENTIMENT1].", [altered]))
        agent.sentiment_reports["SENTIMENT1"]["source_hashes"]["survey:0"] = "altered"
        self.assertTrue(verifier.audit("Result [SENTIMENT1].", [summary]))

    def test_sentiment_tool_context_is_not_mislabeled_as_ranked_text_rag(self):
        agent = self.agent([tool_turn("analyze_survey_sentiment", {"dimension": "Recognition"}),
            tool_turn("submit_sentiment_batch", {"labels": self.labels()}),
            ModelTurn(text="Provisional positive comment share: 33.33%, 2 of 6 comments [SENTIMENT1].")])
        result = agent.run("Classify all Recognition comments.")
        self.assertIn("SENTIMENT1", result.sentiment)
        self.assertFalse(result.rag["context_supplied_to_generator"])
        self.assertEqual(result.rag["retrieval_calls"], [])
        context = json.loads(agent.model.histories[-1][-1]["output"])
        self.assertEqual(context["classified_comments"], 6)
        self.assertEqual(context["rows"][0]["positive_count"], 2)

    def test_multiple_batches_classify_every_id_before_summarizing(self):
        documents = [dict(self.documents()[2], citation_id=f"survey:{index}", record_id=str(index)) for index in range(21)]
        ordered = sorted(documents, key=lambda doc: doc["citation_id"])
        labels = [dict(citation_id=doc["citation_id"], label="neutral", quote=doc["response_text"], reason="Test fixture.") for doc in ordered]
        agent = self.agent([tool_turn("submit_sentiment_batch", {"labels": labels[:20]}),
                            tool_turn("submit_sentiment_batch", {"labels": labels[20:]})])
        agent.sentiment_documents = documents
        summary = agent.analyze_sentiment(None)
        self.assertEqual(summary["classified_comments"], 21)
        self.assertEqual(summary["rows"][0]["neutral_percent"], 100)
        self.assertEqual([len(json.loads(history[0]["content"])["comments"]) for history in agent.model.histories], [20, 1])



if __name__ == "__main__":
    unittest.main()

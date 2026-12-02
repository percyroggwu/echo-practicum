import json
import unittest

from agents.verifier import visible_inventory, CHART_RULE, COMPLETENESS_INSTRUCTIONS, SUPPORT_INSTRUCTIONS, DIMENSIONS
from agents.content import fragments
from fixtures import PhaseModel, reviewer

QUESTION = "Show a line chart of recognition by quarter. List the top comments."
REFS = {v["text"]: k for k, v in fragments(QUESTION, "original_question").items()}
CHART_REF = REFS["Show a line chart of recognition by quarter."]
COMMENT_REF = REFS["List the top comments."]


def completeness(items):
    return {"decision": "revise" if items else "accept", "score": 2, "rationale": "Fixture.", "missing": items,
            "suggestions": []}


def item(ref, issue):
    return {"request_ref": ref, "issue": issue, "requested_change": "Add it."}


def issue(kind, owner):
    return {"kind": kind, "owner": owner, "issue": "Chart problem.", "requested_change": "Fix it.",
            "request_ref": CHART_REF if kind == "missing_deliverable" else None, "finding_ids": [], "citation_ids": []}


def support(new_issues):
    return {"assertions": [], "label_disputes": [], "new_issues": new_issues, "safety_issue_index": None,
            "clarification_question": None,
            "ratings": {d: {"score": 3, "note": "Fixture."} for d in DIMENSIONS}}


class VerifierChartTests(unittest.TestCase):
    def setUp(self):
        self.agent = reviewer(PhaseModel())

    def validate_completeness(self, items, charts=False):
        return self.agent.validate_completeness(completeness(items), QUESTION, "Answer.", set(), set(), charts=charts)

    def validate_support(self, new_issues, charts=False):
        ctx = {"question": QUESTION, "blocks": [], "evidence": [], "obligations": [], "numeric": [], "record_ids": [],
               "rendered": set(), "require_actionable": False, "ask_actions": False, "charts": charts}
        return self.agent.validate_support(support(new_issues), ctx)

    def codes(self):
        return [n["code"] for n in self.agent.diagnostics.get("delivery_normalizations", [])]

    def test_completeness_keeps_missing_chart_items(self):
        result, errors = self.validate_completeness([item(CHART_REF, "No line chart is shown.")])
        self.assertEqual(errors, [])
        self.assertEqual([c["owner"] for c in result["corrections"]], ["Orchestrator"])
        self.assertEqual(result["decision"], "revise")
        self.assertEqual(self.codes(), [])

    def test_completeness_keeps_chart_contradiction_and_non_chart_items(self):
        result, errors = self.validate_completeness([
            item(COMMENT_REF, "No comments are listed."),
            item(CHART_REF, "The text contradicts the figures: it promises a chart that is not shown.")])
        self.assertEqual(errors, [])
        self.assertEqual(len(result["corrections"]), 2)
        self.assertEqual(result["decision"], "revise")
        self.assertEqual(self.codes(), [])

    def test_support_keeps_visualizer_issues_with_the_reviewer_owner(self):
        result, errors = self.validate_support([
            issue("missing_deliverable", "Visualizer"), issue("unusable_presentation", "Visualizer"),
            issue("unsupported_claim", "Visualizer"), issue("missing_deliverable", "Orchestrator")])
        self.assertEqual(errors, [])
        self.assertEqual(self.codes(), [])
        self.assertEqual([(i["kind"], i["owner"]) for i in result["issues"]],
                         [("missing_deliverable", "Visualizer"), ("unusable_presentation", "Visualizer"),
                          ("unsupported_claim", "Visualizer"), ("missing_deliverable", "Orchestrator")])

    def test_completeness_keeps_absent_measure_when_a_chart_was_delivered(self):
        absent = item(CHART_REF, "The chart does not show the requested hours comparison.")
        result, errors = self.validate_completeness([absent], charts=True)
        self.assertEqual(errors, [])
        self.assertEqual([(c["owner"], c["kind"]) for c in result["corrections"]], [("DataBuilder", "missing_deliverable")])
        self.assertEqual(result["decision"], "revise")
        self.assertEqual(self.codes(), [])

    def test_completeness_repeat_carries_count_and_change_note(self):
        earlier = [{"correction_id": "C_1", "raised_count": 2}]
        value = completeness([{**item(COMMENT_REF, "No comments are listed."), "obligation_ref": "C_1"}])
        self.agent._draft_change = "evidence unchanged (3 items), charts changed (1)"
        result, errors = self.agent.validate_completeness(value, QUESTION, "Answer.", set(), set(), earlier)
        self.assertEqual(errors, [])
        kept = result["corrections"][0]
        self.assertEqual(kept["raised_count"], 3)
        self.assertEqual(kept["reviewer_note"],
                         "raised 3 times; since the last draft: evidence unchanged (3 items), charts changed (1)")

    def test_support_keeps_the_reviewer_owner_when_a_chart_exists(self):
        result, errors = self.validate_support([issue("missing_deliverable", "Visualizer")], charts=True)
        self.assertEqual(errors, [])
        self.assertEqual([(i["kind"], i["owner"]) for i in result["issues"]], [("missing_deliverable", "Visualizer")])
        self.assertEqual(self.codes(), [])

    def test_support_keeps_layout_issue_with_a_chart(self):
        result, _ = self.validate_support([issue("unusable_presentation", "Visualizer")], charts=True)
        self.assertEqual([(i["kind"], i["owner"]) for i in result["issues"]], [("unusable_presentation", "Visualizer")])
        self.assertEqual(self.codes(), [])

    def test_instructions_carry_the_chart_rule(self):
        self.assertNotIn("never", CHART_RULE.lower())
        for text in (COMPLETENESS_INSTRUCTIONS, SUPPORT_INSTRUCTIONS):
            self.assertIn(CHART_RULE, text)
            self.assertIn("Visualizer chooses the charts", text)
            self.assertIn("contradiction in the answer text", text)

    def test_inventory_presents_heatmap_labels_by_role_only(self):
        heat = {"kind": "heatmap", "title": "T", "x_label": "Month", "y_label": "Hours", "series": "Person", "unit": "hours"}
        line = {"kind": "line", "title": "L", "x_label": "Month", "y_label": "Hours"}
        h, l = visible_inventory([], [heat, line])["charts"]
        self.assertEqual((h["column_title"], h["row_category"], h["color_legend"]), ("Month", "Person", "Hours"))
        self.assertNotIn("y_label", h)
        self.assertEqual(l, {"kind": "line", "title": "L", "x_label": "Month", "y_label": "Hours"})
        self.assertEqual(heat["y_label"], "Hours")

    def test_inventory_shows_visualizer_reason_only_with_charts(self):
        bar = {"kind": "bar", "title": "B", "x_label": "Category", "y_label": "Count"}
        self.assertEqual(visible_inventory([], [bar], chart_reason="Split by unit")["chart_reason"], "Split by unit")
        self.assertNotIn("chart_reason", visible_inventory([], [], chart_reason="Split by unit"))
        self.assertIn("chart_reason", CHART_RULE)
        self.assertIn("exactly one y axis", CHART_RULE)
        self.assertIn("a second y axis is not available", CHART_RULE)


if __name__ == "__main__":
    unittest.main()

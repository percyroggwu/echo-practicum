import json
import unittest

from agents.zero_sugar import COMPLETENESS_INSTRUCTIONS, SUPPORT_INSTRUCTIONS, DIMENSIONS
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


class ZeroSugarChartTests(unittest.TestCase):
    def setUp(self):
        self.agent = reviewer(PhaseModel())

    def validate_completeness(self, items):
        return self.agent.validate_completeness(completeness(items), QUESTION, "Answer.", set(), set())

    def validate_support(self, new_issues):
        ctx = {"question": QUESTION, "blocks": [], "evidence": [], "obligations": [], "numeric": [], "record_ids": [],
               "rendered": set(), "require_actionable": False, "ask_actions": False}
        return self.agent.validate_support(support(new_issues), ctx)

    def codes(self):
        return [n["code"] for n in self.agent.diagnostics.get("delivery_normalizations", [])]

    def test_completeness_drops_missing_chart_items(self):
        result, errors = self.validate_completeness([item(CHART_REF, "No line chart is shown.")])
        self.assertEqual(errors, [])
        self.assertEqual(result["corrections"], [])
        self.assertEqual(result["decision"], "accept")
        self.assertEqual(self.codes(), ["chart_omission_dropped"])

    def test_completeness_keeps_chart_contradiction_and_non_chart_items(self):
        result, errors = self.validate_completeness([
            item(COMMENT_REF, "No comments are listed."),
            item(CHART_REF, "The text contradicts the figures: it promises a chart that is not shown.")])
        self.assertEqual(errors, [])
        self.assertEqual(len(result["corrections"]), 2)
        self.assertEqual(result["decision"], "revise")
        self.assertEqual(self.codes(), [])

    def test_support_drops_lime_presentation_issues_keeps_unsupported_claim(self):
        result, errors = self.validate_support([
            issue("missing_deliverable", "Lime"), issue("unusable_presentation", "Lime"),
            issue("unsupported_claim", "Lime"), issue("missing_deliverable", "Original")])
        self.assertEqual(errors, [])
        self.assertEqual(self.codes(), ["chart_layout_issue_dropped"] * 2)
        self.assertEqual([(i["kind"], i["owner"]) for i in result["issues"]],
                         [("unsupported_claim", "Lime"), ("missing_deliverable", "Original")])

    def test_instructions_carry_the_chart_rule(self):
        for text in (COMPLETENESS_INSTRUCTIONS, SUPPORT_INSTRUCTIONS):
            self.assertIn("Never report a chart as missing", text)
            self.assertIn("contradiction in the answer text", text)


if __name__ == "__main__":
    unittest.main()

"""Behavioral checks for metrics, bounded closure, routing and partial release."""

import json
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from agents import AccessScope, OrchestratorAgent, VerifierAgent
from agents.execution_log import RunLog
from agents.findings import cited_findings, clarification_question, normalize_citations
from agents.metrics import MetricCatalog
from agents.model import ModelTurn, ScriptedDemoModel
from agents.runtime import Specialist, function_tool, RunBudget, AgentRunError, AgentResult, reject_calls
from agents.tools import SQLReader
from agents.verifier import DIMENSIONS
from agents.data_builder import DataBuilderAgent
from test_agents import DATABASE, live_fixture, fixture_specialist, SequenceModel, tool_turn, completeness_turn, assertion_reviews


SCOPE = AccessScope("M14", "2026-07-01", "2026-09-30")


def tables():
    return {
        "employees": (["Employee_ID", "Team_Display_Name"], [("E1", "A"), ("E2", "A")]),
        "contributions": (["Contribution_ID", "Employee_ID", "Home_Team", "Beneficiary_Team", "Effort_Hours"],
                          [("C1", "E1", "A", "B", 2.0), ("C1", "E1", "A", "B", 2.0), ("C2", "E2", "A", "C", 3.5), ("C3", "E1", "A", "A", 1.0)]),
        "recognition_feedback": (["Interaction_ID", "Contribution_ID", "Interaction_Type", "Shared_With_Home_Manager"],
            [("R1", "C1", "Manager recognition", None), ("R2", "C1", "Manager recognition", None), ("R3", "C1", "Partner feedback", "No")]),
        "survey_summary": (["Team", "Survey_Date", "Dimension", "Responses", "Mean_Score", "Favorable_Percent"],
                             [("A", "2026-09-30", "Recognition", 10, 3.2, 40.0)]),
    }


def plan(numbers=True, text=False, chart=False, question=None, metric="none", dimension="", basis=None):
    return tool_turn("submit_plan", {"needs_numbers": numbers, "needs_text": text,
                                    "needs_sentiment": False,
                                    "include_chart": chart, "clarification_question": question,
                                    "clarification_basis": basis,
                                    "metrics": [] if metric == "none" else [{"metric": metric, "dimension": dimension or None}],
                                    "subject_kind": "team", "subject_names": [], "period_hint": None, "focus_hint": None})


class FixtureDataBuilder(Specialist):
    numeric_coverage = DataBuilderAgent.numeric_coverage
    has_pending_work = DataBuilderAgent.has_pending_work
    def __init__(self, database, scope, model, mode, budget=None):
        self.reader = SQLReader(tables(), scope)
        self.metric_calls = 0
        def run_metric(metric, dimension=None):
            self.metric_calls += 1
            return MetricCatalog(self.reader).run(metric, dimension)
        definitions = [function_tool("run_metric", "Validated metric", {"metric": {"type": "string"}, "dimension": {"type": ["string", "null"]}})]
        super().__init__("DataBuilder", "Use evidence.", model, scope, definitions, {"run_metric": run_metric}, mode, budget)

    def close(self):
        self.reader.close()


class ReviewModel:
    def __init__(self, outcomes):
        self.outcomes = iter(outcomes)
        self.calls = 0

    def respond(self, instructions, history, tools, require_tool=False):
        self.calls += 1
        if tools and tools[0]["name"] == "submit_completeness_review":
            return completeness_turn()
        payload = json.loads(history[0]["content"])
        outcome = next(self.outcomes)
        report = {"decision": "accept" if outcome == "accept" else "revise",
            'safety_issue_indices': [0] if outcome == 'unsafe' else [],
            "ratings": {d: {"score": 1 if d == "Safety / Appropriateness" and outcome == "unsafe" else 3,
                            "rationale": "Controlled test fixture."} for d in DIMENSIONS},
            "issues": [] if outcome == "accept" else ["The proposed disclosure risks identifying an anonymous respondent." if outcome == 'unsafe' else "Correct the specified issue."], "uncertainty": "Test fixture.",
            "finding_reviews": [{"finding_id": b["finding_id"],
                "decision": "revise" if "fabricated" in b["text"] else "supported",
                "reason": "Controlled test decision.", "assertions": assertion_reviews(b, evidence=payload.get("evidence"))} for b in payload["findings"]],
            "repair_targets": [] if outcome == "accept" else ["Visualizer" if outcome == "chart" else "Orchestrator"],
            "clarification_question": None,
            "correction_reviews": [{"correction_id": item["correction_id"], "status": "resolved",
                                    "reason": "Scripted resolution against the revised fixture."}
                                   for item in payload.get("previous_corrections", [])]}
        return live_fixture(tool_turn("submit_review", report), instructions, history, tools)


class MetricTests(unittest.TestCase):
    def setUp(self):
        self.reader = SQLReader(tables(), SCOPE)

    def tearDown(self):
        self.reader.close()

    def test_distinct_metric_handles_duplicate_contributions_and_multiple_feedback(self):
        result = MetricCatalog(self.reader).run("cross_team_contributions")
        self.assertEqual(result["metric_version"], 2)
        self.assertEqual(result["rows"], [{"Total_Contributions": 2, "With_Manager_Recognition": 1,
            "Without_Manager_Recognition": 1, "With_Partner_Feedback": 1, "Without_Any_Feedback": 1,
            "Praise_Reached_Manager": 0, "No_Praise": 1, "Praise_Not_Passed_On": 0, "Praised_Not_Recognized": 0,
            "Unnoticed_Contributions": 1, "Total_Hours": 5.5, "Unnoticed_Hours": 3.5, "Unnoticed_People": 1,
            "Top3_Unnoticed_Share_Percent": 100.0, "Own_Team_Contributions": 1, "Own_Team_Recognized_Percent": 0.0}])
        self.assertEqual(result["scope"], SCOPE.__dict__)
        self.assertIn("interaction period", result["metric_definition"])
        self.assertEqual(MetricCatalog(self.reader).run("cross_team_contributions", "None")["rows"], result["rows"])

    def test_known_unsafe_join_is_rejected_while_custom_sql_remains_available(self):
        with self.assertRaisesRegex(ValueError, "duplicate contributions"):
            self.reader.execute("SELECT COUNT(*) FROM contributions c LEFT JOIN recognition_feedback f ON c.Contribution_ID=f.Contribution_ID")
        rows = self.reader.execute("SELECT COUNT(DISTINCT Contribution_ID) AS n FROM contributions WHERE Home_Team<>Beneficiary_Team")["rows"]
        self.assertEqual(rows, [{"n": 2}])

    def test_metric_dimension_is_bound_and_empty_population_has_zero_counts(self):
        result = MetricCatalog(self.reader).run("survey_trend", "Recognition' OR 1=1 --")
        self.assertEqual(result["rows"], [])
        self.assertEqual(len(result["parameters"]), 1)
        with self.assertRaises(ValueError):
            MetricCatalog(self.reader).run("unknown")
        empty = tables(); empty["contributions"] = (empty["contributions"][0], [])
        reader = SQLReader(empty, SCOPE)
        try:
            row = MetricCatalog(reader).run("cross_team_contributions")["rows"][0]
            self.assertTrue(all(value in (0, None) for value in row.values()))
        finally:
            reader.close()

    def test_metric_metadata_tampering_is_detected_beyond_sql_replay(self):
        result = MetricCatalog(self.reader).run("cross_team_contributions")
        result["metric_definition"] = "Missing notes prove unfair treatment."
        verifier = VerifierAgent(SCOPE, ScriptedDemoModel("Verifier"), "offline-unit-test", sql_reader=self.reader)
        self.assertIn("Metric evidence differs from its validated definition.", verifier.audit("Two [SQL1].", [result]))

    def test_survey_dimension_case_and_whitespace_preserve_rows_and_replay(self):
        expected = MetricCatalog(self.reader).run("survey_trend", "Recognition")["rows"]
        self.assertTrue(expected)
        for dimension in ("recognition", "RECOGNITION", "  Recognition  "):
            with self.subTest(dimension=dimension):
                result = MetricCatalog(self.reader).run("survey_trend", dimension)
                self.assertEqual(result["rows"], expected)
                self.assertEqual(result["metric_version"], 2)
                verifier = VerifierAgent(SCOPE, None, sql_reader=self.reader)
                self.assertEqual(verifier.audit("Survey results [" + result["citation_id"] + "].", [result]), [])
        for dimension in ("Recognitio", "Unknown", "Recognition' OR 1=1 --"):
            self.assertEqual(MetricCatalog(self.reader).run("survey_trend", dimension)["rows"], [])


class ClosingTests(unittest.TestCase):
    def test_only_standalone_markdown_separators_are_excluded_from_findings(self):
        for separator in ("---", "***", "___", "-----", "- - -", " * * * ", "  _ _ _\t"):
            with self.subTest(separator=separator):
                blocks = cited_findings("Two contributions [SQL1].\n\n" + separator +
                                       "\n\nThere are nine fabricated contributions.")
                self.assertEqual([b["text"] for b in blocks],
                    ["Two contributions [SQL1].", "There are nine fabricated contributions."])
                self.assertEqual(blocks[-1]["citation_ids"], [])
        for text in ("--- Unsupported assertion", "---\nThere are nine contributions.",
                     "### There are 9 contributions", "- There are nine contributions."):
            self.assertEqual(len(cited_findings(text)), 1)

    def test_prepared_evidence_reaches_model_before_tool_free_interpretation(self):
        evidence = {"citation_id": "SQL1", "rows": [{"Responses": 32, "Mean_Score": 3.53}],
                    "scope": SCOPE.__dict__}
        observed = []
        class EvidenceModel:
            def respond(self, instructions, history, tools, require_tool=False):
                observed.append((history, tools, require_tool))
                self_payload = json.loads(history[-1]["content"].split("\n", 1)[1])
                row = self_payload["evidence"][0]["rows"][0]
                return ModelTurn(text=f"Mean {row['Mean_Score']} from {row['Responses']} responses [SQL1].")
        agent = fixture_specialist("DataBuilder", "Use evidence.", EvidenceModel(), SCOPE, [], {})
        result = agent.run("Show survey scores.", initial_evidence=[evidence])
        self.assertEqual(result.answer, "Mean 3.53 from 32 responses [SQL1].")
        self.assertEqual(result.evidence, [evidence])
        self.assertEqual(result.tool_trace, [])
        self.assertEqual(len(observed), 1)
        self.assertEqual(observed[0][1:], ([], False))

    def test_structured_repair_answers_every_outstanding_call(self):
        a, b = tool_turn("submit_plan", {}, "a"), tool_turn("submit_plan", {}, "b")
        turn = ModelTurn(calls=a.calls+b.calls)
        history = []
        reject_calls(history, turn, "One call only.")
        self.assertEqual([item["call_id"] for item in history], ["a", "b"])

    def test_only_known_explicit_citations_are_normalized(self):
        text = "Evidence `SQL1` and [SQL1, SQL2], but `SQL999` is unknown."
        normalized = normalize_citations(text, {"SQL1", "SQL2"})
        self.assertIn("Evidence [SQL1] and [SQL1] [SQL2]", normalized)
        self.assertIn("`SQL999`", normalized)

    def test_seventh_turn_has_no_tools_and_returns_existing_evidence(self):
        turns = [tool_turn("query", {"index": i}, str(i)) for i in range(6)]
        turns.append(ModelTurn(text="Evidence is available [SQL6]."))
        class Observed(SequenceModel):
            def respond(self, instructions, history, tools, require_tool=False):
                self.last_tools = tools
                self.last_instructions = instructions
                return super().respond(instructions, history, tools, require_tool)
        model = Observed(turns)
        agent = fixture_specialist("DataBuilder", "", model, SCOPE, [{"name": "query"}],
                           {"query": lambda index: {"citation_id": f"SQL{index+1}"}})
        result = agent.run("Query and finish.")
        self.assertEqual(result.answer, "Evidence is available [SQL6].")
        self.assertEqual(model.last_tools, [])
        self.assertIn("closing turn", model.last_instructions)

    def test_repeated_query_reuses_result_and_closes_with_no_new_execution(self):
        calls = []
        model = SequenceModel([tool_turn("query", {}), tool_turn("query", {}, "repeat"), ModelTurn(text="One result [SQL1].")])
        def query():
            calls.append(1)
            return {"citation_id": "SQL1"}
        result = fixture_specialist("DataBuilder", "", model, SCOPE, [{"name": "query"}], {"query": query}).run("Count.")
        self.assertEqual(len(calls), 1)
        self.assertEqual(len(result.evidence), 1)


class OutcomeTests(unittest.TestCase):
    def test_survey_plan_repairs_nonexistent_dimension_before_preparing_metric(self):
        with patch("agents.orchestrator.DataBuilderAgent", FixtureDataBuilder):
            coordinator = SequenceModel([plan(metric="survey_trend", dimension="quarter"),
                                         plan(metric="survey_trend", dimension=" recognition ")])
            agent = OrchestratorAgent(DATABASE, SCOPE, lambda name: coordinator, "offline-unit-test")
            agent.budget = RunBudget()
            try:
                result = agent.plan("Show Recognition scores by quarter.")
                self.assertEqual(result["metrics"][0]["dimension"], "Recognition")
                self.assertEqual(agent.specialists["DataBuilder"].metric_calls, 0)
            finally:
                agent.close()

    def test_nullable_tool_string_does_not_become_a_fake_clarification(self):
        for value in (None, "None", "null", "N/A", "  ", "None — all necessary details are supplied.",
                      "No clarification needed; proceeding."):
            self.assertIsNone(clarification_question(value))
        self.assertEqual(clarification_question("None of the dates are given; which quarter?"),
                         "None of the dates are given; which quarter?")
        model = SequenceModel([plan(False, False, False, "None")])
        agent = OrchestratorAgent(DATABASE, SCOPE, lambda name: model, "offline-unit-test")
        agent.budget = RunBudget()
        self.assertIsNone(agent.plan("Explain the boundary.")["clarification_question"])

    def test_chart_without_numbers_is_normalized_without_spending_an_attempt(self):
        model = SequenceModel([plan(False, True, True)])   # one response only: a rejection would fail
        agent = OrchestratorAgent(DATABASE, SCOPE, lambda name: model, "offline-unit-test")
        agent.budget = RunBudget()
        result = agent.plan("Summarize the comments.")
        self.assertEqual((result["include_chart"], result["needs_text"]), (False, True))

    def workflow(self, outcomes, texts, chart=False, prepared=False):
        coordinator = SequenceModel([plan(chart=chart, metric="cross_team_contributions" if prepared else "none"), tool_turn("ask_data_builder", {"question": "Count distinct cross-team contributions."})]
                                    + [ModelTurn(text=text) for text in texts])
        reviewer = ReviewModel(outcomes)
        data_builder = SequenceModel([tool_turn("run_metric", {"metric": "cross_team_contributions", "dimension": None}),
                                ModelTurn(text="Two distinct contributions [SQL1].")])
        if prepared:
            data_builder = SequenceModel([ModelTurn(text="Two distinct contributions [SQL1].")])
        requested = []
        def factory(name):
            requested.append(name)
            if name == "Orchestrator": return coordinator
            if name == "DataBuilder": return data_builder
            if name == "Verifier": return reviewer
            if name == "Visualizer" and chart: return ScriptedDemoModel("Visualizer")
            raise AssertionError("Unneeded role constructed: " + name)
        return OrchestratorAgent(DATABASE, SCOPE, factory, "offline-unit-test"), reviewer, requested







    def test_unsafe_package_cannot_release_partial_findings(self):
        with patch("agents.orchestrator.DataBuilderAgent", FixtureDataBuilder):
            agent, reviewer, requested = self.workflow(["unsafe"] * 4, ["Two contributions [SQL1]."] * 4)
            try:
                result = agent.run("Count.")
                self.assertEqual(result.status, "failed")
                self.assertNotIn("Two contributions", result.answer)
                self.assertTrue(all(f["status"] == "withheld" for f in result.findings))
            finally: agent.close()



    def test_clarification_has_no_specialist_calls(self):
        clarification = plan(False, False, False, "Should recognition mean manager recognition or any feedback?",
                             basis={"missing_field": "metric", "missing_detail": "Recognition definition",
                                    "blocking_reason": "Different recognition definitions produce different counts.",
                                    "request_excerpt": "Check recognition."})
        model = SequenceModel([clarification, clarification])
        requested = []
        def factory(name):
            requested.append(name)
            return model
        agent = OrchestratorAgent(DATABASE, SCOPE, factory, "offline-unit-test")
        result = agent.run("Check recognition.")
        self.assertEqual(result.status, "needs_clarification")
        self.assertEqual(requested, ["Orchestrator"])



if __name__ == "__main__":
    unittest.main()

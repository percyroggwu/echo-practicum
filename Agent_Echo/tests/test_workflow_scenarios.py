"""Key end-to-end workflow guarantees, scripted in the current protocol (submit_answer, review-v8).

Each scenario runs the real Original, Cherry, Vanilla, Lime and ZeroSugar classes over the
offline database with the scripted demo model, and changes only the reviewer judgment or the
transport under test. Scripted judgments are not accuracy evidence.
"""

from pathlib import Path
import tempfile
import json
import unittest
from unittest.mock import patch

from agents import AccessScope
from agents.model import ScriptedDemoModel
from agents.original import OriginalAgent, MAX_DRAFTS
from agents.cherry import CherryAgent
from agents.lime import LimeAgent, VisualizationResult
from agents.original import CHART_REQUEST
from agents.execution_log import explain_failure

DATABASE = Path(__file__).resolve().parents[1] / "data" / "echo.db"
SCOPE = AccessScope("M14", "2024-10-01", "2026-09-30")
QUESTION = "Show quarterly recognition survey metrics and anonymous comment examples."


def contradict_first(value):
    """A support review that fails the first assertion, so the draft must be revised."""
    first = value["assertions"][0]
    first.update(assessment="contradicted", problem="The cited source does not state this.")
    return value


class ScenarioModel(ScriptedDemoModel):
    """The demo model, with the reviewer's support judgment and provider failures injectable."""

    def __init__(self, name, log, support=None, fail_role=None):
        super().__init__(name)
        self.log, self.support, self.fail_role = log, support, fail_role

    def respond(self, instructions, history, tools, require_tool=False):
        tool = tools[0]["name"] if tools else None
        self.log.append((self.agent_name, tool))
        if self.agent_name == self.fail_role:
            raise RuntimeError("Model provider request failed: http 503")
        turn = super().respond(instructions, history, tools, require_tool)
        if tool == "submit_support_review" and self.support:
            import json
            call = turn.calls[0]
            value = self.support(json.loads(call.arguments), sum(1 for a, t in self.log if t == tool))
            call.arguments = json.dumps(value)
            turn.output_items[0]["arguments"] = call.arguments
        return turn


class WorkflowScenarios(unittest.TestCase):
    def run_workflow(self, support=None, fail_role=None, model_call_limit=32, question=QUESTION):
        log = []
        with tempfile.TemporaryDirectory() as cache:
            agent = OriginalAgent(DATABASE, SCOPE, lambda name: ScenarioModel(name, log, support, fail_role),
                                  "offline-scripted-demo", retrieval="lexical", cache_root=Path(cache),
                                  model_call_limit=model_call_limit)
            try:
                result = agent.run(question)
            finally:
                agent.close()
        return result, log

    @staticmethod
    def count(log, tool):
        return sum(1 for _, name in log if name == tool)

    def test_legacy_database_logs_that_the_subject_check_was_skipped(self):
        with patch("agents.original.record") as rec:
            self.run_workflow()
        events = {c.args[0]: c.kwargs for c in rec.call_args_list}
        self.assertEqual(events["subject_check_skipped"]["reason"], "legacy_database")

    def test_complete_workflow_delegates_and_always_verifies(self):
        result, log = self.run_workflow()
        roles = {role for role, _ in log}
        self.assertTrue({"Original", "Cherry", "Vanilla", "ZeroSugar"} <= roles)
        self.assertEqual((result.status, result.verification["decision"]), ("complete", "accept"))
        self.assertEqual(self.count(log, "submit_completeness_review"), 1)
        self.assertEqual(self.count(log, "submit_support_review"), 1)

    def test_rejected_draft_is_repaired_and_reviewed_again(self):
        result, log = self.run_workflow(support=lambda value, n: contradict_first(value) if n == 1 else value)
        self.assertEqual((result.status, result.verification["decision"]), ("complete", "accept"))
        self.assertEqual(result.verification["drafts_checked"], 2)
        self.assertEqual(self.count(log, "submit_support_review"), 2)

    def test_always_rejected_drafts_stop_at_the_limit_and_are_not_released_as_complete(self):
        result, log = self.run_workflow(support=lambda value, n: contradict_first(value))
        self.assertNotEqual(result.status, "complete")
        self.assertNotEqual(result.verification["decision"], "accept")
        self.assertEqual(self.count(log, "submit_support_review"), MAX_DRAFTS)

    def test_partial_release_withholds_the_contradicted_finding(self):
        failing = {}

        def support(value, n):
            failing["id"] = value["assertions"][0]["finding_id"]
            return contradict_first(value)
        result, _ = self.run_workflow(support=support)
        self.assertEqual(result.status, "partial")
        self.assertNotIn(failing["id"], result.verification.get("released_finding_ids", []))

    def test_call_budget_stops_the_workflow_without_an_unreviewed_release(self):
        result, log = self.run_workflow(support=lambda value, n: contradict_first(value), model_call_limit=14)
        self.assertNotEqual(result.status, "complete")
        self.assertLess(self.count(log, "submit_support_review"), MAX_DRAFTS)
        # The review reserve now stops the repair loop before the call limit is hit.
        self.assertEqual(result.verification["decision"], "revise")

    def chart_failure_run(self, owner="Lime", reserve=None, forced=True, declined=None):
        """A requested chart whose Lime plan always fails; the support review forces Original repair rounds."""
        class ChartFail(RuntimeError):
            pass
        def fail(*args, **kwargs):
            if declined:  # a declined plan is a normal result, not an exception
                return VisualizationResult([], "Task declined: " + declined["reason"], "m", [], {"status": "declined", **declined})
            error = ChartFail("Chart plan failed: x column has NULL values.")
            error.owner = owner
            raise error
        calls, delegations, original = [], [], OriginalAgent.set_delegations
        with patch.object(LimeAgent, "plan", autospec=True, side_effect=lambda self, *a, **k: (calls.append(1), fail())[1]), \
                patch.object(OriginalAgent, "set_delegations", lambda self, names: (delegations.append(set(names)), original(self, names))[1]), \
                patch("agents.original.REVIEW_RESERVE_CALLS", reserve if reserve is not None else 8):
            result, _ = self.run_workflow(support=(lambda value, n: contradict_first(value) if n < 2 else value) if forced else None,
                                          question="Show a line chart of " + QUESTION)
        return result, len(calls), delegations

    def test_unchanged_evidence_does_not_rerun_lime(self):
        result, plans, _ = self.chart_failure_run()
        self.assertGreater(result.verification["drafts_checked"], 1)
        self.assertEqual(plans, 1)

    def test_chart_correction_with_cherry_owner_delegates_to_cherry(self):
        result, plans, delegations = self.chart_failure_run("Cherry", forced=False)
        owners = [c["owner"] for r in result.verification["reviews"] for c in r["corrections"] if c["correction_id"].endswith("_chart")]
        self.assertEqual(owners[0], "Cherry")
        self.assertTrue(any("Re-query the data in the shape your CHART-READY DATA rules" in c["requested_change"] for r in result.verification["reviews"] for c in r["corrections"]))
        self.assertIn({"Cherry"}, delegations)

    def test_cherry_owned_chart_failure_reasks_cherry_with_the_failure_in_the_repair_round(self):
        from agents.model import ModelTurn, ToolCall
        import agents.original as original_module
        asked, real, scripted = [], original_module.chart_data_task, ScenarioModel.respond
        def spy(request, failure=None):  # the text Cherry's task is built from
            asked.append(failure)
            return real(request, failure)
        def respond(self, instructions, history, tools, require_tool=False):
            # The scripted Original never delegates in a repair round; a real model does once submit_answer is rejected.
            repair = any("REPAIR ROUND" in str(m.get("content", "")) for m in history if isinstance(m, dict))
            if self.agent_name == "Original" and repair and any(t["name"] == "ask_cherry" for t in tools) and not any(
                    isinstance(m, dict) and m.get("type") == "function_call_output" for m in history):
                call = ToolCall("redo-1", "ask_cherry", json.dumps({"question": "Re-query the chart data."}))
                return ModelTurn(calls=[call], output_items=[{"type": "function_call", "call_id": "redo-1",
                                                              "name": "ask_cherry", "arguments": call.arguments}])
            return scripted(self, instructions, history, tools, require_tool)
        with patch("agents.original.chart_data_task", spy), patch.object(ScenarioModel, "respond", respond):
            result, *_ = self.chart_failure_run("Cherry", forced=False)
        self.assertEqual(asked[0], None)  # the first Cherry task has no failure yet
        self.assertIn("x column has NULL values", asked[-1])  # the repair-round task carries the code's failure message

    def notes_of(self, **kwargs):
        """The chart text of every repair note Original is given."""
        notes = []
        real = OriginalAgent.chart_note
        with patch.object(OriginalAgent, "chart_note", lambda self, *a: notes.append(real(self, *a)) or notes[-1]):
            result, plans, _ = self.chart_failure_run(**kwargs)
        return result, plans, notes

    def test_cherry_owned_chart_failure_no_longer_blocks_submit_answer_but_reaches_the_note(self):
        result, _, notes = self.notes_of(owner="Cherry", forced=False)
        codes = [c for a in result.diagnostics["rejected_attempts"] for c in a["codes"]]
        self.assertNotIn("chart_data_required", codes)
        self.assertIn("x column has NULL values", notes[0])
        self.assertIn("owner Cherry", notes[0])

    def test_repeated_chart_failure_is_information_and_the_draft_limit_bounds_the_run(self):
        result, plans, notes = self.notes_of()
        self.assertEqual(plans, 1)
        self.assertEqual(result.verification["drafts_checked"], MAX_DRAFTS)
        self.assertNotEqual(result.status, "complete")
        self.assertIn("same evidence and the same failure as draft 1", " ".join(notes))

    def lime_partial(self, failed, reason="Counts charted; hours left out: no monthly source."):
        """Real scripted Lime plan, then a partial result: valid charts plus failed_charts and Lime's reason."""
        real = LimeAgent.plan
        def plan(lime, *a, **k):
            result = real(lime, *a, **k)
            result.reason = reason
            result.diagnostics = {**(result.diagnostics or {}), "failed_charts": failed}
            return result
        return patch.object(LimeAgent, "plan", plan)

    def test_valid_charts_are_published_and_failed_charts_go_to_cherry(self):
        failed = [{"index": 1, "message": "series mixes two units", "owner": "Cherry"}]
        with self.lime_partial(failed):
            result, _ = self.run_workflow(question="Show a line chart of " + QUESTION)
        self.assertTrue(result.visualization["charts"])
        self.assertNotEqual(result.status, "complete")  # the missing chart is still an open item
        chart = [c for c in result.verification["reviews"][0]["corrections"] if c["correction_id"].endswith("_chart")]
        self.assertEqual(chart[0]["owner"], "Cherry")
        self.assertIn("series mixes two units", chart[0]["requested_change"])

    def test_lime_reason_is_kept_on_partial_success_and_reaches_the_note(self):
        failed = [{"index": 1, "message": "hours rows mix a quarter total", "owner": "Lime"}]
        notes = []
        real = OriginalAgent.chart_note
        with self.lime_partial(failed), patch.object(OriginalAgent, "chart_note",
                                                     lambda self, *a: notes.append(real(self, *a)) or notes[-1]):
            result, _ = self.run_workflow(question="Show a line chart of " + QUESTION)
        self.assertEqual(result.visualization["reason"], "Counts charted; hours left out: no monthly source.")
        self.assertIn("hours left out: no monthly source", " ".join(notes))

    def test_open_chart_correction_blocks_reuse_of_the_prior_chart(self):
        agent = OriginalAgent(DATABASE, SCOPE, lambda name: None, "offline-scripted-demo")
        try:
            agent.numeric_fingerprint = lambda candidate: "same"
            plan, prior = {"include_chart": True}, {"charts": [{"id": "old"}]}
            agent.open_corrections = [{"issue": "The hours chart is missing."}]
            agent.chart_outcomes = {"same": {"failure": {"message": "x"}, "visualization": {"charts": []}, "draft": 1}}
            candidate = type("C", (), {"visualization": {}, "evidence": [], "diagnostics": {}})()
            failure = agent.plan_chart(plan, candidate, "Show a chart", [], prior, "same", set())
            self.assertTrue(failure["repeat"])  # reuse was skipped: the plan went on to the stored-outcome check
            agent.open_corrections = [{"issue": "Fix the wording."}]
            agent.plan_chart(plan, candidate, "Show a chart", [], prior, "same", set())
            self.assertIs(candidate.visualization, prior)
            self.assertIn("reused", agent.chart_note(None, []))
        finally:
            agent.close()

    def test_reviewer_correction_with_the_chart_id_is_superseded_not_duplicated(self):
        import agents.original as original_module
        bind, real_id = original_module.bind_corrections, original_module.candidate_id

        def bind_then_duplicate(corrections, findings, blocks, candidate_id):
            bind(corrections, findings, blocks, candidate_id)  # the reviewer raised the chart itself, with the id code will use
            corrections.append({"correction_id": "C_SAME_chart", "owner": "Original", "kind": "missing_deliverable",
                                "issue": "no chart", "requested_change": "add a chart", "citation_ids": [], "request_excerpt": None})
        # the answer-only id (chart block) is pinned so both corrections collide; the full-evidence id (line 638) stays real
        pinned = lambda answer, *rest: real_id(answer, *rest) if rest else "SAME"
        with patch("agents.original.candidate_id", pinned), patch("agents.original.bind_corrections", bind_then_duplicate):
            result, *_ = self.chart_failure_run("Cherry", forced=False)
        for review in result.verification["reviews"]:
            ids = [c["correction_id"] for c in review["corrections"]]
            self.assertEqual(len(ids), len(set(ids)))  # the submit_answer required list is built from these ids
        first = result.verification["reviews"][0]["corrections"]
        self.assertEqual([c["owner"] for c in first if c["correction_id"].endswith("_chart")], ["Cherry"])

    DECLINE = {"reason_code": "insufficient_evidence", "reason": "the rows cannot be charted"}

    def test_declined_chart_failure_carries_reason_and_owner(self):
        result, plans, _ = self.chart_failure_run(forced=False, declined=self.DECLINE)
        chart = [c for r in result.verification["reviews"] for c in r["corrections"] if c["correction_id"].endswith("_chart")]
        self.assertEqual(chart[0]["owner"], "Cherry")
        self.assertIn("the rows cannot be charted", chart[0]["requested_change"])
        self.assertNotIn("no detail", chart[0]["requested_change"])

    def test_decline_after_a_code_rejection_forwards_the_code_error_to_cherry(self):
        from agents.model import ModelTurn, ToolCall
        import agents.original as original_module
        code = "series column 'Group_Label' holds 4 distinct measures, so one y axis would mix units; re-query one query per unit"
        asked, real, scripted = [], original_module.chart_data_task, ScenarioModel.respond
        def spy(request, failure=None):
            asked.append(failure)
            return real(request, failure)
        def lime_plan(self, *a, **k):  # Lime's spec was rejected by code, then Lime declined in its own words
            self.diagnostics["rejected_attempts"] = [{"message": code, "owner": "Cherry"}]
            return VisualizationResult([], "Task declined: " + self.DECLINE["reason"], "m", [], {"status": "declined", **self.DECLINE})
        def respond(model, instructions, history, tools, require_tool=False):
            repair = any("REPAIR ROUND" in str(m.get("content", "")) for m in history if isinstance(m, dict))
            if model.agent_name == "Original" and repair and any(t["name"] == "ask_cherry" for t in tools) and not any(
                    isinstance(m, dict) and m.get("type") == "function_call_output" for m in history):
                call = ToolCall("redo-1", "ask_cherry", json.dumps({"question": "Re-query the chart data."}))
                return ModelTurn(calls=[call], output_items=[{"type": "function_call", "call_id": "redo-1",
                                                              "name": "ask_cherry", "arguments": call.arguments}])
            return scripted(model, instructions, history, tools, require_tool)
        with patch("agents.original.chart_data_task", spy), patch.object(ScenarioModel, "respond", respond),                 patch.object(LimeAgent, "DECLINE", self.DECLINE, create=True),                 patch.object(LimeAgent, "plan", lime_plan):
            result, _ = self.run_workflow(question="Show a line chart of " + QUESTION)
        self.assertIn(code, asked[-1])
        self.assertNotIn("the rows cannot be charted", asked[-1])
        chart = [c for r in result.verification["reviews"] for c in r["corrections"] if c["correction_id"].endswith("_chart")]
        self.assertIn(code, chart[0]["requested_change"])

    def test_explain_failure_task_declined_is_not_execution_error(self):
        self.assertNotIn("execution error", explain_failure({"error_category": "task_declined"}))

    def test_partial_run_keeps_reviewed_charts_and_requested(self):
        result, _ = self.run_workflow(support=lambda value, n: contradict_first(value), question="Show a line chart of " + QUESTION)
        self.assertEqual(result.status, "partial")
        self.assertTrue(result.visualization["charts"])
        self.assertIs(result.visualization["requested"], True)

    def test_partial_run_with_failed_chart_keeps_reason_for_ui(self):
        result, *_ = self.chart_failure_run()
        self.assertIs(result.visualization["requested"], True)
        self.assertTrue(result.visualization["reason"].startswith(("Requested chart could not be built", "Task declined")))

    def test_repeated_decline_stops_even_with_original_targets(self):
        result, plans, _ = self.chart_failure_run(declined={"reason_code": "out_of_role", "reason": "pie charts are not supported"})
        self.assertEqual(plans, 1)
        self.assertLess(result.verification["drafts_checked"], MAX_DRAFTS)
        self.assertGreater(result.verification["drafts_checked"], 1)

    def test_chart_request_matches_new_kinds(self):
        for kind in ("histogram", "bubble", "scatter", "pie", "heatmap"):
            self.assertTrue(CHART_REQUEST.search(f"Show a {kind} of scores"), kind)
        self.assertFalse(CHART_REQUEST.search("how many contributions"))

    def test_repair_stops_when_review_reserve_is_gone(self):
        result, *_ = self.chart_failure_run(reserve=10 ** 6)
        self.assertEqual(result.verification["drafts_checked"], 1)

    def test_chart_plan_tells_cherry_chart_requested(self):
        seen = []
        original = CherryAgent.run
        with patch.object(CherryAgent, "run", lambda self, *a, **k: (seen.append(k.get("context")), original(self, *a, **k))[1]):
            self.run_workflow(question="Show a line chart of " + QUESTION)
        self.assertTrue(seen)
        self.assertEqual(json.loads(seen[0][0]["content"]).get("chart_requested"), True)


    def test_reviewer_provider_failure_is_not_turned_into_an_accepted_answer(self):
        result, log = self.run_workflow(fail_role="ZeroSugar")
        self.assertNotEqual(result.status, "complete")
        self.assertNotEqual(result.verification.get("decision"), "accept")
        self.assertEqual(self.count(log, "submit_support_review"), 0)


if __name__ == "__main__":
    unittest.main()

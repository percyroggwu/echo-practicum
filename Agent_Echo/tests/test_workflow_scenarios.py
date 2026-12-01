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
    first = next(iter(value["assertions"].values()))[0]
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
            failing["id"] = next(iter(value["assertions"]))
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

    def test_lime_runs_every_draft_while_the_chart_failure_is_open(self):
        result, plans, _ = self.chart_failure_run()
        self.assertGreater(result.verification["drafts_checked"], 1)
        self.assertEqual(plans, result.verification["drafts_checked"])

    def test_chart_correction_names_the_owner_and_keeps_both_specialists_available(self):
        result, plans, delegations = self.chart_failure_run("Cherry", forced=False)
        owners = [c["owner"] for r in result.verification["reviews"] for c in r["corrections"] if c["correction_id"].endswith("_chart")]
        self.assertEqual(owners[0], "Cherry")
        self.assertFalse(any("Re-query" in c["requested_change"] for r in result.verification["reviews"] for c in r["corrections"]))
        self.assertIn({"Cherry", "Vanilla"}, delegations[1:])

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
        self.assertIn("Owner named by Lime or the validator: Cherry", notes[0])

    def test_repeated_chart_failure_is_information_and_the_draft_limit_bounds_the_run(self):
        result, plans, notes = self.notes_of()
        self.assertEqual(plans, MAX_DRAFTS)  # Lime runs every draft; nothing is reused
        self.assertEqual(result.verification["drafts_checked"], MAX_DRAFTS)
        self.assertNotEqual(result.status, "complete")
        self.assertIn("Lime gave the same reason_code on identical rows in draft 1", " ".join(notes))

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
            candidate = type("C", (), {"visualization": {}, "evidence": [], "diagnostics": {}, "answer": "a"})()
            with patch.object(LimeAgent, "plan", side_effect=RuntimeError("x")):
                failure = agent.plan_chart(plan, candidate, "Show a chart", [], prior, "same", set())
            self.assertIsNotNone(failure)  # reuse was skipped: Lime ran again
            self.assertIsNot(candidate.visualization, prior)
            agent.open_corrections = [{"issue": "Fix the wording."}]
            agent.plan_chart(plan, candidate, "Show a chart", [], prior, "same", set())
            self.assertIs(candidate.visualization, prior)
            self.assertIn("reused", agent.chart_note(None, []))
        finally:
            agent.close()

    def test_unchanged_chart_is_reported_with_what_it_draws(self):
        agent = OriginalAgent(DATABASE, SCOPE, lambda name: None, "offline-scripted-demo")
        try:
            chart = {"kind": "bar", "source_id": "S1", "x": "g", "y": "v", "series": None, "prep": None}
            evidence = [{"citation_id": "S1", "rows": [{"g": "a", "v": 2}, {"g": "b", "v": 3}]}]
            agent.numeric_fingerprint = lambda candidate: "f"
            agent.open_corrections = [{"issue": "The chart is wrong."}]
            notes = []
            for _ in range(2):
                candidate = type("C", (), {"visualization": {}, "evidence": evidence, "diagnostics": {}, "answer": "a"})()
                with patch.object(LimeAgent, "plan", return_value=VisualizationResult(charts=[dict(chart)], reason="r", mode="m", tool_trace=[])):
                    agent.plan_chart({"include_chart": True}, candidate, "Show a chart", [], None, "f", set())
                notes.append(agent.chart_note(None, agent.open_corrections))
            self.assertNotIn("unchanged", notes[0])
            self.assertIn("unchanged since draft 1", notes[1])
            self.assertIn("2 x values from 'g'", notes[1])
        finally:
            agent.close()

    def test_cherry_repeat_is_reported_as_no_new_evidence(self):
        agent = OriginalAgent(DATABASE, SCOPE, lambda name: None, "offline-scripted-demo")
        try:
            item = {"citation_id": "S1", "sql": "select 1"}
            child = type("Child", (), {"required_metrics": None, "team_metric_blocked": None, "handlers": {},
                                       "draft_blocks": {}, "draft_texts": {}})()
            child.run = lambda *a, **k: type("R", (), {"scope": agent.scope.__dict__, "evidence": [item], "status": "complete",
                                                       "task_outcome": {}, "answer": "", "claims": []})()
            child.numeric_coverage = lambda evidence: []
            child.close = lambda: None
            agent.specialists["Cherry"] = child
            agent.planned_metrics, agent.resolved_people, agent.prepared_metrics = [], [], {}
            agent.repair_round = 1
            agent.child_results.append({"agent": "Cherry", "scope": agent.scope.__dict__, "evidence": [item]})
            with patch("agents.original.asdict", lambda r: {"agent": "Cherry", "scope": r.scope, "evidence": r.evidence}),                     patch("agents.original.FactCatalog"):
                same = agent.delegate("Cherry", "again", "numeric")
                item2 = {"citation_id": "S2", "sql": "select 2"}
                child.run = lambda *a, **k: type("R", (), {"scope": agent.scope.__dict__, "evidence": [item, item2], "status": "complete",
                                                           "task_outcome": {}, "answer": "", "claims": []})()
                new = agent.delegate("Cherry", "different", "numeric")
            self.assertIn("no new evidence", same["no_new_evidence"])
            self.assertNotIn("no_new_evidence", new)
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
        self.assertEqual(chart[0]["owner"], "Lime")  # code no longer reassigns the owner from the reason code
        self.assertIn("the rows cannot be charted", chart[0]["requested_change"])
        self.assertNotIn("no detail", chart[0]["requested_change"])

    def test_decline_with_data_needed_makes_cherry_the_owner_and_reaches_the_note(self):
        decline = {**self.DECLINE, "data_needed": "monthly hours per team"}
        result, _, notes = self.notes_of(forced=False, declined=decline)
        chart = [c for r in result.verification["reviews"] for c in r["corrections"] if c["correction_id"].endswith("_chart")]
        self.assertEqual(chart[0]["owner"], "Cherry")
        self.assertIn("Lime says it needs from Cherry: monthly hours per team", chart[0]["requested_change"])
        self.assertIn("Lime says it needs from Cherry: monthly hours per team", notes[0])
        self.assertIn(f"Drafts remaining: {MAX_DRAFTS - 1}", notes[0])

    def test_repeat_fact_keys_on_reason_code_when_lime_rewords(self):
        calls = []
        def lime_plan(self, *a, **k):
            calls.append(1)
            reason = f"reworded {len(calls)}"
            return VisualizationResult([], "Task declined: " + reason, "m", [], {"status": "declined", "reason_code": "insufficient_evidence", "reason": reason})
        notes = []
        real = OriginalAgent.chart_note
        with patch.object(LimeAgent, "plan", lime_plan),                 patch.object(OriginalAgent, "chart_note", lambda self, *a: notes.append(real(self, *a)) or notes[-1]):
            self.run_workflow(support=lambda value, n: contradict_first(value) if n < 2 else value, question="Show a line chart of " + QUESTION)
        self.assertIn("same reason_code on identical rows in draft 1", " ".join(notes))

    def test_decline_after_a_code_rejection_keeps_the_code_error_as_the_chart_message(self):
        code = "series column 'Group_Label' holds 4 distinct measures, so one y axis would mix units; re-query one query per unit"
        def lime_plan(self, *a, **k):  # Lime's spec was rejected by code, then Lime declined in its own words
            self.diagnostics["rejected_attempts"] = [{"message": code, "owner": "Cherry"}]
            return VisualizationResult([], "Task declined: " + self.DECLINE["reason"], "m", [], {"status": "declined", **self.DECLINE})
        with patch.object(LimeAgent, "DECLINE", self.DECLINE, create=True), patch.object(LimeAgent, "plan", lime_plan):
            result, _ = self.run_workflow(question="Show a line chart of " + QUESTION)
        chart = [c for r in result.verification["reviews"] for c in r["corrections"] if c["correction_id"].endswith("_chart")]
        self.assertIn(code, chart[0]["requested_change"])
        self.assertEqual(chart[0]["owner"], "Cherry")  # named by the validator, shown as a fact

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

    def test_lime_decline_with_drafts_left_does_not_stop_the_run_and_reaches_the_note(self):
        result, plans, notes = self.notes_of(forced=False, declined=self.DECLINE)
        self.assertGreater(plans, 1)  # Lime ran again; the decline did not end the run
        self.assertGreater(result.verification["drafts_checked"], 1)
        text = " ".join(notes)
        for fact in ("CHART FACTS", "insufficient_evidence", "the rows cannot be charted", "Lime gave the same reason_code on identical rows in draft 1"):
            self.assertIn(fact, text)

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

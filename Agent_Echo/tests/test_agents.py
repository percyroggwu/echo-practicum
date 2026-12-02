"""Offline checks of authorization, numeric evidence, retrieval and agent loops."""

from dataclasses import asdict
import hashlib
import json
from pathlib import Path
import sqlite3
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from agents import AccessScope, DataBuilderAgent, TextBuilderAgent
from agents.data_access import ScopedData, open_source
from agents.model import ConfigurationError, ModelTurn, ResponsesModel, ScriptedDemoModel, ToolCall
from agents.runtime import Specialist, function_tool, parse_decline, without_chart_rows, without_rows
from agents.tools import SQLReader, TextSearch

DATABASE = Path(__file__).resolve().parents[1] / "data" / "echo.db"


class SequenceModel:
    def __init__(self, turns):
        self.turns = iter(turns)
        self.histories = []

    def respond(self, instructions, history, tools, require_tool=False):
        self.histories.append(json.loads(json.dumps(history)))
        if tools and tools[0]["name"] == "submit_completeness_review":
            return completeness_turn()
        return live_fixture(next(self.turns), instructions, history, tools)


def tool_turn(name, arguments, identifier="test-call"):
    call = ToolCall(identifier, name, json.dumps(arguments))
    return ModelTurn(calls=[call], output_items=[{
        "type": "function_call", "call_id": call.call_id, "name": call.name,
        "arguments": call.arguments}])


def live_fixture(turn, instructions, history, tools):
    """Translate canonical saved fixtures to current live reference delivery only.

    No judgments or missing fields are invented. Invalid fixture content stays invalid.
    Canonical replay/validator tests still use tool_turn and render_answer directly.
    """
    context = {}
    for entry in history:
        try:
            value = json.loads(entry.get('content', ''))
        except (ValueError, TypeError):
            continue
        if isinstance(value, dict):
            context.update(value)
    marker = '{"excerpt_catalog":'
    if marker in instructions:
        context.update(json.JSONDecoder().raw_decode(instructions[instructions.index(marker):])[0])

    def reference(text, catalog, source=None):
        if text is None:
            return None
        exact = next((key for key, value in catalog.items()
                     if (source is None or value['source_id'] in source)
                     and isinstance(text, str) and text in value['text']), None)
        if exact:
            return exact
        # Older fixtures used a 100-character source prefix spanning sentences.
        for doc in context.get('comments', []):
            if (source is None or doc['citation_id'] in source) and isinstance(text, str) and text in doc.get('response_text', ''):
                return next((key for key, value in catalog.items()
                             if value['source_id'] == doc['citation_id'] and value['text'] in text), 'INVALID_EXCERPT')
        return 'INVALID_EXCERPT'

    changed = []
    for call in turn.calls:
        schema = next((tool.get('parameters', {}) for tool in tools if tool['name'] == call.name), {})
        try:
            args = json.loads(call.arguments)
        except ValueError:
            changed.append(call)
            continue
        if not isinstance(args, dict):
            changed.append(call)
            continue
        if call.name == 'submit_grounded_answer' and 'reuse_ids' in schema.get('properties', {}):
            if set(args) == {'fact_ids', 'interpretations', 'proposals'}:
                args.update(reuse_ids=[], remove_ids=[])
            # Canonical historical fixtures have no delivery-edit explanation field.
            # This explicit scripted reason is not a model-quality judgment.
            if 'removal_reasons' in schema.get('properties', {}) and 'removal_reasons' not in args:
                args['removal_reasons'] = [{'block_id': key, 'reason': 'Controlled fixture replacement.'}
                    for key in args.get('remove_ids', [])]
            for kind in ('interpretations', 'proposals'):
                if not isinstance(args.get(kind), list):
                    continue
                for item in args[kind]:
                    if isinstance(item, dict) and 'quote' in item:
                        # Source-list validation is exercised independently of quote delivery.
                        refs = item.get('citation_ids')
                        item['quote_ref'] = reference(item.pop('quote'), context.get('excerpt_catalog', {}),
                                                      refs if isinstance(refs, list) and refs else None)
        if call.name == 'submit_sentiment_batch' and 'excerpt_catalog' in context:
            for item in args.get('labels', []):
                if isinstance(item, dict) and 'quote' in item:
                    item['quote_ref'] = reference(item.pop('quote'), context['excerpt_catalog'], [item.get('citation_id')])
        if call.name in {'submit_review', 'submit_completeness_review'}:
            if 'rating_explanations' in schema.get('properties', {}) and 'rating_explanations' not in args:
                # Versioned delivery of the existing scripted rationale, not a new
                # judgment. Explicit malformed/missing-value cases use {} or null.
                args['rating_explanations'] = {d: {'dimension': d, 'evidence_refs': ['candidate'],
                    'observation': rating.get('rationale', '')} for d, rating in args.get('ratings', {}).items()}
            for correction in args.get('corrections', []):
                if isinstance(correction, dict) and 'request_excerpt' in correction:
                    correction['request_ref'] = reference(correction.pop('request_excerpt'), context.get('question_excerpts', {}))
                    if call.name == 'submit_review':
                        correction.setdefault('related_correction_id', None)
            review_schema = schema.get('properties', {}).get('finding_reviews', {})
            reviews = args.get('finding_reviews')
            if review_schema.get('type') == 'object' and isinstance(reviews, list):
                keys = [item.get('finding_id') for item in reviews if isinstance(item, dict)]
                if len(keys) == len(reviews) and len(set(keys)) == len(keys):
                    args['finding_reviews'] = {item['finding_id']: {k: v for k, v in item.items() if k != 'finding_id'}
                                              for item in reviews}
        if call.name == 'submit_plan' and isinstance(args.get('clarification_basis'), dict):
            basis = args['clarification_basis']
            if 'request_excerpt' in basis:
                basis['request_ref'] = reference(basis.pop('request_excerpt'), context.get('question_excerpts', {}))
        changed.append(ToolCall(call.call_id, call.name, json.dumps(args)))
    if not changed:
        return turn
    return ModelTurn(turn.text, changed, [{'type': 'function_call', 'call_id': call.call_id,
        'name': call.name, 'arguments': call.arguments} for call in changed])


def fixture_specialist(*args, **kwargs):
    """A Data Builder-shaped runtime double must expose the real role's reader counter."""
    agent = Specialist(*args, **kwargs)
    if agent.name == 'DataBuilder':
        agent.reader = SimpleNamespace(counter=0)
    return agent


def completeness_turn(decision="accept", issues=(), suggestions=(), score=3):
    """Default coverage fixture for tests focused on the separate source-review stage."""
    return tool_turn("submit_completeness_review", {"decision": decision, "score": score,
        "rationale": "Controlled visible-answer review fixture.", "issues": list(issues), "suggestions": list(suggestions)})


def assertion_reviews(block, assessment="supported", evidence=None):
    """Scripted whole-block judgment; semantic decomposition is exercised separately."""
    refs = block["citation_ids"]
    if evidence:
        known = {item.get("citation_id") for item in evidence}
        refs = [key for key in refs if key in known]
        if not refs and assessment == "supported" and block.get("kind") != "proposal":
            assessment = "insufficient_evidence"
    return [{"claim": "Controlled assessment of " + block["finding_id"], "kind": "proposal" if block.get("kind") == "proposal" else "factual",
             "citation_ids": refs, "assessment": assessment,
             "reason": "Controlled assertion judgment; not measured analytical accuracy."}]


class StructuredAgentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.original_hash = hashlib.sha256(DATABASE.read_bytes()).hexdigest()
        cls.scope = AccessScope("M14", "2026-07-01", "2026-09-30")
        cls.agent = DataBuilderAgent(DATABASE, cls.scope, ScriptedDemoModel("DataBuilder"), "offline-scripted-demo")

    @classmethod
    def tearDownClass(cls):
        cls.agent.close()
        assert hashlib.sha256(DATABASE.read_bytes()).hexdigest() == cls.original_hash

    def test_count_matches_direct_scoped_source(self):
        result = self.agent.reader.execute("SELECT COUNT(*) AS employees FROM employees")
        with open_source(DATABASE) as source:
            expected = source.execute("""SELECT COUNT(*) FROM HR_employees WHERE Pilot_Manager_ID=?
                AND Hire_Date<=? AND (Termination_Date IS NULL OR Termination_Date>=?)""",
                ("M14", "2026-09-30", "2026-07-01")).fetchone()[0]
        self.assertEqual(result["rows"][0]["employees"], expected)
        self.assertEqual(expected, 35)

    def test_other_manager_rows_are_absent_even_without_sql_filter(self):
        ids = {r["Employee_ID"] for r in self.agent.reader.execute("SELECT Employee_ID FROM employees")["rows"]}
        with open_source(DATABASE) as source:
            other = {r[0] for r in source.execute("SELECT Employee_ID FROM HR_employees WHERE Pilot_Manager_ID='M15'")}
        self.assertTrue(ids.isdisjoint(other))

    def test_count_star_over_a_cte_is_allowed(self):
        # Live run 2026-11-28: a valid long-format chart query was rejected as "not authorized".
        rows = self.agent.reader.execute("""WITH people AS (SELECT DISTINCT Employee_ID FROM employees),
            avg AS (SELECT COUNT(*) * 1.0 / (SELECT COUNT(*) FROM people) AS ratio FROM people)
            SELECT 'Team' AS Group_Label, ratio AS Value, (SELECT COUNT(*) FROM people) AS People FROM avg""")["rows"]
        self.assertEqual(rows, [{"Group_Label": "Team", "Value": 1.0, "People": 35}])
        with self.assertRaises(ValueError):
            self.agent.reader.execute("WITH m AS (SELECT * FROM sqlite_master) SELECT COUNT(*) FROM m")

    def test_unauthorized_and_mutating_sql_is_denied(self):
        forbidden = [
            "SELECT * FROM HR_employees", "SELECT * FROM sqlite_master",
            "SELECT * FROM pragma_database_list", "PRAGMA table_info(employees)",
            "ATTACH DATABASE ':memory:' AS extra", "DELETE FROM employees",
            "UPDATE employees SET Employee_Name='changed'", "DROP TABLE employees",
            "CREATE TABLE copy AS SELECT * FROM employees", "BEGIN", "VACUUM",
            "SELECT load_extension('anything')", "SELECT randomblob(10000000)",
            "WITH x AS (SELECT * FROM employees) DELETE FROM employees",
            "SELECT * FROM employees; DELETE FROM employees",
        ]
        for query in forbidden:
            with self.subTest(query=query), self.assertRaises(ValueError):
                self.agent.reader.execute(query)

    def test_ctes_and_legitimate_aggregations_work(self):
        result = self.agent.reader.execute("""WITH c AS (SELECT Employee_ID, COUNT(*) AS n FROM contributions
            WHERE Home_Team <> Beneficiary_Team GROUP BY Employee_ID)
            SELECT SUM(n) AS total FROM c""")
        with open_source(DATABASE) as source:
            expected = source.execute("""SELECT COUNT(*) FROM OP_contributions c JOIN HR_employees e
                ON c.Employee_ID=e.Employee_ID WHERE e.Pilot_Manager_ID='M14'
                AND c.Home_Team<>c.Beneficiary_Team AND c.Contribution_Date BETWEEN '2026-07-01' AND '2026-09-30'""").fetchone()[0]
        self.assertEqual(result["rows"][0]["total"], expected)
        self.assertEqual(expected, 159)

    def test_time_and_result_limits(self):
        result = self.agent.reader.execute("SELECT * FROM work_requests")
        self.assertTrue(result["truncated"])
        self.assertEqual(len(result["rows"]), 100)
        with self.assertRaises(ValueError):
            self.agent.reader.execute("WITH RECURSIVE x(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM x) SELECT SUM(n) FROM x")

    def test_private_fields_and_individual_program_history_are_absent(self):
        schema = self.agent.reader.describe()["tables"]
        self.assertNotIn("Employee_ID", schema["program_summary"])
        for name in ("Anonymous_Response_Token", "Response_Text", "Contact_Email", "Salary", "Message"):
            self.assertFalse(any(name in columns for columns in schema.values()))
        self.assertNotIn("HR_program_participation", schema)

    def test_quarter_scope_applies_to_metrics_and_events(self):
        for table, column in (("contributions", "Contribution_Date"), ("survey_summary", "Survey_Date"),
                              ("capacity", "Week_Start"), ("priority_decisions", "Decision_Date")):
            result = self.agent.reader.execute(f"SELECT MIN({column}) AS first, MAX({column}) AS last FROM {table}")["rows"][0]
            self.assertGreaterEqual(result["first"], self.scope.start_date)
            self.assertLessEqual(result["last"], self.scope.end_date)

    def test_program_counts_match_source_and_small_groups_are_suppressed(self):
        rows = self.agent.reader.execute("SELECT * FROM program_summary LIMIT 1")["rows"]
        self.assertTrue(rows)
        row = rows[0]
        self.assertGreaterEqual(row["Eligible_Employees"], 5)
        with open_source(DATABASE) as source:
            expected = source.execute("""SELECT COUNT(*) FROM HR_program_participation p JOIN HR_employees e
                ON p.Employee_ID=e.Employee_ID WHERE e.Pilot_Manager_ID='M14' AND p.Program_ID=?
                AND p.Reporting_Period=? AND p.Team=?""", (row["Program_ID"], row["Reporting_Period"], row["Team"])).fetchone()[0]
        self.assertEqual(row["Eligible_Records"], expected)

    def test_demo_runs_tools_and_retains_sql_evidence(self):
        result = self.agent.run("Show quarterly recognition survey metrics.")
        self.assertEqual(result.mode, "offline-scripted-demo")
        self.assertEqual([t["tool"] for t in result.tool_trace], ["describe_schema", "execute_sql"])
        self.assertEqual(len(result.evidence[0]["rows"]), 1)
        self.assertIn("[" + result.evidence[0]["citation_id"] + "]", result.answer)


class TextualAgentTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.scope = AccessScope("M14", "2026-07-01", "2026-09-30")
        cls.agent = TextBuilderAgent(DATABASE, cls.scope, ScriptedDemoModel("TextBuilder"), "offline-scripted-demo")

    @classmethod
    def tearDownClass(cls):
        cls.agent.close()

    def test_anonymous_surveys_have_provenance_without_identity_tokens(self):
        result = self.agent.searcher.search("recognition", "HR_survey_comments", "Recognition", 6)
        self.assertTrue(result["passages"])
        for passage in result["passages"]:
            self.assertTrue(passage["anonymous"])
            self.assertEqual(passage["team"], "Data Platforms")
            self.assertEqual(passage["date"], "2026-09-30")
            self.assertNotIn("Employee_ID", passage)
            self.assertNotIn("Anonymous_Response_Token", passage)
            with open_source(DATABASE) as source:
                original = source.execute("SELECT Response_Text FROM HR_survey_comments WHERE Comment_ID=?", (passage["record_id"],)).fetchone()[0]
            self.assertIn(original[:200], passage["text"])

    def test_every_named_document_belongs_to_permitted_employee(self):
        with open_source(DATABASE) as source:
            for doc in self.agent.searcher.documents:
                if doc["anonymous"]:
                    continue
                if doc["source"] == "OP_priority_decisions":
                    query = """SELECT e.Pilot_Manager_ID FROM OP_priority_decisions d JOIN OP_work_requests w
                        ON d.Work_Request_ID=w.Work_Request_ID JOIN HR_employees e ON w.Assigned_Employee_ID=e.Employee_ID WHERE d.Decision_ID=?"""
                else:
                    table, key, employee = {
                        "HR_recognition_feedback": ("HR_recognition_feedback", "Interaction_ID", "Employee_ID"),
                        "OP_contributions": ("OP_contributions", "Contribution_ID", "Employee_ID"),
                        "OP_work_requests": ("OP_work_requests", "Work_Request_ID", "Assigned_Employee_ID"),
                    }[doc["source"]]
                    query = f"SELECT e.Pilot_Manager_ID FROM {table} t JOIN HR_employees e ON t.{employee}=e.Employee_ID WHERE t.{key}=?"
                self.assertEqual(source.execute(query, (doc["record_id"],)).fetchone()[0], "M14")
                self.assertTrue(self.scope.start_date <= doc["date"] <= self.scope.end_date)

    def test_filters_are_applied_before_top_k(self):
        documents = [dict(citation_id=str(i), source="feedback", dimension="", text="recognition recognition", team="A") for i in range(20)]
        documents.append(dict(citation_id="survey:test", source="survey", dimension="Recognition", text="recognition", team="A"))
        search = TextSearch(documents, self.scope)
        try:
            result = search.search("recognition", "survey", "Recognition", 1)
            self.assertEqual(result["passages"][0]["citation_id"], "survey:test")
        finally:
            search.close()

    def test_search_query_cannot_inject_sql_or_fts_operators(self):
        result = self.agent.searcher.search('"; DROP TABLE passages; -- OR NOT *', limit=2)
        self.assertLessEqual(len(result["passages"]), 2)
        self.assertTrue(self.agent.searcher.search("recognition")["passages"])
        self.assertEqual(self.agent.searcher.search("!!!")["passages"], [])

    def test_identical_passages_do_not_fill_the_evidence_sample(self):
        documents = [dict(citation_id=str(i), source="survey", dimension="", text="recognition helps", team="A") for i in range(8)]
        documents.append(dict(citation_id="different", source="survey", dimension="", text="recognition needs work", team="A"))
        search = TextSearch(documents, self.scope)
        try:
            hits = search.search("recognition", limit=4)["passages"]
            self.assertEqual(len(hits), 2)
            self.assertEqual(len({p["text"] for p in hits}), 2)
        finally:
            search.close()

    def test_demo_returns_cited_passages_not_numeric_prevalence(self):
        result = self.agent.run("Find recognition survey examples.")
        self.assertEqual(len(result.evidence), 4)
        self.assertIn("No LLM interpretation", result.answer)
        self.assertTrue(all("[" + p["citation_id"] + "]" in result.answer for p in result.evidence))


class RuntimeTests(unittest.TestCase):
    def test_invalid_scopes_and_injected_manager_strings_are_rejected(self):
        with self.assertRaises(ValueError):
            AccessScope("M14", "2024-01-01", "2026-09-30")
        with self.assertRaises(ValueError):
            AccessScope("M14", "2026-09-30", "2026-07-01")
        with self.assertRaises(ValueError):
            ScopedData(DATABASE, AccessScope("M14' OR 1=1 --"))

    def test_missing_configuration_fails_without_api_import_or_connection(self):
        with patch.dict("os.environ", {}, clear=True), \
             patch("agents.connections.ModelRegistry._local_value", return_value=""), \
             self.assertRaises(ConfigurationError) as raised:
            ResponsesModel.from_environment()
        self.assertIn("No API connection was attempted", str(raised.exception))

    def test_chart_rows_split_and_never_reach_model_history(self):
        def run(count):
            reader = SQLReader({"t": (["n"], [(i,) for i in range(count)])}, AccessScope("M14"))
            try:
                return reader.execute("SELECT * FROM t")
            finally:
                reader.close()
        big = run(150)
        self.assertEqual((len(big["rows"]), big["truncated"], len(big["chart_rows"]), big["truncated_chart"]), (100, True, 150, False))
        huge = run(350)
        self.assertEqual((len(huge["chart_rows"]), huge["truncated_chart"]), (300, True))
        self.assertNotIn("chart_rows", run(50))
        bare = {k: v for k, v in big.items() if k not in {"chart_rows", "truncated_chart"}}
        for strip in (without_chart_rows, without_rows):
            self.assertNotIn("chart_rows", json.dumps(strip([big])))
        self.assertEqual(len(json.dumps(without_chart_rows([big]))), len(json.dumps([{**bare, "truncated_chart": False}])))
        self.assertEqual(len(json.dumps(without_rows([big]))), len(json.dumps(without_rows([{**bare, "truncated_chart": False}]))))

    def test_decline_data_needed_is_optional_and_bounded(self):
        base = {"reason_code": "missing_input", "reason": "No source."}
        self.assertEqual(parse_decline(json.dumps(base)), base)
        for value in ("monthly cells by team", None):
            self.assertEqual(parse_decline(json.dumps({**base, "data_needed": value}))["data_needed"], value)
        with self.assertRaises(Exception):
            parse_decline(json.dumps({**base, "data_needed": "x" * 301}))
        with self.assertRaises(Exception):
            parse_decline(json.dumps({**base, "extra": 1}))

    def test_title_filter_by_team_name_is_rejected(self):
        table = {"contributions": (["Project_Name", "Home_Team", "Beneficiary_Team"],
                                   [("Roadmap", "Sales", "People Ops"), ("Audit", "Legal", "Legal")])}
        reader = SQLReader(table, AccessScope("M14"))
        try:
            with self.assertRaisesRegex(ValueError, "Beneficiary_Team"):
                reader.execute("SELECT * FROM contributions wr WHERE wr.project_name like '%PEOPLE ops%'")
            self.assertEqual(len(reader.execute("SELECT * FROM contributions WHERE Project_Name LIKE '%Roadmap%'")["rows"]), 1)
            self.assertEqual(len(reader.execute("SELECT * FROM contributions WHERE Beneficiary_Team = 'People Ops'")["rows"]), 1)
            # The jonah2_3 shape: keyword guesses that are not team names, used to sort work into teams.
            with self.assertRaisesRegex(ValueError, "3 title keyword filters"):
                reader.execute("SELECT CASE WHEN Project_Name LIKE '%Finance%' THEN 'Finance' WHEN Project_Name LIKE '%HR%' "
                               "THEN 'HR' WHEN Project_Name LIKE '%Design%' THEN 'Design' END AS t FROM contributions")
            title = "SELECT * FROM contributions WHERE Project_Name = 'Roadmap - People Ops - Q3' OR Project_Name LIKE '%Audit%'"
            self.assertEqual(len(reader.execute(title)["rows"]), 1)  # a real title containing a team name still filters
        finally:
            reader.close()

    def test_agent_repairs_failed_query_and_bad_citation(self):
        scope = AccessScope("M14")
        reader = SQLReader({"employees": (["Employee_ID"], [("E01",)])}, scope)
        model = SequenceModel([
            tool_turn("execute_sql", {"sql": "SELECT * FROM secret"}),
            tool_turn("execute_sql", {"sql": "SELECT COUNT(*) AS total FROM employees"}, "fixed"),
            ModelTurn(text="One employee [SQL999]."),
            ModelTurn(text="One employee [SQL1]."),
        ])
        agent = fixture_specialist("DataBuilder", "Use evidence.", model, scope, [], {"execute_sql": reader.execute})
        try:
            result = agent.run("Count employees.")
            self.assertIn("error", result.tool_trace[0]["result"])
            self.assertEqual(result.answer, "One employee [SQL1].")
            self.assertTrue(any("Repair citation" in item.get("content", "") for item in model.histories[-1]))
            json.dumps(asdict(result))
        finally:
            reader.close()

    def test_runaway_loop_stops_without_an_answer(self):
        turns = [tool_turn("noop", {}, str(i)) for i in range(8)]
        agent = Specialist("Test", "", SequenceModel(turns), AccessScope("M14"), [], {"noop": lambda: {}})
        with self.assertRaisesRegex(RuntimeError, "Test agent turn budget exceeded after 3 model turns; last action: calling tools: noop"):
            agent.run("Loop forever.")

    def test_exhausted_citation_repairs_identify_the_agent_and_reason(self):
        turns = [ModelTurn(text="Unsupported source [SQL999].") for _ in range(7)]
        agent = fixture_specialist("DataBuilder", "", SequenceModel(turns), AccessScope("M14"), [], {})
        with self.assertRaisesRegex(RuntimeError, "DataBuilder agent turn budget.*repairing missing or unknown evidence citations"):
            agent.run("Count contributions.")

    def test_responses_adapter_preserves_tool_call_items(self):
        call_item = {"type": "function_call", "call_id": "provider-call", "name": "describe_schema", "arguments": "{}"}
        output = SimpleNamespace(type="function_call", call_id="provider-call", name="describe_schema",
            arguments="{}", model_dump=lambda **kwargs: call_item)
        response = SimpleNamespace(status="completed", output=[output], output_text="")
        captured = {}
        def create(**kwargs):
            captured.update(kwargs)
            return response
        adapter = ResponsesModel(SimpleNamespace(responses=SimpleNamespace(create=create)), "test-deployment")
        turn = adapter.respond("Instructions", [{"role": "user", "content": "Question"}],
            [function_tool("describe_schema", "Schema", {})], True)
        self.assertEqual(turn.calls[0].call_id, "provider-call")
        self.assertEqual(turn.output_items, [call_item])
        self.assertEqual(captured["tool_choice"], "required")
        self.assertFalse(captured["store"])


if __name__ == "__main__":
    unittest.main()

"""Phase 3 offline checks: budget refund and timeout, the Discovery class, code checks, section, profile.

Models are scripted fakes; no provider is contacted.
"""
import copy
import json
from pathlib import Path
import shutil
import tempfile
import time
import unittest
from unittest.mock import patch

from agents.connections import ModelRegistry
from agents.data_access import DiscoveryData, DiscoveryScope
from agents.discovery import DiscoveryAgent, CALL_CAP
from agents.discovery_checks import SchemaFailure, check_selection, check_finding, disputed_rejections, pool_index, action_allowed
from agents.discovery_section import pointer, render, provenance, NOT_RUN
from agents.discovery_tools import resolve_subject, team_summary, prefilter
from agents.model import ModelTurn, ToolCall, send_request
from agents.request_pacing import DiscoveryTimeout, check_request_deadline, request_deadline, call_deadline
from agents.runtime import RunBudget

ROOT = Path(__file__).resolve().parents[1]
DB = ROOT / 'data' / 'echo_discovery_v1.db'


def transient():
    error = RuntimeError('Model request timed out while waiting for the provider.')
    error.transient_transport = True
    return error


class Scripted:
    """Returns one scripted tool call (or raises) per request, in order."""

    def __init__(self, *steps):
        self.steps, self.requests = list(steps), []

    def respond(self, instructions, history, tools, require_tool=False):
        self.requests.append({'instructions': instructions, 'history': copy.deepcopy(history), 'tool': tools[0]['name']})
        step = self.steps.pop(0)
        if isinstance(step, Exception):
            raise step
        if callable(step):
            step = step(history)
        return ModelTurn('', [ToolCall('call', tools[0]['name'], json.dumps(step))])


class BudgetTests(unittest.TestCase):
    def test_refund_restores_remaining_without_changing_raw_counters(self):
        budget = RunBudget(model_limit=4, seconds=100)
        budget.consume('model')
        budget.consume('model')
        budget.refund(2, 30)
        self.assertEqual((budget.models, budget.refunded_models), (2, 2))
        self.assertEqual(budget.remaining()['model_calls'], 4)
        self.assertGreater(budget.remaining()['seconds'], 100)
        snapshot = budget.snapshot()
        self.assertEqual((snapshot['models'], snapshot['refunded_models'], snapshot['paused_seconds']), (2, 2, 30))
        for _ in range(4):  # Orchestrator's closing turn at exhaustion still completes after refunds.
            budget.consume('model')
        with self.assertRaises(RuntimeError):
            budget.consume('model')

    def test_paused_seconds_extend_the_effective_deadline(self):
        budget = RunBudget(seconds=0.01)
        time.sleep(0.02)
        with self.assertRaises(RuntimeError):
            budget.consume('model')
        budget.refund(0, 5)
        budget.consume('model')

    def test_hung_request_ends_at_the_call_deadline_and_is_counted_once(self):
        budget = RunBudget(seconds=300)
        model = Scripted(transient())
        with patch('agents.runtime.record') as events:
            budget.consume('model')
            with self.assertRaises(DiscoveryTimeout):
                budget.respond(model, 'i', [], [{'name': 't'}], True, call_deadline=time.monotonic() + 10)
        self.assertEqual((budget.models, len(budget.request_costs)), (1, 1))
        self.assertNotIn('request_transport_retry', [c.args[0] for c in events.call_args_list])

    def test_retry_inside_discovery_uses_only_the_time_left(self):
        budget = RunBudget(seconds=300)
        model = Scripted(transient(), {'ok': True})
        with patch('agents.runtime.time.sleep'), patch('agents.runtime.record') as events:
            budget.consume('model')
            budget.respond(model, 'i', [], [{'name': 't'}], True, call_deadline=time.monotonic() + 100)
        retries = [c for c in events.call_args_list if c.args[0] == 'request_transport_retry']
        self.assertEqual((budget.models, len(budget.request_costs), len(retries)), (2, 1, 1))
        self.assertEqual(budget.models - len(retries), len(budget.request_costs))

    def test_run_level_timeout_outside_discovery_is_still_runtime_error(self):
        token = request_deadline.set(time.monotonic() - 1)
        try:
            with self.assertRaises(RuntimeError) as caught:
                check_request_deadline()
            self.assertNotIsInstance(caught.exception, DiscoveryTimeout)
            inner = call_deadline.set(time.monotonic() - 1)
            with self.assertRaises(DiscoveryTimeout):
                check_request_deadline()
            call_deadline.reset(inner)
        finally:
            request_deadline.reset(token)

    def test_per_request_timeout_only_for_a_call_deadline(self):
        seen = []

        class Model:
            request_pacer, rate_limit_retries, request_count, request_timeout = None, 0, 0, 135

        def create(**options):
            seen.append(options.get('timeout'))
            return 'ok'
        send_request(Model(), 'responses', create, {})
        token, inner = request_deadline.set(time.monotonic() + 120), call_deadline.set(time.monotonic() + 120)
        try:
            send_request(Model(), 'responses', create, {})
        finally:
            call_deadline.reset(inner)
            request_deadline.reset(token)
        self.assertIsNone(seen[0])
        self.assertTrue(115 < seen[1] <= 120)


class ProfileTests(unittest.TestCase):
    def test_discovery_profile_is_derived_without_retries_or_pacing(self):
        folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, folder)
        config = folder / 'connections.json'  # A copy, so no private configuration is consulted.
        shutil.copyfile(ROOT / 'connections.json', config)
        registry = ModelRegistry(config, env_file=None)
        base = registry.config['profiles'][registry.profile_for('Orchestrator')]
        base.update(request_interval_seconds=1, rate_limit_retries=3)  # a paced base, like the private GW profile
        name = registry.profile_for('Discovery')
        profile = registry.config['profiles'][name]
        self.assertEqual((profile['timeout_seconds'], profile['max_retries']), (135, 0))
        self.assertEqual((profile['request_interval_seconds'], profile['rate_limit_retries']), (0, 1))
        self.assertEqual((profile['model'], profile['endpoint'], profile['provider']), (base['model'], base['endpoint'], base['provider']))
        self.assertIn('Discovery', registry.describe())


def pool_item(record, employee, source='OP_collab_threads', beneficiary='M2', text='Helped the partner team close the export issue quickly.', **details):
    return {'source': source, 'record_id': record, 'event_date': '2026-05-01', 'recorded_date': '2026-05-01',
            'beneficiary_manager_id': beneficiary, 'work_refs': [{'type': 'thread', 'id': record}], 'text': text,
            'closing_context': {'recognition_state': details.pop('recognition', 'no_recognition_event_recorded'),
                                'absence_coverage': details.pop('coverage', 'complete')},
            'details': details}


def finding(**overrides):
    base = {'kind': 'person', 'employee_ids': ['E1'], 'beneficiary_manager_id': 'M2',
            'work_summary': 'Closed the export issue.', 'why_it_matters': 'The partner goal was met.',
            'visibility_state': 'no_feedback', 'recognition_state': 'not_recognized', 'evidence_ids': ['T1'],
            'quotes': [{'source_id': 'T1', 'text': 'close the export issue'}], 'action_types': ['A1']}
    base.update(overrides)
    return base


class CheckTests(unittest.TestCase):
    def setUp(self):
        self.pool = {'people': [
            {'employee_id': 'E1', 'items': [pool_item('T1', 'E1'), pool_item('F1', 'E1', 'HR_recognition_feedback', shared_as_of=False),
                                            pool_item('U1', 'E1', coverage='unknown')], 'context': {}},
            {'employee_id': 'E2', 'items': [pool_item('T2', 'E2', beneficiary='M1')], 'context': {}}],
            'team_pattern_leads': []}
        self.index = pool_index(self.pool)

    def check(self, **overrides):
        return check_finding(finding(**overrides), self.pool, self.index, 'M1')

    def test_valid_finding_passes(self):
        self.assertIsNone(self.check())

    def test_synthetic_bad_outputs_are_withheld(self):
        cases = {'unknown_evidence_id': dict(evidence_ids=['FAKE'], quotes=[]),
                 'quote_not_in_source': dict(quotes=[{'source_id': 'T1', 'text': 'an invented quotation here'}]),
                 'person_not_in_pool': dict(employee_ids=['E9']),
                 'evidence_not_for_subject': dict(evidence_ids=['T2'], quotes=[]),
                 'own_team_help': dict(beneficiary_manager_id='M1'),
                 'not_recognized_under_unknown_coverage': dict(evidence_ids=['U1'], quotes=[]),
                 'visibility_not_supported': dict(visibility_state='praise_not_shared'),
                 'kind_mismatch': dict(kind='team_pattern')}
        for expected, overrides in cases.items():
            with self.subTest(check=expected):
                self.assertEqual(self.check(**overrides), expected)

    def test_action_triggers(self):
        good = finding()
        self.assertTrue(action_allowed('A1', good, self.pool, self.index))
        self.assertTrue(action_allowed('A2', good, self.pool, self.index))
        self.assertFalse(action_allowed('A4', good, self.pool, self.index))
        self.assertFalse(action_allowed('A6', good, self.pool, self.index))
        self.assertFalse(action_allowed('A3', good, self.pool, self.index))
        self.assertFalse(action_allowed('A1', finding(recognition_state='recognized'), self.pool, self.index))

    def test_a3_needs_load_above_range_not_just_a_weekly_row(self):
        self.pool['people'][0]['items'].append(pool_item('W1', 'E1', 'OP_activity_weekly'))
        self.index = pool_index(self.pool)
        cited = finding(evidence_ids=['T1', 'W1'])
        self.assertFalse(action_allowed('A3', cited, self.pool, self.index))
        self.pool['people'][0]['context'] = {'workload': {'after_hours': {'quarters': [{'weeks_above_team_range': 2}]}}}
        self.assertTrue(action_allowed('A3', cited, self.pool, self.index))

    def test_no_feedback_is_withheld_when_uncited_partner_feedback_exists_on_the_work(self):
        other_work = pool_item('F2', 'E1', 'HR_recognition_feedback', shared_as_of=False)
        same_work = dict(pool_item('F3', 'E1', 'HR_recognition_feedback', shared_as_of=False),
                         work_refs=[{'type': 'thread', 'id': 'T1'}])
        self.pool['people'][0]['items'].append(other_work)
        self.index = pool_index(self.pool)
        self.assertIsNone(self.check())  # partner feedback on other work does not count
        self.pool['people'][0]['items'].append(same_work)
        self.index = pool_index(self.pool)
        self.assertEqual(self.check(), 'visibility_not_supported')

    def test_bad_selections_are_refused(self):
        summary = {'lowest': ['E0'], 'lines': [{'employee_id': e} for e in ('E1', 'E2', 'E3')], 'selection_count': 2}
        self.assertEqual(check_selection(summary, ['E1', 'E2']), ['E1', 'E2'])
        for ids in (['E1', 'E9'], ['E1', 'E1'], ['E0', 'E1'], ['E1'], ['E1', 'E2', 'E3'], 'E1', [1, 2]):
            with self.subTest(ids=ids), self.assertRaises(SchemaFailure):
                check_selection(summary, ids)


class SectionTests(unittest.TestCase):
    def result(self, status, findings=(), listed=()):
        return {'status': status, 'findings': list(findings), 'more_findings': {'listed': list(listed), 'not_listed': 0},
                'period': {'start': '2025-10-01', 'end': '2026-06-30', 'as_of': '2026-06-30', 'narrowed_from_hint': False},
                'coverage': {'team_size': 20, 'people_reviewed': 10, 'selection': 'done', 'caps_hit': []},
                'internal': {'withheld': []}}

    def test_pointer_counts_shown_findings_and_none_without_findings(self):
        one = {'finding_id': 'DISC-1', 'kind': 'person', 'employee_ids': ['E1'], 'beneficiary_team': 'Partner',
               'work_summary': 'w', 'why_it_matters': 'y', 'recognition_state': 'unknown', 'visibility_state': 'no_feedback',
               'evidence_ids': ['T1'], 'quotes': [], 'actions': []}
        result = self.result('findings', [one], [{'finding_id': 'DISC-2', 'employee_id': 'E2', 'beneficiary_team': 'Partner'}])
        text = render(result, {'E1': 'Ana', 'E2': 'Bo'})
        self.assertIn('Discovery found 2 findings about contributions to other teams.', text)
        self.assertEqual(text, render(result, {'E1': 'Ana', 'E2': 'Bo'}))
        self.assertEqual(provenance(result, text)['finding_ids'], ['DISC-1', 'DISC-2'])
        for status in ('no_candidates', 'no_findings'):
            self.assertNotRegex(pointer(status, 0), r'\d')
        self.assertEqual(NOT_RUN['status'], 'not_run')
        self.assertFalse(provenance(result, text)['reviewed_by_verifier'])


class FakeData:
    """A 12-person team; E00-E04 are the least satisfied. Each person helped M2 once."""

    def __init__(self):
        self.scope = DiscoveryScope('M1', '2025-10-01', '2026-06-30')
        self.manager = {'Manager_ID': 'M1', 'Primary_Team': 'Home'}
        self.people = [{'Employee_ID': f'E{i:02}', 'Employee_Name': f'Person {i}'} for i in range(12)]

    def roster(self):
        return [dict(p) for p in self.people]

    def evidence(self):
        rows = {'HR_employee_performance': [
            {'source': 'HR_employee_performance', 'record_id': f'P{i}', 'Employee_ID': f'E{i:02}', 'Quarter': '2026-Q2',
             'Pulse_Score': 1 if i < 5 else 4, 'event_date': '2026-06-01', 'recorded_date': '2026-06-01'} for i in range(12)]}
        rows['OP_collab_threads'] = [
            {'source': 'OP_collab_threads', 'record_id': f'T{i:02}', 'Employee_ID': f'E{i:02}', 'employee_ids': [f'E{i:02}'],
             'event_date': '2026-05-01', 'recorded_date': '2026-05-01', 'quarter': '2026-Q2', 'beneficiary_manager_id': 'M2',
             'work_refs': [{'type': 'thread', 'id': f'T{i:02}'}], 'Topic': f'Helped the partner team close the export issue {i}.'}
            for i in range(12)]
        # E07's informal contribution (no Work_Request_ID, no recognition event): hidden work, so a rejection of E07 is disputed.
        rows['OP_contributions'] = [
            {'source': 'OP_contributions', 'record_id': 'C07', 'Employee_ID': 'E07', 'employee_ids': ['E07'],
             'event_date': '2026-05-02', 'recorded_date': '2026-05-02', 'quarter': '2026-Q2', 'beneficiary_manager_id': 'M2',
             'work_refs': [{'type': 'contribution', 'id': 'C07'}], 'Contribution_Summary': 'Closed the export issue for the partner team.'}]
        return rows

    def resolve_team(self, value):
        return [{'manager_id': m, 'team': t, 'own_team': m == 'M1'} for m, t in (('M1', 'Home'), ('M2', 'Partner')) if value in (m, t)]

    def team_manager(self, manager_id):
        return {'manager_id': 'M2', 'manager_name': 'Pat Partner', 'team': 'Partner'} if manager_id == 'M2' else None

    def sanitize(self, value):
        return value.replace('Pat Partner', '[Partner manager]') if isinstance(value, str) else value


def team_resolution(data):
    return resolve_subject_like(data, 'team', [p['Employee_ID'] for p in data.roster()])


def resolve_subject_like(data, kind, ids):
    return {'status': 'process', 'subject': {'kind': kind, 'employee_ids': ids, 'manager_id': 'M1', 'team': 'Home'},
            'period': {'start': '2025-10-01', 'end': '2026-06-30', 'as_of': '2026-06-30', 'narrowed_from_hint': False}}


def judgment_for(employee):
    record = 'T' + employee[1:]
    return lambda history: {'findings': [{
        'kind': 'person', 'employee_ids': [employee], 'beneficiary_manager_id': 'M2',
        'work_summary': 'Closed the export issue for Pat Partner.', 'why_it_matters': 'The partner team could continue.',
        'visibility_state': 'no_feedback', 'recognition_state': 'unknown', 'evidence_ids': [record],
        'quotes': [{'source_id': record, 'text': 'close the export issue'}], 'action_types': ['A1', 'A2', 'A6']}],
        'rejected': [{'employee_id': 'E00', 'reason': 'workload_only'}]}


class DiscoveryAgentTests(unittest.TestCase):
    def run_agent(self, *steps, budget=None, resolution=None):
        data = FakeData()
        budget = budget or RunBudget(model_limit=10, seconds=300)
        model = Scripted(*steps)
        result = DiscoveryAgent(data, model, budget).run('Who helped other teams?', resolution or team_resolution(data))
        return result, model, budget

    def test_team_question_selection_then_judgment(self):
        result, model, budget = self.run_agent({'selected_employee_ids': ['E05', 'E06', 'E07', 'E08', 'E09']}, judgment_for('E07'))
        self.assertEqual([r['tool'] for r in model.requests], ['submit_selection', 'submit_findings'])
        selection_prompt = model.requests[0]['history'][0]['content']
        self.assertNotIn('Pulse', selection_prompt)
        self.assertNotIn('E00', selection_prompt)  # The satisfaction slot is not offered for selection.
        self.assertEqual(result['status'], 'findings')
        self.assertEqual((result['coverage']['people_reviewed'], result['coverage']['selection']), (10, 'done'))
        self.assertEqual(result['internal']['pool']['entered_by'], {'low_satisfaction': 5, 'selection': 5, 'whole_team': 0})
        found = result['findings'][0]
        self.assertEqual([a['action_type'] for a in found['actions']], ['A1', 'A2'])
        self.assertEqual(result['internal']['withheld'], [{'finding_id': 'DISC-1', 'check': 'action_trigger_mismatch', 'action_type': 'A6'}])
        self.assertEqual(found['work_refs'], [{'type': 'thread', 'id': 'T07'}])
        self.assertNotIn('Pat Partner', found['work_summary'])  # Redacted outside the recipient field.
        self.assertEqual(result['internal']['redactions'], 1)
        section = result['section']
        self.assertIn('Discovery found 1 finding about contributions to other teams.', section['rendered'])
        recipient_lines = [l for l in section['rendered'].splitlines() if 'Pat Partner' in l]
        self.assertTrue(recipient_lines and all('Pat Partner' in l and ('To:' in l or l.strip().startswith('Hi Pat Partner')) for l in recipient_lines))
        self.assertEqual((result['usage']['calls'], result['usage']['selection_calls']), (2, 1))
        self.assertEqual((budget.models, budget.refunded_models), (2, 2))
        self.assertEqual(budget.remaining()['model_calls'], 10)

    def test_shared_schema_retry_and_three_call_cap(self):
        result, model, budget = self.run_agent({'selected_employee_ids': ['E00']}, {'selected_employee_ids': ['E05', 'E06', 'E07', 'E08', 'E09']},
                                               {'findings': 'bad'})
        self.assertEqual(result['status'], 'failed_provider')
        self.assertEqual((result['usage']['calls'], result['usage']['schema_retries']), (CALL_CAP, 1))
        self.assertEqual(budget.remaining()['model_calls'], 10)

    def test_failed_selection_reviews_the_satisfaction_slot_only(self):
        result, model, _ = self.run_agent(RuntimeError('provider down'), judgment_for('E01'))
        self.assertEqual(result['coverage'], {'team_size': 12, 'people_reviewed': 5, 'selection': 'failed', 'caps_hit': []})
        self.assertEqual(result['status'], 'partial')

    def test_selection_timeout_still_judges_and_refunds(self):
        result, _, budget = self.run_agent(DiscoveryTimeout('deadline'), DiscoveryTimeout('deadline'), judgment_for('E01'))
        self.assertEqual(result['status'], 'partial')
        self.assertEqual(budget.remaining()['model_calls'], 10)

    def test_named_people_make_no_selection_call(self):
        data = FakeData()
        result, model, _ = self.run_agent(judgment_for('E07'), resolution=resolve_subject_like(data, 'person', ['E07']))
        self.assertEqual([r['tool'] for r in model.requests], ['submit_findings'])
        self.assertEqual(result['coverage']['selection'], 'not_needed')

    def test_hidden_units_reach_the_judgment_payload(self):
        data = FakeData()
        _, model, _ = self.run_agent(judgment_for('E07'), resolution=resolve_subject_like(data, 'person', ['E07']))
        payload = json.loads(model.requests[0]['history'][0]['content'])
        self.assertEqual(payload['hidden_units']['E07'], [
            {'unit_id': 'C07', 'partner': 'M2', 'record_ids': ['C07'], 'why': 'no recognition event', 'formal': False,
             'praise': 'none', 'record_count': 1, 'first_date': '2026-05-02', 'last_date': '2026-05-02'},
            {'unit_id': 'T07', 'partner': 'M2', 'record_ids': ['T07'], 'why': 'no recognition event', 'formal': False,
             'praise': 'none', 'record_count': 1, 'first_date': '2026-05-01', 'last_date': '2026-05-01'}])
        self.assertIn('not a verdict', payload['record_facts_note'])
        self.assertIn('hidden_items', payload['record_facts'][0])  # the UI counts are unchanged

    def test_contradicted_rejection_is_recorded_without_a_retry(self):
        # Live run 2026-11-18: already_recognized for a person with hidden work. The model's call stands now; code only records it.
        for reason in ('already_recognized', 'no_hidden_work'):
            rejected = {'findings': [], 'rejected': [{'employee_id': 'E07', 'reason': reason}]}
            data = FakeData()
            result, model, _ = self.run_agent(rejected, resolution=resolve_subject_like(data, 'person', ['E07']))
            self.assertEqual(len(model.requests), 1)
            self.assertEqual((result['status'], result['usage']['schema_retries']), ('no_findings', 0))
            self.assertEqual(result['internal']['disputed_rejections'], ['E07'])

    def run_repair(self, first_bad, repair):
        good = judgment_for('E07')(None)['findings'][0]
        bad = dict(judgment_for('E08')(None)['findings'][0], **first_bad)
        first = {'findings': [good, bad], 'rejected': [{'employee_id': 'E00', 'reason': 'workload_only'}]}
        return good, bad, first, self.run_agent({'selected_employee_ids': ['E05', 'E06', 'E07', 'E08', 'E09']}, first, repair)

    def test_failed_finding_is_repaired_alone_and_others_are_kept(self):
        fixed = dict(judgment_for('E08')(None)['findings'][0], work_summary='Closed the export issue, revised.')
        good, bad, first, (result, model, budget) = self.run_repair(
            {'quotes': [{'source_id': 'T08', 'text': 'text that is not in the record'}]}, {'revised': [{'index': 1, 'finding': fixed}], 'withdrawn': []})
        self.assertEqual([r['tool'] for r in model.requests], ['submit_selection', 'submit_findings', 'submit_repairs'])
        sent = json.loads(model.requests[2]['history'][0]['content'])
        self.assertEqual([f['index'] for f in sent['failed_findings']], [1])
        failed = sent['failed_findings'][0]
        self.assertEqual((failed['failed_check'], failed['finding']), ('quote_not_in_source', bad))
        self.assertEqual(failed['cited_records'][0]['record_id'], 'T08')
        self.assertNotIn('E07', model.requests[2]['history'][0]['content'])
        self.assertEqual((result['status'], result['usage']['calls'], result['usage']['schema_retries'], result['usage']['repair_calls']),
                         ('findings', 3, 0, 1))
        summaries = {f['employee_ids'][0]: f['work_summary'] for f in result['findings']}
        self.assertEqual(summaries, {'E07': 'Closed the export issue for [Partner manager].', 'E08': 'Closed the export issue, revised.'})
        self.assertEqual(result['internal']['rejected'], [{'employee_id': 'E00', 'reason': 'workload_only'}])
        self.assertEqual(budget.remaining()['model_calls'], 10)

    def test_repaired_finding_that_still_fails_is_withheld(self):
        still = dict(judgment_for('E08')(None)['findings'][0], quotes=[{'source_id': 'T08', 'text': 'still not in the record'}])
        _, _, _, (result, model, _) = self.run_repair(
            {'quotes': [{'source_id': 'T08', 'text': 'text that is not in the record'}]}, {'revised': [{'index': 1, 'finding': still}], 'withdrawn': []})
        self.assertEqual(len(model.requests), 3)
        self.assertEqual(result['internal']['withheld'], [{'finding_id': 'DISC-W2', 'check': 'quote_not_in_source'},
                                                           {'finding_id': 'DISC-1', 'check': 'action_trigger_mismatch', 'action_type': 'A6'}])
        self.assertEqual((result['status'], [f['employee_ids'] for f in result['findings']]), ('partial', [['E07']]))

    def test_withdrawn_finding_is_dropped_and_logged(self):
        _, _, _, (result, _, _) = self.run_repair(
            {'quotes': [{'source_id': 'T08', 'text': 'text that is not in the record'}]}, {'revised': [], 'withdrawn': [1]})
        self.assertEqual(result['internal']['withdrawn'], [{'finding_id': 'DISC-W2', 'check': 'quote_not_in_source'}])
        self.assertEqual([f['employee_ids'] for f in result['findings']], [['E07']])
        self.assertNotIn('DISC-W2', [w['finding_id'] for w in result['internal']['withheld']])

    def test_repair_uses_the_shared_retry_slot_once(self):
        # A schema retry already spent: the failing finding is withheld and no repair call is made.
        bad = dict(judgment_for('E08')(None)['findings'][0], quotes=[{'source_id': 'T08', 'text': 'text that is not in the record'}])
        first = {'findings': [judgment_for('E07')(None)['findings'][0], bad], 'rejected': []}
        result, model, _ = self.run_agent({'selected_employee_ids': ['E05', 'E06', 'E07', 'E08', 'E09']}, {'findings': 'bad'}, first)
        self.assertEqual(len(model.requests), 3)
        self.assertEqual(result['usage']['schema_retries'], 1)
        self.assertEqual([w['check'] for w in result['internal']['withheld'] if w['finding_id'] == 'DISC-W2'], ['quote_not_in_source'])

    def test_rejection_check_accepts_recorded_recognition_and_own_team_items(self):
        def pool(*states):
            return {'people': [{'employee_id': 'E1', 'items': [
                {'work_refs': [{'type': 'contribution', 'id': f'C{n}'}], 'beneficiary_manager_id': manager,
                 'closing_context': {'recognition_state': state}} for n, (manager, state) in enumerate(states)]}]}
        output = {'findings': [], 'rejected': [{'employee_id': 'E1', 'reason': 'already_recognized'}]}
        self.assertEqual(disputed_rejections(output, pool(('M9', 'recorded')), 'M1'), [])
        self.assertEqual(disputed_rejections(output, pool(('M1', 'no_recognition_event_recorded')), 'M1'), [])
        self.assertEqual(disputed_rejections(output, pool(('M9', 'recorded'), ('M9', 'no_recognition_event_recorded')), 'M1'), ['E1'])
        other = {'findings': [], 'rejected': [{'employee_id': 'E1', 'reason': 'no_hidden_work'}]}
        self.assertEqual(disputed_rejections(other, pool(('M9', 'no_recognition_event_recorded')), 'M1'), ['E1'])
        self.assertEqual(disputed_rejections(other, pool(('M9', 'recorded')), 'M1'), [])
        # Formal work request: assigned work the manager sees, unless its partner praise was not shared (judgment rules).
        def formal(shared):
            none = {'recognition_state': 'no_recognition_event_recorded'}
            return {'people': [{'employee_id': 'E1', 'items': [
                {'source': 'OP_contributions', 'work_refs': [{'type': 'contribution', 'id': 'C1'}], 'beneficiary_manager_id': 'M9',
                 'closing_context': none, 'details': {'Work_Request_ID': 'WR1'}},
                {'source': 'HR_recognition_feedback', 'work_refs': [{'type': 'contribution', 'id': 'C1'}], 'beneficiary_manager_id': 'M9',
                 'closing_context': none, 'details': {'Work_Request_ID': 'WR1', 'shared_as_of': shared}}]}]}
        self.assertEqual(disputed_rejections(other, formal(True), 'M1'), [])
        self.assertEqual(disputed_rejections(other, formal(False), 'M1'), ['E1'])
        unrelated = {'findings': [], 'rejected': [{'employee_id': 'E1', 'reason': 'workload_only'}]}
        self.assertEqual(disputed_rejections(unrelated, pool(('M9', 'no_recognition_event_recorded')), 'M1'), [])

    def test_record_facts_count_distinct_contributions(self):
        from agents.discovery_checks import record_facts
        none, done = ({'recognition_state': s} for s in ('no_recognition_event_recorded', 'recorded'))
        ref = lambda kind, key: [{'type': kind, 'id': key}]
        items = [{'beneficiary_manager_id': 'M21', 'work_refs': ref('contribution', 'C1'), 'closing_context': none},  # record
                 {'beneficiary_manager_id': 'M21', 'work_refs': ref('contribution', 'C1'), 'closing_context': none},  # its feedback
                 {'beneficiary_manager_id': 'M06', 'work_refs': ref('contribution', 'C2'), 'closing_context': done},
                 {'beneficiary_manager_id': 'M31', 'work_refs': ref('thread', 'T1'), 'closing_context': none},
                 {'beneficiary_manager_id': 'M14', 'work_refs': ref('contribution', 'C3'), 'closing_context': none}]
        facts = record_facts({'people': [{'employee_id': 'E1', 'name': 'A', 'items': items}]}, 'M14')
        self.assertEqual((facts[0]['cross_team_items'], facts[0]['hidden_items'], facts[0]['help_threads'], facts[0]['partner_teams']), (2, 2, 1, 3))  # C1 and the informal thread T1 are hidden

    def test_informal_thread_is_a_judged_unit(self):
        from agents.discovery_checks import record_facts
        none, done = ({'recognition_state': s} for s in ('no_recognition_event_recorded', 'recorded'))
        def pool(manager, state, kind='thread'):
            item = {'work_refs': [{'type': kind, 'id': 'T1'}], 'beneficiary_manager_id': manager, 'closing_context': state}
            return {'people': [{'employee_id': 'E1', 'name': 'A', 'items': [item, dict(item, source='OP_collab_messages')]}]}
        rejected = {'findings': [], 'rejected': [{'employee_id': 'E1', 'reason': 'already_recognized'}]}
        facts = record_facts(pool('M9', none), 'M1')[0]
        self.assertEqual((facts['cross_team_items'], facts['hidden_items'], facts['help_threads']), (0, 1, 1))
        self.assertEqual(disputed_rejections(rejected, pool('M9', none), 'M1'), ['E1'])
        self.assertEqual(disputed_rejections(rejected, pool('M9', none, 'blocker'), 'M1'), ['E1'])
        self.assertEqual(record_facts(pool('M9', done), 'M1')[0]['hidden_items'], 0)  # recognized
        self.assertEqual(disputed_rejections(rejected, pool('M9', done), 'M1'), [])
        self.assertEqual(record_facts(pool('M1', none), 'M1')[0]['help_threads'], 0)  # own team
        self.assertEqual(disputed_rejections(rejected, pool('M1', none), 'M1'), [])

    def test_record_facts_on_no_findings_and_failed_provider(self):
        data = FakeData()
        empty = {'findings': [], 'rejected': []}
        result, _, _ = self.run_agent(empty, resolution=resolve_subject_like(data, 'person', ['E07']))
        self.assertEqual(result['status'], 'no_findings')
        facts = result['record_facts']
        self.assertEqual([f['employee_id'] for f in facts], ['E07'])
        self.assertTrue(facts[0]['help_threads'] > 0 and facts[0]['partner_teams'] > 0)  # E07's help is in threads
        failed, _, _ = self.run_agent({'findings': 'bad'}, {'findings': 'bad'}, resolution=resolve_subject_like(data, 'person', ['E07']))
        self.assertEqual(failed['status'], 'failed_provider')
        self.assertEqual(failed['record_facts'], facts)

    def test_no_budget_left_spends_no_call(self):
        budget = RunBudget(model_limit=1, seconds=300)
        budget.consume('model')
        result, model, _ = self.run_agent(budget=budget)
        self.assertEqual(result['status'], 'failed_budget')
        self.assertEqual((model.requests, budget.models), ([], 1))

    def test_judgment_timeout_retries_once(self):
        result, model, _ = self.run_agent({'selected_employee_ids': ['E05', 'E06', 'E07', 'E08', 'E09']}, DiscoveryTimeout('deadline'), judgment_for('E07'))
        self.assertEqual(result['status'], 'findings')
        self.assertEqual([r['tool'] for r in model.requests], ['submit_selection', 'submit_findings', 'submit_findings'])

    def test_judgment_timeout_twice_gives_failed_provider_and_full_refund(self):
        result, _, budget = self.run_agent({'selected_employee_ids': ['E05', 'E06', 'E07', 'E08', 'E09']}, DiscoveryTimeout('deadline'), DiscoveryTimeout('deadline'))
        self.assertEqual(result['status'], 'failed_provider')
        self.assertEqual(budget.remaining()['model_calls'], 10)
        self.assertIn('Discovery could not complete the analysis.', result['section']['rendered'])

    def test_all_withheld_and_no_findings(self):
        bad = lambda h: {'findings': [dict(judgment_for('E07')(h)['findings'][0], evidence_ids=['FAKE'], quotes=[])], 'rejected': []}
        result, _, _ = self.run_agent({'selected_employee_ids': ['E05', 'E06', 'E07', 'E08', 'E09']}, bad, {'revised': [], 'withdrawn': []})
        self.assertEqual((result['status'], result['section']['finding_ids']), ('all_withheld', []))
        result, _, _ = self.run_agent({'selected_employee_ids': ['E05', 'E06', 'E07', 'E08', 'E09']}, {'findings': [], 'rejected': []})
        self.assertEqual(result['status'], 'no_findings')
        self.assertIn('No hidden-contribution findings in the selected evidence.', result['section']['rendered'])


@unittest.skipUnless(DB.exists(), 'discovery_v1 database has not been imported')
class RealDataTests(unittest.TestCase):
    def test_m32_team_question_runs_end_to_end_with_recorded_outputs(self):
        data = DiscoveryData(DB, DiscoveryScope('M32', '2025-10-01', '2026-06-30'))
        try:
            resolution = resolve_subject(data, {'subject_kind': 'team'})
            summary = team_summary(data)
            chosen = [line['employee_id'] for line in summary['lines']][:5]
            pool = prefilter(data, resolution, chosen)
            person = next(p for p in pool['people'] if any(i['source'] != 'HR_recognition_feedback' and i.get('text')
                                                           and i.get('beneficiary_manager_id') not in (None, 'M32') for i in p['items']))
            item = next(i for i in person['items'] if i['source'] != 'HR_recognition_feedback' and i.get('text')
                        and i.get('beneficiary_manager_id') not in (None, 'M32'))
            output = {'findings': [{'kind': 'person', 'employee_ids': [person['employee_id']],
                'beneficiary_manager_id': item['beneficiary_manager_id'], 'work_summary': 'Helped another team.',
                'why_it_matters': 'Recorded cross-team work.', 'visibility_state': 'no_feedback', 'recognition_state': 'unknown',
                'evidence_ids': [item['record_id']], 'quotes': [{'source_id': item['record_id'], 'text': item['text'][:40]}],
                'action_types': ['A5']}], 'rejected': []}
            budget = RunBudget(model_limit=32, seconds=300)
            model = Scripted({'selected_employee_ids': chosen}, output)
            result = DiscoveryAgent(data, model, budget).run('Who on my team helped other teams?', resolution)
            self.assertEqual(result['status'], 'findings')
            self.assertEqual(result['coverage']['people_reviewed'], 10)
            self.assertEqual(result['findings'][0]['actions'][0]['action_type'], 'A5')
            self.assertEqual(budget.remaining()['model_calls'], 32)
            selection, payload = (r['history'][0]['content'] for r in model.requests)
            self.assertNotIn('pulse', (selection + payload).casefold())
            facts = json.loads(payload)['record_facts']  # code facts reach the first judgment, one per person
            self.assertEqual({f['employee_id'] for f in facts}, {p['employee_id'] for p in pool['people']})
            self.assertIn('hidden_items', facts[0])
            # Characters/4 estimate against plan section 4: selection about 3-4k, judgment about 12-13k tokens.
            self.assertLess(len(selection), 4 * 5000)
            self.assertLess(len(payload), 4 * 17000)  # +15%: whole units, unit facts and the units_not_shown count
        finally:
            data.close()


if __name__ == '__main__':
    unittest.main()

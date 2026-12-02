"""Mechanical draft edits and release boundaries; no model-quality assertions."""

from copy import deepcopy
import json
import unittest

from agents import OrchestratorAgent
from agents.content import block_catalog, draft_capacity, resolve_answer
from agents.grounding import FactCatalog, render_answer
from agents.model import ModelTurn
from agents.runtime import AgentRunError, RunBudget, Specialist
from agents.validation import OutputTokenLimit, ValidationError, repair_feedback, rejection_diagnostic
from test_agents import SequenceModel, tool_turn
from test_flow_improvements import plan
from fixtures import visible
from fixtures import support
from fixtures import PhaseModel, SCOPE, SOURCE


def item(text):
    return {'text': text, 'citation_ids': [SOURCE['citation_id']], 'quote': None}


def additions(texts, remove=(), reuse=()):
    return {'fact_ids': [], 'interpretations': [{**item(text), 'quote_ref': None} for text in texts],
            'proposals': [], 'remove_ids': list(remove), 'reuse_ids': list(reuse),
            'removal_reasons': [{'block_id': key, 'reason': 'Controlled replacement of the saved fixture block.'} for key in remove]}


def wire(texts, remove=(), reuse=()):
    value = additions(texts, remove, reuse)
    for i in value['interpretations']:
        i.pop('quote')
    return value


class ContentDeliveryTests(unittest.TestCase):
    def setUp(self):
        self.evidence = [deepcopy(SOURCE)]
        self.previous = block_catalog({'fact_ids': [], 'interpretations': [item(f'Saved view {n}.') for n in range(12)],
                                       'proposals': []}, self.evidence, SCOPE.__dict__)

    def resolve(self, payload, previous=None, available=None):
        return resolve_answer(payload, self.evidence, SCOPE.__dict__,
                              self.previous if available is None else available,
                              self.previous if previous is None else previous)

    def test_remove_one_add_one_is_valid_even_when_the_draft_is_full(self):
        result = self.resolve(wire(['A revised view.'], remove=[next(iter(self.previous))]))
        self.assertEqual(len(result['interpretations']), 12)
        self.assertNotIn(item('Saved view 0.'), result['interpretations'])
        render_answer(result, FactCatalog(self.evidence, SCOPE.__dict__), 'Orchestrator')

    def test_duplicate_additions_do_not_consume_another_slot(self):
        result = self.resolve(wire(['Saved view 0.']))
        self.assertEqual(len(result['interpretations']), 12)

    def test_overflow_reports_the_resolved_count_and_editable_ids_without_source_text(self):
        previous = dict(list(self.previous.items())[:11])
        with self.assertRaises(ValidationError) as caught:
            self.resolve(wire([f'New view {n}.' for n in range(12)]), previous=previous)
        error = caught.exception
        self.assertEqual(error.details['retained_count'], 11)
        self.assertEqual(error.details['new_count'], 12)
        self.assertEqual(error.details['merged_count'], 23)
        self.assertEqual(error.details['excess'], 11)
        self.assertEqual(error.details['removable_block_ids'], list(previous))
        feedback = repair_feedback(error)
        self.assertIn('remove_ids', feedback['correction'])
        self.assertEqual(feedback['remaining_slots'], 1)
        saved = rejection_diagnostic(error, 'Orchestrator', 'submit_grounded_answer', 1, 1)
        self.assertEqual(saved['merged_count'], 23)
        self.assertNotIn('Saved view', json.dumps(saved))
        self.assertNotIn(SOURCE['text'], json.dumps(saved))

    def test_truncation_keeps_new_items_then_reused_then_retained_in_their_order(self):
        extra = block_catalog({'interpretations': [item('Specialist view.')], 'proposals': [], 'fact_ids': []},
                              self.evidence, SCOPE.__dict__)
        truncations = []
        result = resolve_answer(wire(['New view 0.', 'New view 1.'], reuse=extra), self.evidence, SCOPE.__dict__,
                                {**self.previous, **extra}, self.previous, truncate=True, truncations=truncations)
        texts = [i['text'] for i in result['interpretations']]
        self.assertEqual(texts, [f'Saved view {n}.' for n in range(9)] + ['Specialist view.', 'New view 0.', 'New view 1.'])
        self.assertEqual(truncations, [{'field': 'interpretations', 'received_count': 15, 'kept_count': 12}])

    def test_fact_ids_are_truncated_only_when_asked(self):
        payload = {**wire([]), 'fact_ids': [f'FACT_{n}' for n in range(30)]}
        self.assertEqual(len(self.resolve(payload, previous={})['fact_ids']), 30)
        result = resolve_answer(payload, self.evidence, SCOPE.__dict__, self.previous, {}, truncate=True)
        self.assertEqual(result['fact_ids'], [f'FACT_{n}' for n in range(24)])

    def test_truncation_keeps_the_reserved_classification_facts_within_the_limit(self):
        # Medium Luna 9: 24 kept plus 2 classification facts appended later gave 26 and seven rejections.
        reserved = ['FACT_C1', 'FACT_C2']
        payload = {**wire([]), 'fact_ids': [f'FACT_{n}' for n in range(57)]}
        truncations = []
        result = resolve_answer(payload, self.evidence, SCOPE.__dict__, self.previous, {}, truncate=True,
                                truncations=truncations, reserved=reserved)
        self.assertEqual(result['fact_ids'], [f'FACT_{n}' for n in range(22)] + reserved)
        self.assertEqual(truncations, [{'field': 'fact_ids', 'received_count': 59, 'kept_count': 24, 'reserved_count': 2}])
        selected = resolve_answer({**payload, 'fact_ids': ['FACT_C2', 'FACT_0']}, self.evidence, SCOPE.__dict__,
                                  self.previous, {}, reserved=reserved)
        self.assertEqual(selected['fact_ids'], ['FACT_C2', 'FACT_0', 'FACT_C1'])

    def test_fact_count_feedback_states_the_limit_left_after_display_facts(self):
        catalog = FactCatalog(self.evidence, SCOPE.__dict__)
        catalog.classification_fact_ids = ['FACT_C1', 'FACT_C2']
        with self.assertRaises(ValidationError) as caught:
            render_answer({'fact_ids': [f'FACT_{n}' for n in range(24)] + catalog.classification_fact_ids,
                           'interpretations': [], 'proposals': []}, catalog, 'Orchestrator')
        self.assertEqual((caught.exception.details['expected_count'], caught.exception.details['actual_count']), (22, 24))
        self.assertIn('at most 22', str(caught.exception))

    def test_reused_blocks_are_included_in_capacity(self):
        extra = block_catalog({'interpretations': [item('Specialist view.')], 'proposals': [], 'fact_ids': []},
                              self.evidence, SCOPE.__dict__)
        with self.assertRaises(ValidationError) as caught:
            self.resolve(wire([], reuse=extra), available={**self.previous, **extra})
        self.assertEqual(caught.exception.details['merged_count'], 13)
        self.assertEqual(caught.exception.details['reused_count'], 1)
        self.assertEqual(caught.exception.details['reused_block_ids'], list(extra))

    def test_changed_source_invalidates_retained_content(self):
        self.evidence[0]['text'] = 'Changed source.'
        with self.assertRaises(ValidationError) as caught:
            self.resolve(wire([]))
        self.assertEqual(caught.exception.details['validation_code'], 'answer_block_binding')

    def test_informational_capacity_does_not_change_the_edit_semantics(self):
        self.assertEqual(draft_capacity(self.previous)['interpretations']['remaining_slots'], 0)
        result = self.resolve(wire(['Replacement.'], remove=list(self.previous)))
        self.assertEqual(len(result['interpretations']), 1)

    def specialist(self, turns):
        model = SequenceModel(turns)
        agent = Specialist('Orchestrator', 'Use the supplied evidence.', model, SCOPE, [], {}, 'live')
        agent.source_grounding = True
        agent.draft_question = 'Explain.'
        agent.draft_blocks = deepcopy(self.previous)
        agent.reusable_blocks = deepcopy(self.previous)
        return agent, model

    def test_a_scripted_replacement_repairs_overflow_within_two_turns(self):
        texts = [f'New view {n}.' for n in range(12)]
        agent, model = self.specialist([tool_turn('submit_grounded_answer', wire(texts)),
            tool_turn('submit_grounded_answer', wire(texts, remove=self.previous))])
        result = agent.run('Explain.', self.evidence)
        self.assertEqual(len(model.histories), 2)
        self.assertEqual(len(result.claims), 12)
        feedback = json.loads(model.histories[-1][-1]['output'])
        self.assertEqual(feedback['merged_count'], 24)
        self.assertEqual(set(feedback['removable_block_ids']), set(self.previous))

    def test_a_second_count_overflow_is_trimmed_and_released_for_review(self):
        # Live 93/99: the model resent oversized lists until the turn limit; the second overflow is now trimmed.
        texts = [f'New view {n}.' for n in range(14)]
        agent, model = self.specialist([tool_turn('submit_grounded_answer', wire(texts))] * 2)
        result = agent.run('Explain.', self.evidence)
        self.assertEqual(len(model.histories), 2)
        self.assertEqual(len(result.claims), 12)
        self.assertEqual(result.diagnostics['answer_truncations'],
                         [{'field': 'interpretations', 'received_count': 26, 'kept_count': 12}])

    def test_three_rejections_stop_without_publishing_an_unreviewed_answer(self):
        # A count overflow is now trimmed on its second occurrence, so stall on an unknown reuse ID instead.
        bad = tool_turn('submit_grounded_answer', wire([], reuse=['BLOCK_unknown']))
        agent, model = self.specialist([bad] * 7)
        with self.assertRaises(AgentRunError) as caught:
            agent.run('Explain.', self.evidence)
        self.assertEqual(len(model.histories), 3)
        self.assertEqual(caught.exception.result.failure['error_category'], 'answer_delivery_stalled')
        self.assertEqual(caught.exception.result.findings, [])
        self.assertEqual(caught.exception.result.claims, [])
        self.assertFalse(caught.exception.result.diagnostics['rejected_attempts'][-1]['feedback_retry_available'])


    def test_orchestrator_repair_retries_once_after_output_truncation_within_shared_budget(self):
        class TruncateThenAnswer:
            def __init__(self, truncate_twice=False):
                self.calls, self.truncate_twice = [], truncate_twice

            def respond(self, instructions, history, tools, require_tool=False):
                self.calls.append((instructions, deepcopy(history)))
                if len(self.calls) == 1 or self.truncate_twice:
                    raise OutputTokenLimit('Model output token budget exhausted before completion.')
                return tool_turn('submit_grounded_answer', {
                    'fact_ids': [],
                    'interpretations': [{'text': 'Recognition receives positive comments.',
                                         'citation_ids': [SOURCE['citation_id']], 'quote_ref': None}],
                    'proposals': [], 'reuse_ids': [], 'remove_ids': [], 'removal_reasons': []})

        budget = RunBudget(model_limit=4, tool_limit=4, seconds=30)
        model = TruncateThenAnswer()
        agent = Specialist('Orchestrator', 'Prepare the answer.', model, SCOPE, [], {}, 'live', budget=budget)
        agent.source_grounding = True
        agent.repair_round = 1
        result = agent.run('Explain recognition.', [self.evidence[0]])
        self.assertIn('Recognition receives positive comments.', result.answer)
        self.assertEqual((len(model.calls), budget.models), (2, 2))
        self.assertIn('previous repair response was cut off', model.calls[1][0])
        self.assertIn('reuse_ids', model.calls[1][0])

    def test_second_orchestrator_repair_truncation_still_fails_after_two_budgeted_calls(self):
        class AlwaysTruncate:
            def __init__(self):
                self.calls = 0

            def respond(self, instructions, history, tools, require_tool=False):
                self.calls += 1
                raise OutputTokenLimit('Model output token budget exhausted before completion.')

        budget = RunBudget(model_limit=4, tool_limit=4, seconds=30)
        model = AlwaysTruncate()
        agent = Specialist('Orchestrator', 'Prepare the answer.', model, SCOPE, [], {}, 'live', budget=budget)
        agent.source_grounding = True
        agent.repair_round = 1
        with self.assertRaises(AgentRunError):
            agent.run('Explain recognition.', [self.evidence[0]])
        self.assertEqual((model.calls, budget.models), (2, 2))

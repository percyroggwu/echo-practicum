"""Discovery counts cross-team units over all period records and shows whole units inside the item cap."""
from pathlib import Path
import unittest
from unittest.mock import patch

from agents.data_access import DiscoveryData, DiscoveryScope
from agents.discovery_checks import hidden_units, record_facts, unit_list, unit_pick, units_not_shown
from test_discovery_signals import SyntheticData
from agents.discovery_tools import prefilter, resolve_subject, _person_items, UNIT_RECORDS

DB = Path(__file__).resolve().parents[1] / 'data' / 'echo_discovery_v1.db'
HOME = 'M14'


def item(rid, ref, partner='M2', source='OP_collab_messages', state='no_recognition_event_recorded', **details):
    return {'source': source, 'record_id': rid, 'event_date': '2026-04-01', 'beneficiary_manager_id': partner,
            'work_refs': [{'type': 'thread', 'id': ref}], 'closing_context': {'recognition_state': state}, 'details': details}


class UnitFactsTests(unittest.TestCase):
    def test_unit_carries_formal_praise_count_and_dates(self):
        items = [item('T1', 'T1', source='OP_collab_threads'), item('M1', 'T1', Work_Request_ID='W1'),
                 item('F1', 'T1', source='HR_recognition_feedback', shared_as_of=False)]
        items[2]['event_date'] = '2026-04-09'
        (unit,) = unit_list(items, HOME)
        self.assertEqual((unit['formal'], unit['praise'], len(unit['records']), unit['first_date'], unit['last_date']),
                         (True, 'not_shared', 3, '2026-04-01', '2026-04-09'))

    def test_counts_use_full_unit_not_the_shown_items(self):
        # A pool whose items hold one record of a unit whose other record (formal) is not shown.
        shown = [item('M1', 'T1')]
        full = shown + [item('M2', 'T1', Work_Request_ID='W1')]
        pool = {'people': [{'employee_id': 'E1', 'name': 'A', 'items': shown, 'units': unit_list(full, HOME)}]}
        self.assertEqual(hidden_units(pool, HOME), {})  # formal, no unshared praise: not hidden
        self.assertEqual(record_facts(pool, HOME)[0]['hidden_items'], 0)
        pool['people'][0]['units'] = unit_list(shown, HOME)
        (entry,) = hidden_units(pool, HOME)['E1']
        self.assertEqual((entry['record_ids'], entry['record_count'], entry['formal'], entry['praise']), (['M1'], 1, False, 'none'))

    def test_cap_keeps_whole_units_and_drops_empty_rows(self):
        def row(table, rid, ref=None, **extra):
            r = {'source': table, 'record_id': rid, 'event_date': '2026-04-02', 'employee_ids': ['E1'], 'Employee_ID': 'E1',
                 'beneficiary_manager_id': 'M2', 'work_refs': [{'type': 'thread', 'id': ref}] if ref else []}
            return r | extra
        rows = {'OP_work_requests': [row('OP_work_requests', f'WR{n}') for n in range(10)],
                'OP_collab_threads': [row('OP_collab_threads', 'T1', 'T1', Topic='topic', event_date='2026-03-01')],
                'OP_collab_messages': [row('OP_collab_messages', f'M{n}', 'T1', Message_Text='text', event_date='2026-03-01') for n in range(3)]}

        data = SyntheticData(rows)
        items = _person_items(data, 'E1', {'Employee_ID': 'E1'}, rows, rows, 4)[0]
        self.assertEqual({i['record_id'] for i in items}, {'T1', 'M0', 'M1', 'M2'})
        self.assertEqual(len(_person_items(data, 'E1', {'Employee_ID': 'E1'}, rows, rows, 100, keep_empty=True)[0]), 14)

    def test_partner_messages_are_context_not_records(self):
        def row(table, rid, ref=None, date='2026-04-02', **extra):
            return {'source': table, 'record_id': rid, 'event_date': date, 'recorded_date': date, 'quarter': '2026-Q2', 'employee_ids': ['E1'],
                    'Employee_ID': 'E1', 'beneficiary_manager_id': 'M2', 'work_refs': [{'type': 'thread', 'id': ref}]} | extra
        rows = {'OP_collab_threads': [row('OP_collab_threads', 'T1', 'T1', Topic='topic')],
                'OP_collab_messages': [row('OP_collab_messages', 'M1', 'T1', '2026-04-09', Message_Text='mine')]}
        partner = {'T1': [row('OP_collab_messages', f'P{n}', 'T1', f'2026-04-{n:02d}', Message_Text='theirs', employee_ids=[],
                              partner_message=True, Author_Team='Other') for n in (7, 8, 20)]}
        data = SyntheticData(rows)
        items = _person_items(data, 'E1', {'Employee_ID': 'E1'}, rows, rows, 8, partner=partner)[0]
        self.assertEqual({i['record_id'] for i in items}, {'T1', 'M1', 'P20', 'P8'})  # own records, then latest partner messages
        self.assertEqual(next(i for i in items if i['record_id'] == 'P20')['author_team'], 'Other')
        full = _person_items(data, 'E1', {'Employee_ID': 'E1'}, rows, rows, 100, keep_empty=True, partner=partner)[0]
        (unit,) = unit_list(full, 'M1')
        self.assertEqual((sorted(unit['records']), len(unit['partner_records']), unit['praise']), (['M1', 'T1'], 3, 'none'))
        self.assertEqual(sorted(unit_list(items, 'M1')[0]['records']), ['M1', 'T1'])  # partner messages never join the person's records


@unittest.skipUnless(DB.exists(), 'discovery_v1 database has not been imported')
class M14RosterTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = DiscoveryData(DB, DiscoveryScope(HOME, '2025-10-01', '2026-06-30'))
        cls.roster = [p['Employee_ID'] for p in cls.data.roster()]
        cls.team = resolve_subject(cls.data, {'subject_kind': 'team', 'period_hint': 'Q2 2026'})
        cls.pools = {}
        for e in cls.roster:
            plan = resolve_subject(cls.data, {'subject_kind': 'person', 'period_hint': 'Q2 2026'}, {'employee_id': e})
            cls.pools[('person', e)] = prefilter(cls.data, plan)['people'][0]
        for n in range(0, len(cls.roster), 10):
            chunk = cls.roster[n:n + 10]
            slots = {'selected': chunk, 'whole_team': [], 'lowest': [], 'selection': []}
            with patch('agents.discovery_tools.selection_audit', return_value=slots):
                for p in prefilter(cls.data, cls.team)['people']:
                    cls.pools[('team', p['employee_id'])] = p

    @classmethod
    def tearDownClass(cls):
        cls.data.close()

    def hidden(self, mode, e):
        person = self.pools[(mode, e)]
        return hidden_units({'people': [person]}, HOME).get(e, [])

    def test_every_unit_is_shown_whole_or_counted_as_not_shown(self):
        for (mode, e), person in self.pools.items():
            shown = {i['record_id'] for i in person['items']}
            partial = sum(not set(unit_pick(u, UNIT_RECORDS)) <= shown for u in person['units'] if u['partner'] != HOME)
            self.assertEqual(person['units_not_shown'], partial, (mode, e))
            self.assertEqual(units_not_shown(person, HOME), partial, (mode, e))
        self.assertTrue(any(p['units_not_shown'] == 0 and p['units'] for p in self.pools.values()))

    def test_hidden_counts_equal_counts_over_all_period_records(self):
        for (mode, e), person in self.pools.items():
            full = [u for u in person['units'] if u['partner'] != HOME
                    and u['unrecognized'] and (not u['formal'] or u['unshared'])]
            self.assertEqual(len(self.hidden(mode, e)), len(full), (mode, e))
            self.assertEqual({u['unit_id'] for u in self.hidden(mode, e)}, {u['id'] for u in full}, (mode, e))
            for u in self.hidden(mode, e):
                self.assertTrue(set(u['record_ids']) <= {i['record_id'] for i in person['items']})
        # Same unit counts in person and team pools: the cap no longer changes the facts.
        for e in self.roster:
            self.assertEqual({u['unit_id'] for u in self.hidden('person', e)}, {u['unit_id'] for u in self.hidden('team', e)}, e)

    def test_decoys_and_formal_only_people_have_no_hidden_units(self):
        for mode in ('person', 'team'):
            self.assertEqual(self.hidden(mode, 'E1254'), [])
        for (mode, e), person in self.pools.items():
            units = [u for u in person['units'] if u['partner'] != HOME]
            if units and all(u['formal'] and not u['unshared'] for u in units):
                self.assertEqual(self.hidden(mode, e), [], (mode, e))

    def test_planted_people_keep_their_hidden_units_and_records(self):
        e1 = self.pools[('person', 'E0001')]
        self.assertIn('THR012388', {u['unit_id'] for u in self.hidden('person', 'E0001')})
        unit = next(u for u in e1['units'] if u['id'] == 'THR012388')
        self.assertTrue(set(unit['records']) <= {i['record_id'] for i in e1['items']})
        self.assertIn('MSG063576', {i['record_id'] for i in e1['items'] if i.get('partner_message')})
        for e in ('E0135', 'E1412'):
            self.assertTrue(self.hidden('person', e), e)


if __name__ == '__main__':
    unittest.main()

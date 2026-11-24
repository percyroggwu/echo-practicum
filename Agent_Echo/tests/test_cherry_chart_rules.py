import unittest

from agents import cherry
from agents.chart_export import KINDS, MAX_ROWS, MAX_SERIES


class CherryChartRulesTests(unittest.TestCase):
    def test_cherry_chart_rules_come_from_shared_constants(self):
        text = cherry.INSTRUCTIONS
        for needle in ("CHART-READY DATA", "YYYY-MM-01", "YYYY-Qn", str(MAX_ROWS),
                       str(MAX_SERIES), str(KINDS["line"]), str(KINDS["bar"])):
            self.assertIn(needle, text)
        for banned in ("YYYY-MM,", "Jonah", "Team_"):
            self.assertNotIn(banned, text)

    def test_old_case_specific_patterns_removed(self):
        self.assertNotIn("Plot Recognition by quarter", cherry.INSTRUCTIONS)
        self.assertNotIn("Compare Jonah", cherry.INSTRUCTIONS)


if __name__ == "__main__":
    unittest.main()

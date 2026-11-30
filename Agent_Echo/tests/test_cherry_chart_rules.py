import unittest

from agents import cherry
from agents.chart_export import HEATMAP_ROWS, KINDS, MAX_ROWS, MAX_SERIES


class CherryChartRulesTests(unittest.TestCase):
    def test_cherry_chart_rules_come_from_shared_constants(self):
        text = cherry.INSTRUCTIONS
        for needle in ("CHART-READY DATA", "YYYY-MM-01", "YYYY-Qn", str(MAX_ROWS),
                       str(MAX_SERIES), str(KINDS["line"]), str(KINDS["bar"])):
            self.assertIn(needle, text)
        for banned in ("YYYY-MM,", "Jonah", "Team_"):
            self.assertNotIn(banned, text)

    def test_new_chart_shapes_and_sql_rules(self):
        text = cherry.INSTRUCTIONS
        for needle in ("one numeric Value column", "Group_Label", "SELECT * FROM (...) ORDER BY", "using CASE over the per-record",
                       "prepared aggregate metric", "scatter is one row per entity", "bubble is the same plus a numeric size",
                       "pie is one row per category", "at most 8 categories", "heatmap", "One execute_sql query per unit", f"up to {HEATMAP_ROWS} rows"):
            self.assertIn(needle, text)
        self.assertNotIn("not supported by Lime", text)

    def test_old_case_specific_patterns_removed(self):
        self.assertNotIn("Plot Recognition by quarter", cherry.INSTRUCTIONS)
        self.assertNotIn("Compare Jonah", cherry.INSTRUCTIONS)


if __name__ == "__main__":
    unittest.main()

import unittest

from agents import data_builder
from agents.chart_export import HEATMAP_ROWS, KINDS, MAX_ROWS, MAX_SERIES


class DataBuilderChartRulesTests(unittest.TestCase):
    def test_data_builder_chart_rules_come_from_shared_constants(self):
        text = data_builder.INSTRUCTIONS
        for needle in ("CHART-READY DATA", "YYYY-MM-01", "YYYY-Qn", str(MAX_ROWS),
                       str(MAX_SERIES), str(KINDS["line"]), str(KINDS["bar"])):
            self.assertIn(needle, text)
        for banned in ("YYYY-MM,", "Jonah", "Team_"):
            self.assertNotIn(banned, text)

    def test_new_chart_shapes_and_sql_rules(self):
        text = data_builder.INSTRUCTIONS
        for needle in ("one numeric Value column", "Group_Label", "SELECT * FROM (...) ORDER BY", "using CASE over the per-record",
                       "prepared aggregate metric", "heatmap", f"up to {HEATMAP_ROWS} rows",
                       "employees roster", "at most 24 equal-width bins", "Keep total rows out"):
            self.assertIn(needle, text)
        for gone in ("One execute_sql query per unit", "Never pivot groups or measures", "separate query",
                     "scatter is one row per entity", "Shapes:"):
            self.assertNotIn(gone, text)
        self.assertNotIn("not supported by Visualizer", text)

    def test_old_case_specific_patterns_removed(self):
        self.assertNotIn("Plot Recognition by quarter", data_builder.INSTRUCTIONS)
        self.assertNotIn("Compare Jonah", data_builder.INSTRUCTIONS)


if __name__ == "__main__":
    unittest.main()

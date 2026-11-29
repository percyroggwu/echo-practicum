import unittest

from agents import cherry
from agents.chart_export import KINDS, MAX_ROWS, MAX_SERIES


class CherryChartRulesTests(unittest.TestCase):
    def test_code_writes_the_chart_data_task_for_each_kind(self):
        from agents.original import chart_data_task
        cases = {"show a histogram of hours per contribution": ("histogram chart", "binned with CASE"),
                 "show a heatmap of contributions by partner team and month": ("heatmap chart", "one row per pair"),
                 "compare Jonah with my team's average in a bar chart": ("bar chart", "one query per unit"),
                 "show a line chart per month": ("line chart", "YYYY-MM-01"),
                 "show a bubble chart of contributions, hours and people": ("bubble chart", "Size_Value"),
                 "a pie chart of hours by partner team": ("pie chart", "at most 8")}
        for request, needles in cases.items():
            task = chart_data_task(request)
            for needle in needles + ("run execute_sql", "Never one wide row"):
                self.assertIn(needle, task, request)
            self.assertNotIn("Lime could not chart", task)
        retry = chart_data_task("bar chart", "SQL2 has one wide row.")
        self.assertIn("Lime could not chart the earlier rows: SQL2 has one wide row.", retry)
        self.assertIn("existing evidence is not enough", retry)

    def test_cherry_chart_rules_come_from_shared_constants(self):
        text = cherry.INSTRUCTIONS
        for needle in ("CHART-READY DATA", "YYYY-MM-01", "YYYY-Qn", str(MAX_ROWS),
                       str(MAX_SERIES), str(KINDS["line"]), str(KINDS["bar"])):
            self.assertIn(needle, text)
        for banned in ("YYYY-MM,", "Jonah", "Team_"):
            self.assertNotIn(banned, text)

    def test_new_chart_shapes_and_sql_rules(self):
        text = cherry.INSTRUCTIONS
        for needle in ("ONE value column", "Group_Label", "SELECT * FROM (...) ORDER BY", "using CASE over the per-record",
                       "prepared aggregate metric", "scatter is one row per entity", "bubble is the same plus a numeric size",
                       "pie is one row per category", "at most 8 categories", "heatmap"):
            self.assertIn(needle, text)
        self.assertNotIn("not supported by Lime", text)

    def test_old_case_specific_patterns_removed(self):
        self.assertNotIn("Plot Recognition by quarter", cherry.INSTRUCTIONS)
        self.assertNotIn("Compare Jonah", cherry.INSTRUCTIONS)


if __name__ == "__main__":
    unittest.main()

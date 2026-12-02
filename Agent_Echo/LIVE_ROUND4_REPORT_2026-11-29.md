# Live round 4: results, analysis and conclusions, 2026-11-29

This report follows `AUDIT_FIX_LIST_2026-11-28.md`. It checks the fixes in commit `f985459` (branch
`chart-pipeline`, PR approved) against the first Live round run on that code.

The round ran 9 questions on 2026-11-28, 21:54-22:54 local, all Live, all as manager M14 for Q2 2026. Two planned
questions were not run: the pie chart and the control question (Jonah's totals with no chart).

The extra execution logs from 20:48-21:15 local are not user runs. They are scripted offline runs, each followed by
a Live start that stops at once with `missing_configuration`, for example `20261129_020153_518a4be17490`. That is the
expected behaviour of the startup check.

Paths are relative to `Final_Project/`:
- UI runs are in `Echo_UI/runs/<ui_id>/`.
- Execution logs are in `Agent_Echo/reports/logs/<log_id>.jsonl`, with details in `.../details/<log_id>/exchanges.jsonl`.

Three read-only reviewer agents analysed the runs. I checked their main claims against the logs and the code before
writing this report.

## 1. Results

| UI run | Log | Question | Status | Wall s | Calls | Input / output tokens | 429 waits |
|---|---|---|---|---|---|---|---|
| `215448_163935` | `025448_9b40583ffdc3` | Line: Jonah vs team average per month | complete | 33 | 10 | 37k / 1.9k | 0 |
| `220453_0c8470` | `030454_ef5a00eef6f5` | Bar: Jonah contributions and hours vs team average | complete | 45 | 12 | 52k / 2.5k | 0 |
| `224801_fcf5ff` | `034802_508d361d30df` | Same bar question, repeated | complete | 138 | 30 | 174k / 7.1k | 6 / 32 s |
| `221619_eb0523` | `031620_e75d57b13d2d` | Histogram: hours per cross-team contribution | complete | 52 | 13 | 90k / 3.4k | 0 |
| `223101_1f0fc7` | `033101_59a956bef9ad` | Same histogram, repeated | complete | 113 | 23 | 153k / 7.0k | 4 / 24 s |
| `221724_de03a1` | `031724_ca9ce45a01ab` | Bubble: contributions, hours, people by partner team | **partial** | 208 | 26 | 235k / 9.9k | 9 / 71 s |
| `225039_12ea40` | `035039_2e6e04418f7e` | Same bubble, repeated | **partial** | 199 | 24 | 230k / 6.6k | 11 / 88 s |
| `222432_1ad97e` | `032433_ab9475a3ad90` | Heatmap: contributions by partner team and month | complete | 205 | 25 | 268k / 7.2k | 12 / 107 s |
| `223941_83ae1e` | `033941_7d0ff6b0cd40` | Who on my team helped other teams without that work being visible to me? | complete | 44 | 14 | 73k / 4.3k | 0 |

UI ids are local time (prefix `20261128_`); log ids are UTC (prefix `20261129_`). "Calls" counts successful model
calls.

How this round compares with round 3:
- **Heatmap:** 327 s, 355k tokens and a mixed-units false positive in round 3. Now 205 s, 268k tokens, and complete.
- **Bubble:** 52 s and complete in round 3. Now about 200 s and partial in both runs (section 3, F1).

**Accuracy.** Jonah's numbers are right in every run: 8 contributions to other teams, 117 hours, team average 4.97
contributions and 57.89 hours over 35 people. Both histogram runs cover the same 174 contributions. The line chart's
team average has a denominator error (F6).

## 2. The 429 error

HTTP 429 means "too many requests". The Azure deployment (gpt-5.4, eastus2) allows a fixed number of tokens per
minute. The provider message is "exceeded token rate limit". Original, Cherry, Lime, ZeroSugar and Discovery share
that one quota.

When a run sends many large requests in a short time, mostly in repair rounds, Azure refuses a request and says how
many seconds to wait. A refused request uses no tokens. The cost is the wait.

- Azure does send the wait time: every 429 in this round carries `retry_after_header_seconds`, from 0.08 s to 20.4 s.
- The headers grow with request size, which fits a tokens-per-minute limit.
- Echo now waits max(header, 5 s). The 5 s floor adds 11-15 s per long run (F4).
- Discovery does not retry a 429, by plan v10 design. That made it fail in both bubble runs (F5).

## 3. Fix verification

| Fix | Exercised in | Verdict | Evidence |
|---|---|---|---|
| A5 no team metric on a person question | 3 Jonah runs | Held | `team_metric_dropped` at 7.6-8.3 s in each run |
| A6 titles do not identify teams | all SQL runs | Held | No `Project_Name`/`Work_Title` filter, no guard rejection |
| A10 mixed units rejected, owner Cherry | Bar repeat `034802` | Held, but late | `structured_response_repair` ChartError at 56.7 s; Cherry split the units in the next round. The rule acts at chart time, so one Cherry round is lost |
| P1 no unit false positive on team names | Heatmap, bubbles | Held | Heatmap `visual_plan_validated` at 138.7 s with team labels such as "HR Business Partners" |
| P2 no duplicate correction id (HTTP 400) | 3 Jonah runs | Held | No HTTP 400 |
| P3 equal-width closed bins | 2 histograms | Held | Both have 24 bins of 0.9167 h from 3.0 to 25.0 and no open bin. `031620` drops 2 empty bins (F7) |
| P5 dispute `already_recognized`/`no_hidden_work` | 7 runs | Held as designed | Jonah runs: rejected on the first call, a finding on the retry. Team runs: `discovery_rejection_disputed` with 4-7 people; the model kept most rejections |
| P6 code facts when Discovery has nothing | Bubbles (Discovery failed) | Held | The section shows `record_facts` for 5 people, the failure text and team leads. It is never empty |
| R1 Retry-After header | 5 runs with 429s | Held | All 42 retries log the header; wait = max(header, 5 s) |
| C1 bubble labels in tooltip, SVG and CSV | Bubbles | **Not reached** | No bubble chart was rendered (F1) |
| C2 no "Hours · Hours" caption | Histograms | Held | Captions "Hours per cross-team contribution (bin)" and "Number of cross-team contributions" |
| A3 heatmap up to 100 cells | Heatmap | **Not effective** | Code would accept 84 cells; the Lime model declined first (F2) |

Discovery overall:
- It returned findings in 7 of 9 runs: 1 for Jonah, 3-5 on team questions.
- It failed on a 429 in the 2 bubble runs and showed code facts there.

## 4. Failures and their causes

Each cause was checked against the logs and, where named, the code.

### F1. Bubble charts end partial (2 of 2 runs, about 200 s each)

1. Cherry returned the right 31-row table (Label, X_Value, Y_Value, Size_Value) in about 17 s.
2. Lime set `series: "Label"`. Each team became its own series, so code raised "31 series exceed the maximum of 6"
   (`agents/lime.py:241`, ChartError owner Cherry) at 25.5 s and 28.4 s.
3. In round 3 the same question got `series: null` and worked (log `20261129_0108...`). The model choice varies
   between runs.
4. The owner is Cherry, so Original asked Cherry for fewer rows. Run `031724` released a "top 6 of 31" chart that
   ZeroSugar flagged as incomplete. Run `035039` re-ran the same 31 rows and Lime declined again
   (`repair_reuse same_evidence_same_failure`).
5. Both runs hit `repair_stopped draft_limit_reached`.

**Cost.** About 150 s and 140k tokens per run, against round 3's single pass.

**Proposed fix.** For scatter and bubble, when every row has its own series value, code drops the series. That
column then becomes the point label, which C1 already shows in the tooltip, SVG and CSV. This is the same kind of
code correction as the heatmap axis swap. A series-limit error on these kinds should name Lime, not Cherry.

### F2. Heatmap still shows a "Top 12"

- Cherry's first query (SQL2) returned all partner teams × 3 months, 84 rows. That is within the code limits: 100
  cells, 36 x categories, and 12 series once the larger category goes on x.
- Lime's model declined it with `insufficient_evidence` at 23.9 s, reading "81 cells (27 teams × 3)" as over "36
  x-categories / 100 cells". Both its numbers are within the limits, and Cherry had returned 28 teams.
- Original passed that reason on to Cherry, and Cherry built a top-12 query (SQL11, 36 cells). The "12" most likely
  comes from the prompt line "series (heatmap 12)" (`agents/lime.py:65-66`).

**Cost.** Two repair rounds and 12 429 waits (107 s of the 205 s).

**Proposed fix.** In Lime's prompt:
- Do not decline for size, because code checks the limits and reports any problem.
- Restate the heatmap limit in one form: at most 100 cells; the larger category goes on x (up to 36), the smaller
  one is the series (up to 12).

### F3. Cherry's SQL rejected for `printf` and `instr`

In `033101` four queries were rejected: `printf` at 17.5 s and 62.7 s, `instr` at 30.9 s, and an ambiguous column at
22.1 s. Cherry then declined, Lime had no rows, and a repair round followed. `031620` lost one query to `printf`.

The allow-list in `agents/tools.py:11` lacks these two read-only text functions, and Cherry's prompt does not list
the allowed functions.

**Cost.** About 60 s in `033101`.

**Proposed fix.** Add `printf` and `instr` to the allow-list. Both are read-only scalar functions.

### F4. The 5 s floor on 429 waits

Waits are max(header, 5 s) (`agents/model.py:96`). Of the 42 retries, about half had headers under 5 s, for example
0.08, 0.5 and 1.2 s. The extra waiting is about 15 s in the heatmap, 11-15 s in each bubble run and 11 s in
`033101`.

**Proposed fix.** Wait header + 0.5 s. Keep the 20 s exponential fallback when there is no header.

### F5. Discovery fails on a 429

- **Bubble runs:** both Discovery calls got a 429 at 18-20 s, while Cherry and Original were calling at the same time,
  and Discovery stopped (`failed_provider`). The profile has `rate_limit_retries 0` (plan v10, `DISCOVERY_OVERRIDES`).
  P6 kept the section from being empty, but no findings were shown.
- **Failure text:** it reads "the model call did not return a valid result", which hides that the cause was a rate
  limit.

**Option.** Allow one Discovery retry when the provider header asks for 15 s or less, and say "rate limit" in the
failure text. This reverses the round 3 decision not to apply P4. The new evidence is 2 Discovery failures in 9
runs, both in the busiest runs. The owner considers Discovery the core of the product.

### F6. The line chart's team average counts only active people

Run `025448` SQL averages `contribution_count` over the `monthly` CTE, which holds only people with a contribution
that month: 29, 30 and 27 people instead of the 35 on the team. The team average is overstated, at 1.86, 2.17 and
2.04 per month. The bar runs averaged over the full roster of 35 and are correct.

**Proposed fix.** In the CHART DATA task (`agents/original.py` `CHART_SHAPES`), say that a team average per person
divides by everyone on the team in scope, counting people with zero.

### F7. One histogram drops empty bins

`031620` uses an inner join, so the bins 13.08-14.0 and 20.42-21.33, which have 0 contributions, are missing. The x
axis therefore has gaps. `033101` used a LEFT JOIN and kept them.

**Proposed fix.** In the histogram data task, say that empty bins appear with a count of 0.

### Other observations, no fix proposed

- **Late mixed-units rejection.** In the repeated bar run, Lime first declined because the first two queries did not
  give one table per measure. Then Cherry's second query mixed contributions and hours in one column, and A10
  rejected it. The first bar run had no such problem, because Cherry wrote one query per unit unprompted. Round 4
  confirms that A10 holds. Moving the one-table-per-unit rule into Cherry's data task would save that round.
- **Repair after an "accept".** In `034802`, `verification_finished accept` at 35.9 s was followed by
  `repair_requested` at 36.0 s. This is Original's code chart correction, because Lime had declined and the chart was
  missing. It is working as designed.
- **Discovery varies between identical runs.**
  - The two histogram runs found different people, and rejection reasons change between runs.
  - People with 4 of 4 unrecognized cross-team items (Amira Nguyen, Maya Watson) were rejected even after the
    disputed retry.
  - By design, the model's second answer stands, and code facts show these people in the section.
- **Answer wording.** Several answers open with a raw "Source rows (exploratory SQL ...)" table and do not state the
  key numbers in plain sentences.

## 5. Conclusions

1. **The fixes from the audit hold in Live:** A5, A6, A10, P1, P2, P3, P5, P6, R1 and C2. No HTTP 400, no team-name
   unit false positive, no title-based team query, no open histogram bin, and no empty Discovery section.
2. **Two model choices in Lime, not code limits, cause almost all of the lost time.** They are the bubble series
   (F1) and the heatmap size decline (F2). Each costs 2-3 repair rounds, which is where most tokens and 429 waits come
   from. Both can be corrected by code or by one prompt sentence, without new checks.
3. **The 429 waits are a symptom of the repair rounds.** Runs without repairs had 0 waits: 6 runs in 33-52 s. Runs
   with repairs had 4-12 waits. Fixing F1-F3 removes most of them, and F4 shortens the rest.
4. **Discovery works, but it is fragile under load.** It returned findings in 7 of 9 runs and showed code facts in the
   other 2. F5 is the owner's decision.
5. **There is one correctness issue in an answer.** The line chart's team average is overstated (F6). The numbers in
   the other answers match the records.

**Proposed order:** F1, F2, F3, F4, F6, F7, then F5 if approved. Each fix will be replayed against the logged run
behind it before the next Live round.

## 6. Points for the auditor

1. **F1** has code change the model's chart spec (series removed) instead of rejecting it. Check that this cannot
   hide a real grouping. The rule applies only to scatter and bubble, and only when every row has its own series
   value.
2. **F2** relies on a prompt sentence. If Lime still declines for size, the next step would be a code check that
   rejects a size decline when the source fits the limits.
3. **F5** reverses the round 3 advice on P4. Check that one retry, capped at a 15 s header, cannot delay Original
   beyond today's behaviour.
4. **F6** changes what "team average per person" means in chart data. It now matches the bar runs and the metric
   definition.

**Not verified:**
- The bubble label in the UI, because no bubble chart was rendered.
- The pie chart and the control question, because they were not run.
- Whether F2's prompt change is enough, which needs a Live run.

## 7. Applied after the token and time audit (uncommitted)

The auditor's token and time audit (`reports/private/AUDIT_TOKEN_TIME_REDUCTION_2026-11-29.md`) confirmed §1-§5. It
added the payload analysis:
- a fact for every numeric cell;
- the same table sent 3-4 times;
- the whole history re-sent on each turn.

Two of its readings were corrected before applying:
- **`FACT_ID_LIMIT` (24).** It limits how many facts the answer may select, not how many the model may see. A cap of
  24 facts per source could hide the row the answer needs, so the catalog is compacted instead.
- **`request_characters`.** It was already logged; only the split by component was missing.

### Applied

| # | Change | Files | Check |
|---|---|---|---|
| F1 / C6a | Scatter and bubble: when there are more rows than the series cap (6) and every row has its own series value, code drops the series and the column becomes the point label. A remaining series-count error is owned by Lime, and its text says to set series null | `agents/lime.py` | Replay of both bubble runs: the 31-row spec validates, and the CSV and SVG carry 31 team labels. A 2-row bubble keeps its legend |
| F2 / C6b | Lime prompt: code checks every size limit, so Lime never declines for size. The heatmap limit is restated as 100 cells, the larger category on x (up to 36), the smaller as series (up to 12) | `agents/lime.py` | The 84-row heatmap replay validates in both orientations. Needs Live |
| F3 / C6c | `printf` and `instr` allowed | `agents/tools.py` | Authorizer replay: still read-only, `load_extension` denied, `printf` capped by the SQLite length limit |
| F4 / C1 | 429 wait = (Retry-After + 0.5 s) × attempt number. The first retry is fast, and later ones back off | `agents/model.py` | `tests.test_request_pacing` |
| F6 | Chart data task: a team average per person divides by the whole roster, zeros included | `agents/original.py` `chart_data_task` | Prompt text; needs Live |
| F7 | Histogram data task: empty bins with Count 0 | `agents/original.py` `CHART_SHAPES` | Prompt text; needs Live |
| C5 | `request_cost` also logs `instructions_characters`, `history_characters` and `tools_characters` | `agents/runtime.py` | The log writer has no allow-list; no reader breaks |
| C2 | `FactCatalog.model_view()`: per-cell facts grouped per source and row, with the row's labels and `[fact_id, value]` pairs aligned to `fact_columns`. Every row is listed; a cell with no fact keeps its raw value; a table with no per-cell facts is never cut. Stored facts, ids, validation and rendering are unchanged | `agents/grounding.py`, `agents/runtime.py`, `agents/original.py` | Heatmap catalog: 37.6k to 16.6k chars (-56%), with the same 139 fact ids |
| C3 | `runtime.without_rows`: Cherry-produced table rows in model history (Cherry's evidence message and `execute_sql` output, Original's retained evidence and delegation outputs) become a stub with the row count and columns. Stored evidence and checkpoints are unchanged | `agents/runtime.py`, `agents/original.py` | Resume test passes |

**Not applied:**
- C4 (delta retries): it changes the review protocol, which carries the most risk.
- C7 (compact Discovery input): it could lower recall.
- Discovery 429 retries (F5): the auditor advised against them again, and the code facts cover a failure.

### Validation

A validation agent checked each phase after its implementation, and I checked its findings.

**Phase 1.** The validator found two problems, both fixed:
- **Series drop.** It also removed the legend from 2-6 row bubbles. It now fires only above the series cap.
- **Retry budget.** A flat header + 0.5 s wait could spend the retries in under 10 s, so the wait now grows with each
  attempt.

**Phase 2.** The validator found a real gap, now fixed: combined with C3, the first catalog view could hide data in
three cases.
- A text-only SQL result, because its table text was cut at 1200 chars.
- Rows whose numeric cells are all NULL.
- Text values such as "n/a" in a numeric column.

The view now lists every row, keeps raw values, and never cuts a table without per-cell facts. A test covers the
three cases. Original's instructions and the stub note name the new shape.

**Other agents.**
- **ZeroSugar** builds its payload from full evidence, and **Lime** still receives full rows. Both are unaffected.
- **Discovery** does not use the catalog.
- **Vanilla's** survey-sentiment evidence is stubbed, as intended, because the catalog lists those rows too.
- **The UI backend** reads stored evidence, not history.

**Combined saving.** Replayed on the logged heatmap run:

| Request | Before | After | Saving |
|---|---|---|---|
| Largest Cherry request | 80.3k chars | 49.1k | -39% |
| Largest Original request | 75.0k chars | 51.0k | -32% |
| All 11 Original and Cherry calls | 565k chars | 397k | -30%, about 141k to 99k tokens |

Lime and ZeroSugar requests are unchanged. On the small Jonah bar run, the saving is a few percent.

**Tests.** 13 offline modules, 198 tests, OK:
- `test_grounded_claims`, `test_workflow_scenarios`, `test_agents`, `test_workflow_repairs`;
- `test_sentiment_workflow_repairs`, `test_capture_resume`, `test_visuals_rag`, `test_request_pacing`;
- `test_ui_chart_exports`, `test_cherry_chart_rules`, `test_ui_live_story`, `test_discovery_t65_runners`,
  `test_execution_log`.

`test_sentiment_workflow_repairs` had a setup error from round 3 (`planned_roles`); the test is fixed. No Live calls
were made.

### What only a Live round shows

- Whether gpt-5.4 picks fact ids from the grouped view as reliably as from the old list.
- Whether Lime still declines a heatmap for size.
- Whether F6 and F7 are followed.
- The real token and 429 effect.

Suggested round, one new chat each:
- the bubble and heatmap questions;
- one line or bar question as a control;
- the histogram;
- the two questions not run in round 4: the pie chart and the control question (Jonah's totals with no chart).

## 8. Live round 5 and fix G1 (2026-11-29)

Round 5 ran 8 questions on the §7 code, from 03:59 to 04:22 local.

| Question | Result | Round 4 |
|---|---|---|
| Bubble | Complete in 84 s, all 31 partner teams labelled | Partial, ~200 s |
| Histogram | 40 s, 24 equal bins including empty ones | 52-113 s |
| Line, Jonah | 55 s, team average over 35 people (1.54 / 1.86 / 1.57) | Average over active people only |
| Bar, Jonah, one of two runs | 47 s, 8 vs 4.97 and 117 vs 57.89 | — |
| Heatmap, 3 runs | 2 complete as a "top 12", 1 partial | Top 12 |
| Bar, Jonah, other run | Partial, no chart | — |

Cherry's average request is 30-50% smaller than in round 4.

**Cause of the remaining chart failures** (Haiku analysis, checked in code). Lime's model called `decline_task` on
its first attempt, and `_plan` accepted the decline before code had checked any spec.
- **Heatmap.** "31 teams exceed the 12-series limit", although code puts the larger category on x.
- **Bar.** "Separate bar charts would be possible."

Original then forwarded the model's reason to Cherry, which produced the top 12.

**Discovery.** It failed once (`857a4d`) on a 429 during its shared schema retry; it has no 429 retries by design.

**G1, applied.** Code decides feasibility, not the model. On a requested chart with rows, the first
`decline_task` before any code rejection is refused once (`decline_before_code_check`), and Lime is asked for its
best spec. Code then checks the spec and returns the exact problem.
- A second decline is accepted, and so is a decline after a code rejection.
- An `out_of_role` decline, or a decline with no chart requested or no rows, is accepted as before.
- The cost is at most one more Lime call, and only when Lime would decline. It stays within the existing 3-attempt
  loop and the run budget.

Not applied:
- G2, forwarding only code reasons to Cherry.
- G3, one Discovery retry after a 429.

Tests: 5 new in `test_visuals_rag` (47 OK). These modules also pass:
- `test_sentiment_workflow_repairs`, `test_workflow_scenarios`, `test_workflow_repairs`;
- `test_agents`, `test_cherry_chart_rules`, `test_ui_chart_exports` (76 OK).

Not verified in Live.

## 9. Live round 6 and fixes H1, H3, H4, D1, D2, D3 (2026-11-29)

Round 6 ran 13 questions from 05:03 to 05:28 local, on commit `fd0ff30`. Three Sonnet agents analysed the runs.

**Charts.** G1 worked:
- **Heatmap:** all 3 runs show all 31 partner teams, with no top 12.
- **Bubble:** both runs complete in about 51 s, with all 31 teams labelled.
- **Jonah count:** all 3 runs return 8 contributions and 117 hours.

**Discovery.** It failed in 3 of 12 Live runs, each on an HTTP 429 at about 20 s:
- **Back-to-back questions.** The previous question's tokens were still inside the per-minute window.
- **No shared cooldown.** Discovery had no pacer, so it ignored the cooldown that other agents' 429s set.
- **Systematic retry.** Every first judgment contradicted the records and forced a full schema retry, and that
  retry was the call that failed.

**New chart problems.**
- **Heatmap axis label.** The heatmap axis swap kept the model's x label ("Month" over partner teams).
- **Mixed-unit tables.** Cherry kept merging units into one table, and Original redrafted without re-asking Cherry.
- **Unequal filters.** One team average used all contributions against Jonah's other-team ones (5.74 instead of
  4.97).

**Applied (general, no extra Lime calls):**

| # | Change | Files |
|---|---|---|
| H1 | When code swaps heatmap axes, `x_label` becomes the new x column made readable. The heatmap data shape asks for descriptive category column names | `lime.py`, `original.py` `CHART_SHAPES` |
| H3 | While a chart failure owned by Cherry is pending in a repair round, `submit_answer` is rejected (`chart_data_required`) until `ask_cherry` runs with the code's failure text. A repeated chart failure on unchanged numbers ends repairs (`chart_unfixable`) | `original.py` |
| H4 | Cherry's instructions: when comparing a person or group with others, apply the same filters to every side | `cherry.py` |
| D1 | Every model shares its credential's pacer. An interval-0 profile (Discovery) follows the 429 cooldown (`CooldownFollower`) without spacing or delaying others | `connections.py`, `request_pacing.py` |
| D2 | Discovery gets one 429 retry at Retry-After + 0.5 s, refused when the wait would pass its call deadline | `connections.py` `DISCOVERY_OVERRIDES`, `model.py` |
| D3 | Discovery's judgment input carries `record_facts` for every person in the pool (about 1.7k chars for 10 people), with a note that unrecognized items rule out `already_recognized` and `no_hidden_work` unless the evidence says otherwise | `discovery.py` |

**Not applied.** A shared token-per-minute budget across agents and runs, the root fix for 429s.

**Advice for Live testing.** Leave 30-60 s between questions, so the per-minute window empties.

**Tests.** 13 modules, 230 tests, OK. One validation test was updated, because interval 0 with retries is now
valid. Not verified in Live.

## 10. Live round 7 and fixes (2026-11-29, branch `live-round6-fixes`)

Round 7 ran 11 Live questions from 05:59 to 06:29 local, on commit `35bd974`.

| Area | Result |
|---|---|
| Overall | 10 runs complete |
| Heatmap | Both runs show 31 teams with the right x label, in about 51 s |
| Numbers | Match ground truth in every run |
| Discovery | Answered in all 11 runs; no 429 hit it |
| Charts | Three runs lost a requested chart or series without a warning (see below) |

The three chart losses:
- **`860eaa`.** The hours chart was missing. ZeroSugar flagged it, and `chart_omission_dropped` removed the flag.
- **`830bf9`.** One chart mixed counts and a percent, with unit "Count or percent".
- **`712410`.** The team-average line was missing, and `chart_layout_issue_dropped` removed the flag.

One run (`c3cdef`) was partial on `workflow_call_limit`. Cherry had received Lime's decline prose instead of the
code's "one query per unit", and spent two repair rounds on it.

**Discovery check corrected.** The model's team-run rejections of Amira and Maya were correct under its own rules:
- All their cross-team work was under a formal work request.
- The partner praise had been shared with the manager.

The code check (`disputed_rejections`) and the D3 note judged "hidden" only by a missing recognition event. That
forced a false retry in every team run.

Code now uses the judgment rule. A contribution is hidden when:
- it has no recognition event, **and**
- it was either not formally requested, or its partner praise was not shared.

`record_facts` reports `hidden_items` instead of `unrecognized_items`. The replay of the logged pools gives 0
disputes, including Jonah, whose Q2 work was all formally requested.

**Applied:**

| # | Change | Files |
|---|---|---|
| 1 | When Lime declines after a code rejection, Cherry gets the code's ChartError text and owner on every repair path. Lime stores the message and owner in `rejected_attempts` | `original.py` `plan_chart`, `lime.py` |
| 2 | With a chart delivered, a review item saying a requested measure, series or comparison is absent is kept as a correction owned by Cherry. Layout complaints, and missing-chart items when no chart exists, are still dropped. A layout-word regex is marked `shortcut:` | `zero_sugar.py` |
| 3 | A chart whose `unit` or `y_label` names more than one unit kind (for example "Count or percent") is rejected, owner Cherry. Checked against every unit string in past artifacts | `lime.py` `unit_kinds` |
| 4 | Discovery's hidden-work rule, as above. The UI line reads "{h} the manager may not see", with a fallback for old artifacts | `discovery_checks.py`, `discovery.py`, UI `DiscoverySection.tsx`, `api.ts` |

**Tests.** 13 modules, 271 tests, OK. The frontend build passes. Not verified in Live.

**Open point.** Discovery's Jonah finding (`CON059438`, Order Fulfillment, praise shared) is formally requested
work with shared praise, which its own rules say not to report. `check_finding` does not enforce that rule.

## 11. Live round 8 (on `ca24431`) and fixes (commit `01d31cd`) (2026-11-29)

Round 8 ran 8 questions from 07:59 to 08:12 local, on commit `ca24431` (8 execution logs in that window; the fixes below became commit `01d31cd`). Two Sonnet agents analysed the runs.

- **Jonah.** Discovery said "no findings" in all 4 Jonah runs. The §10 rule counted only formal contributions, and
  Jonah's planted hidden work is informal (threads with Customer Renewals). So `hidden_items` was 0 for everyone, and
  the model read 0 as "already recognized".
- **Team runs.** Luca and Zoe were found; Jonah was not.
- **Heatmaps.** Both ended partial. ZeroSugar flagged the valid mapping "y = Value, series = Month" on every draft
  until the draft limit.

**Applied:**
- `hidden_items` also counts informal cross-team units (threads, blockers, incidents), judged with the same rule.
- FACTS_NOTE says 0 is not proof of recognition.
- The team lead count is labelled `work_items`, not `hidden_items`.
- The UI line adds contributions and help threads.
- ZeroSugar is told how a heatmap spec reads.

Replay on M14 Q2: Jonah 4, Luca 1, Zoe 1, the decoy E1254 0; 18 of 35 people above 0.

## 12. Live round 9 and the A/B/C design rule (2026-11-29)

Round 9 ran 10 questions from 19:44 to 20:09 local, on commit `01d31cd`.

| Area | Result |
|---|---|
| Heatmap | 2 of 2 complete: 84 cells, sum 174, 45-50 s. No ZeroSugar mapping item |
| Bubble | Complete, 31 teams |
| Numbers | Correct in 9 of 10 runs. In run `200855_5496e4` (log `20261130_010855_0269cffe86de`) the line chart used team-average denominators 29/30/27 (values 1.862 / 2.167 / 2.037) instead of 35 |
| Discovery, Jonah runs | 7 runs. Jonah has a finding in 5 (`194826`, `195331`, `195931`, `200350`, `200855`), but `200855` ended Discovery status `partial`; 4 ended with status `findings`. Only 1 had all expected actions |
| Discovery, team runs | Luca and Zoe in 3 of 3, Cameron in 2 of 3, Jonah in none; the decoy never |

**Run counts.** Questions launched in the UI per round (rounds 5-9): 8, 13, 11, 8, 10. Runs with an execution log, counted by the logs in each round's time window: 8, 12, 11, 8, 10 (round 6 has one UI question without a log). The auditor counted 7 for round 8; I count 8.

**Line chart, run `200855` (M1 of the auditor).** The team average was not solved in every run. SQL1 had 35 (1.543 / 1.857 / 1.571), but Lime chose SQL2, which divides by the active people of each month. The run still ended `complete`. Cause: F6 is a prompt instruction, not a code check, and Lime had no roster size. **Applied 2026-11-30 (B):** Lime's facts block carries `roster_size` and, per source whose Denominator differs from it, a note such as "Denominator 27/29/30; roster in scope 35. An average per person over the roster divides by 35." Nothing is rejected; Lime chooses the source. No Live test yet. For demos, use the line charts of `194826`, `195526` or `200350` (denominator 35), not `200855`.

**Cost, input tokens only** (from the logs; waits are the 429 retries):

| Run | Calls | Input | 429 | 429 wait | Wall |
|---|---|---|---|---|---|
| Round 4 heatmap `032433` | 25 | 267,619 | 12 | 106.6 s | 204.8 s |
| Heatmap `194458` | 13 | 99,720 | 2 | 8.9 s | 45.1 s |
| Heatmap `195226` | 14 | 109,382 | 3 | 12.9 s | 50.4 s |
| Bubble `194606` | 16 | 111,129 | 2 | 41.1 s | 93.5 s |

The earlier "~259k" for the round 4 heatmap was wrong; the log says 267,619. The C1 wait is (Retry-After + 0.5) x (retry number): bubble `194606` retry 2 waited 35.0 s on a 17.0 s header; round 5 heatmap `092116` retry 3 waited 46.3 s on a 14.9 s header. Changed 2026-11-30 to a flat Retry-After + 0.5 s on every retry: in the logs, 1 of 66 retries after a header under 2 s got another 429, so no floor was added.

**Design rule set by the owner.** Code checks facts and format (A) or informs the model (B). It never forces,
blocks, drops or rewrites the model's judgment (C). Retries are deltas. Every mechanism and fix was labelled; C
mechanisms were removed or converted, including G1 (§8) and H3 (§9).

**Applied** (failure, then fix and type):
- **Discovery's first judgment rejected Jonah** despite 4 hidden units; it got counts only. Fix: per-person
  `hidden_units` (id, partner, record ids, why) in the judgment input (B).
- **The forced dispute retry** led the model to switch to an unchecked reason. Fix: removed; the dispute is recorded
  only (C removed).
- **The retry rewrote everything** and lost a valid finding. Withheld findings got no feedback. Fix: a delta repair
  in the existing retry slot. Only the failed findings are sent, each with its failed check and the relevant records.
  The model revises or withdraws, and code replaces only those (B).
- **Lime declined every chart before trying** (80 cells counted, 84 real, limit 100). Fix: G1 removed; Lime gets
  code-computed rows, columns, distinct counts and limits (C to B).
- **One invalid chart dropped a valid one.** Fix: per-chart validation; valid charts publish and failed ones reach
  their owner (A+B).
- **Counts and hours were mixed in one column.** Fix: "one query per unit" for Cherry; the error lists each series
  with its unit (B).
- **The requested hours chart was never built.** Lime's reason was lost and old evidence was reused. Fix: the reason
  is kept; no reuse while a requested chart is open; the repair note says what was reused (A+B).
- **The reviewer repeated the same item.** Fix: the item carries its raise count and what changed since the last
  draft (B).
- **Other C mechanisms removed or converted:**
  - H3 block, now a note.
  - `chart_unfixable` stop, now a note.
  - ZeroSugar regex drops and the owner reassignment.
  - CHART_RULE prohibitions, rewritten as facts.

**Tests.** From `Agent_Echo/tests`: `PYTHONPATH=.. ../.venv/Scripts/python.exe -m unittest test_discovery_phase3 test_discovery_phase4 test_discovery_phase6 test_ui_live_story test_visuals_rag test_workflow_scenarios test_cherry_chart_rules test_sentiment_workflow_repairs test_zero_sugar_charts test_agent_contracts test_discovery_t65_runners`. Result: 237 tests, 235 pass. The 2 failures are in `test_agent_contracts` (`ZeroSugarContractTests`) and expect the old reviewer note text; not updated. Two small fixes came first: `getattr` in `repair_round` (`original.py`) and an expectation in `test_discovery_phase4`. Not verified in Live. Details for the auditor:
[AUDIT_CHANGES_SINCE_TOKEN_AUDIT_2026-11-29.md](AUDIT_CHANGES_SINCE_TOKEN_AUDIT_2026-11-29.md).

## 13. Live round 10 (on `e1acfc3`) and root-cause fixes (2026-11-30)

Round 10 ran 15 questions from 09:24 to 11:05 local. No team question ("Who on my team helped...") was run.

| Area | Result |
|---|---|
| Numbers | Correct in every run; the team average used 35 everywhere (1.543 / 1.857 / 1.571) |
| Bubble | Complete and correct |
| 429 wait | Header + 0.5 s on every retry; no run failed on a 429 |
| Heatmap | 1 of 5 complete, and that one merged teams into 11 + "Other". Lime declined "31 series > 12"; Cherry then cut to 12 partner teams |
| Jonah bar | 2 of 4 complete. Cherry mixed contributions and hours in one Value column in 3 of 4 runs |
| Discovery, Jonah subject | Jonah found in 4 of 9 runs; on identical input, 1 of 4 bar runs found him, the other 3 said `workload_only` in ~37 output tokens |

**Root causes** (4 analysis agents, then a challenge round on every proposal):
- **No reasoning.** All 606 model calls had `reasoning_tokens` 0. Logs up to 2026-11-13 had reasoning (another provider). `ModelRegistry.get` passed `reasoning_effort` only on the Chat path, never to `ResponsesModel`. Every agent decided in one pass.
- **Heatmap.** Lime compared the raw 31 partner teams with the 12-series limit. Code would have put the 31 on x (limit 36) and accepted 84 cells. G1 had hidden this by forcing a submission; its removal in round 9 exposed it. The limit 12 was a literal in 3 places, and Cherry's prompt said "aggregate if larger" (48 rows) with no heatmap exception.
- **Coordination.** The round 9 reuse guard covered one of two paths: `same_evidence_same_failure` still returned a stored Lime decline without calling Lime. Code also stopped the run on a specialist decline with drafts left (`3bb392`, after ZeroSugar had accepted the findings), skipped Original's turn on chart-only repairs, routed owners and wrote instructions to Cherry.
- **Mixed units.** Cherry followed Original's task ("a single bar chart ... Category, Group_Label, Value ... UNION ALL"). Original copied the code-appended `CHART_SHAPES` text and the "one query per chart" correction; Cherry's prompt had both "one query per chart" and "one query per unit".
- **Discovery.** Besides reasoning: the item cap kept one record per thread and spent slots on empty rows; `hidden_units` and `record_facts` were counted from the capped items (team mode told the model a wrong count); partner messages in the person's threads (the request and the impact reply) never reached the model; `workload_only` was chosen at 0 weeks above range. No ids are hardcoded, but earlier fixes were each checked on Jonah in one run.

**Applied** (type):
- Reasoning `low` on the Responses path for Discovery (max output 6000), Original and Lime (5000) through `AGENT_OVERRIDES` in `connections.py`; a provider rejection of `reasoning` raises a clear `ConfigurationError`, with no silent fallback. Cherry and ZeroSugar are unchanged (TPM).
- One `heatmap_fit` helper (orientation and limits) used by both `validate_visuals` and `source_facts`; each two-category source shows "x = Partner_Team (31), series = Month (3), 84 cells, fits". The limit sentences left Lime's prompt; `HEATMAP_SERIES` replaces the literal 12. Cherry: "a heatmap is one row per cell, up to 100 rows; do not drop or merge categories" (B).
- Removed C paths in `original.py`: the `same_evidence_same_failure` reuse, the `requested_specialist_declined` stop, the `chart_only_repair` skip, owner routing by reason code, the "Re-query ..." instruction, `CHART_SHAPES` / `chart_data_task`, and the per-round delegation narrowing. Code still runs Lime when evidence changed or a chart correction is open. Original gets CHART FACTS: Lime's outcome and reason, the validator message, the owner Lime or the validator named, "same result on identical rows in draft N", "Cherry was not asked in the last round". The declined-call cache now tells Original it is the stored result. Stops: draft limit, budget reserve, missing reviewer explanation, clarification (B).
- Cherry: one rule, "one execute_sql query per unit ... X_Label, Group_Label, Value of a single unit"; the roster denominator and histogram rules moved from the deleted code text into Cherry's prompt; `ask_cherry` says "name each measure with its unit; Cherry shapes the result rows" (B).
- Discovery: units and facts are counted from all period records; whole units (up to 4 records, 10 units, recognized and hidden alike) are reserved before other items; empty rows no longer compete; thread units include the partners' in-period messages as context (masked like all evidence, never counted as the person's records); `units_not_shown` per person; a plain hidden definition; `workload_only` needs weeks above range > 0. Team payload +2.6% (53,588 to 54,972 chars) (A+B).
- ZeroSugar: the repeat note drops "since the last draft" when there was no earlier draft.

**Tests.** Touched modules only: `test_cherry_chart_rules test_workflow_scenarios test_agent_contracts test_discovery_t65_runners test_zero_sugar_charts test_visuals_rag test_request_pacing test_provider_connections` (196 OK) and `test_discovery_units test_discovery_phase3 test_discovery_phase4 test_discovery_judgment_items test_discovery_prefilter test_discovery_phase6` (79 OK).

**What only Live shows.** Whether Azure accepts `reasoning.effort` on this deployment, the TPM and latency cost of reasoning, whether Lime follows the `heatmap` fit entry, whether Original re-asks Cherry from facts alone, and the Discovery find rate over repeats (Luca and Zoe have one unit each; a "not hidden" judgment for them can be legitimate). Suggested check: 5 repeats per subject.

## 14. Live round 11 (on `8b555ea`), metrics and the chart redesign (2026-11-30)

Round 11 ran 10 questions from 15:21 to 17:21 local. Both rounds were measured with one script (same definitions; `request_cost` events as calls, `provider_usage` tokens, `request_rate_limit_retry` waits):

| Metric | Round 10 (`e1acfc3`, 15 runs, no reasoning) | Round 11 (`8b555ea`, 10 runs, reasoning) |
|---|---|---|
| Complete | 9/15 (60%) | 2/10 (20%) |
| Requested charts delivered | 11/14 (79%) | 3/10 (30%) |
| Runs ending at the 4-draft limit | 3 | 8 |
| Lime declines | 15 | 28 |
| Wall time mean / median | 114 / 105 s | 124 / 122 s |
| Calls per run | 20.2 | 21.8 |
| Cherry calls (total) | 80 | 24 |
| Input / output / reasoning tokens per run | 137k / 5.7k / 0 | 139k / 9.5k / 2.8k |
| 429 retries (wait) | 26 (189 s) | 16 (73 s) |
| Jonah found, person subject / team | 3/8, 6/7 | 4/4, 4/6 |

Numbers were correct in every run (denominator 35). Azure accepted `reasoning.effort`; no call hit its output cap.

**Why charts got worse.** `8b555ea` set a Lime decline's owner to "Lime" while REPAIR_NOTE said "delegate it if its owner is Cherry or Vanilla". Original re-asked Cherry in 0 of 21 repair rounds (8 of 9 runs before), Lime declined the same rows each draft and 8 of 10 runs hit the draft limit. The old mapping (insufficient_evidence -> Cherry) read a code Lime itself declared; calling it C was a mistake.

**Census of 33 chart runs (rounds 9-11): 11 failed.** In 10 of the 11 the needed rows were already inside a Cherry source: 5 needed a row filter or a split by label (total rows mixed with monthly cells; counts and hours in one Value column), 2 a pivot or unpivot (bubble in long rows; one wide `run_metric` row), 3 were valid and Lime misjudged them; 1 was truncated at 100 rows. Lime could only chart a source "exactly as returned", so every fix had been a new prompt rule for Cherry or Original.

**Applied** (type):
- **Lime prep (A: code executes what Lime declared).** A chart spec may carry up to 4 ops: `where` (in / not_in), `pivot`, `unpivot`, `select`, `sort`. `apply_prep` (chart_export.py) runs them before validation and before export, so the exported rows are the validated rows. Every existing check runs on the post-prep rows; row caps apply after prep. Facts list each text column's values and unit kind. The prompt: "before declining, fix the rows with prep".
- **Truncation (A).** SQL results over 100 rows also carry `chart_rows` (up to 300) and `truncated_chart`; only Lime reads them. Cherry's and Original's prompts strip them, so their tokens do not change.
- **Coordination (B).** A decline may carry `data_needed` (what rows Cherry must supply). Code copies it: the correction owner becomes Cherry and the note says "Lime says it needs from Cherry: ...". REPAIR_NOTE: "delegate it if the data it needs comes from Cherry or Vanilla". CHART FACTS add the last ask_cherry text and drafts remaining; the repeat fact keys on reason_code.
- **Cherry (B).** Always long rows (X_Label, Group_Label naming the group or measure with its unit, Value). Removed: one query per unit, never pivot, totals in a separate query, the shapes list. Kept: roster denominator, NULL only in denominators, time grain, caps, heatmap rows, histogram bins.

**Tests.** `test_chart_prep test_visuals_rag test_cherry_chart_rules test_workflow_scenarios test_agent_contracts test_agents test_zero_sugar_charts test_discovery_t65_runners test_request_pacing`: 204 OK.

**Expected.** Case by case on the 33 runs, 2-3 would still fail (6-9%): the >300-row source and one or two Lime misjudgments. Not Live-tested.

## 15. Round 12 (2026-11-30)

Round 12 (16 runs, M14) against round 11 (10 runs), measured with the same script:

| Metric | Round 11 (10 runs) | Round 12 (16 runs) |
|---|---|---|
| Complete | 20% | 75% |
| Requested charts delivered | 30% | 86% |
| Runs ending at the draft limit | 8/10 | 4/16 |
| Wall time mean | 124 s | 87 s |
| Calls per run | 21.8 | 16.3 |
| Output tokens per run | 9.5k | 6.7k |
| 429 retries (wait) | 16 (73 s) | 27 (124 s) |

The headline hides a gap: "delivered" counts a chart that reached the screen, and the correct chart was visible to the user in 9 of 14 chart runs; 5 failed (36%).

**Findings.**
1. **Bubble charts (3 of 3) rendered empty.** The data, Lime's spec (pivot prep) and the server SVG were right, but the web (`Charts.tsx`) and the CSV/Tableau export (`app.py` `chart_table`) drew the raw, un-prepped rows.
2. **Heatmaps: 2 of 3 correct** (31x3, 84 cells, sum 174) but they ended at the draft limit. ZeroSugar repeatedly misread y (the cell color) as an axis because it only saw label metadata, and Original reworded the text instead of disputing it.
3. **Jonah monthly line: 1 of 4 failed.** ZeroSugar, Original and Lime believed `FROM employees` was the whole company; the table holds only the manager's team of 35.
4. **Recognition: 1 of 2 failed.** On re-ask, Cherry resubmitted the same facts without SQL because the injected note said "Do not repeat a prepared calculation".
5. **ZeroSugar support call** omitted findings in about half the drafts, which cost an extra `finding_missing` call (about 6 s, about 3k tokens).

**Discovery did not fail.** Luca 9/9 and Zoe 9/9 team runs; Jonah 7/7 person runs and 5/9 team runs (all 4 misses are the selection step: 5 model slots for about 7 single-signal candidates; judgment finds him 100% when he is in the pool); Cameron 7/9; decoy E1254 never reported; about 3 doubtful of about 30 reported (E1148, E0301, E1183 borderline). The Discovery selection change is NOT applied (user decision pending).

**Applied** (type; uncommitted at the time of writing):
- **(1, A)** The web and the exports draw the post-prep rows Lime validated: `chart_export.drawn_rows`; the backend attaches them to the chart specs served to the UI and `chart_table` uses them. Needs a server restart.
- **(2, B)** `chart_export.drawn_facts`: a code-computed line of what each chart draws (roles, counts, sum), shown to ZeroSugar's inventory and to Original when a Lime-owned correction is open and the chart is unchanged since a previous draft.
- **(3, B)** A scope fact sentence for ZeroSugar, Original and Lime. In Lime's prompt: "Every SQL table is already restricted to the manager's authorized team: the employees table holds only that team, so a roster, count or average built from it covers the team, never the whole company."
- **(4, B+A)** Cherry's prepared-evidence note is reworded as reference (run SQL for a missing shape or measure), and Original is told as a fact when Cherry returns no new evidence.
- **(5, A)** ZeroSugar's support schema requires an assertion for every finding at schema level.

**Expected.** 0 to 2 of 14 chart failures; residual risk: the reviewer still misreading heatmaps. Not Live-tested.

## 16. Round 13 (on `5caf40b`, 2026-11-30)

Round 13 (16 runs, M14: 11 Jonah questions, 5 team questions) against round 12, same script:

| Metric | Round 12 (16 runs) | Round 13 (16 runs) |
|---|---|---|
| Complete | 75% | 81% |
| Requested charts delivered | 86% | 85% |
| Wall time mean | 87 s | 81 s |
| Calls per run | 16.3 | 15.3 |
| Output tokens per run | 6.7k | 6.2k |
| 429 retries (wait) | 27 (124 s) | 12 (96 s) |

Requested-chart runs with no chart or wrong values: 3 of 13 (23%, was 36%); counting charts that rendered badly: 5 of 13. The 5caf40b fixes held: 0 `finding_missing` re-calls, Azure accepted the keyed support schema, and `no_new_evidence`, the scope fact and the drawn line reached the prompts.

**Findings.**
1. **The run that "never finished"** (bubble, 226 s) ended partial at the call budget: the validator rejected a correct bubble 6 times because its `unit` named several units (a bubble has x, y and size units), plus 90 s of 429 waits.
2. **A series column named `metric`** was rejected even when both labels were counts (Jonah contributions vs team average contributions per person): a code false positive Lime could not fix with prep.
3. **Lime declined 4 times** saying a person's total and a team average per person are different units; three sibling runs drew the same data.
4. **Jonah bar:** Cherry's team average included own-team work (5.74 instead of 4.97); ZeroSugar accepted it.
5. **Display:** heatmaps put 31 teams as narrow truncated columns with raw ISO months; tooltips showed "(n=null)" and unrounded values; bubbles had no axis titles; long bar labels overlapped.
6. **Discovery "shows one person / only Jonah":** the Brief card shows every finding (5, 5, 3, 2 and 3 in the team runs). The Home notice showed only the newest run with findings, a Jonah question, and a Jonah question reviews only Jonah by design.

**Discovery did not fail.** Team runs: Luca 5/5, Zoe 5/5, Jonah 2/5 (both misses at selection again; 7 of 14 over two rounds), Cameron 3/5, decoy never, 3 doubtful of 18. Person runs: Jonah 11/11.

**Applied** (uncommitted at the time of writing):
- **(1, A)** Scatter and bubble specs skip the multi-unit check on `unit` (y_label is still checked).
- **(2, A)** A measure-named column fails only when its labels do not share one recognised unit kind.
- **(3, B)** Lime: "One person's own total and a team average per person are the same unit."
- **(4, B)** Cherry and ZeroSugar: a comparison baseline uses the same filters as the measure it is compared with.
- **(5, A, display)** Heatmap: the dimension with more values goes on rows, short month labels, a muted "-" for a missing cell.
- **(6, A, display)** Rounded tooltips, n shown only when it is a number, bubble axis titles, angled long bar labels with room on the left.
- **(7, A, display)** The Home notice uses the newest team-question run and names its question; a person question shows "Discovery reviewed only <name> because your question asks about this person".
- **(8, B)** The selection table gains `informal_threads_with_partner_reply` (read from message authors and times only). Round 13 also raised the model's team selection from 5 to 8; the user returned it to 5 after round 14 (§17). The offline demo fixture withdraws a finding a code check withholds.

**Expected.** 0 to 2 of 13 chart failures; fixes 3 and 4 depend on the models. Not Live-tested. Restart the server (backend changed) and reload the web.

## 17. Round 14 (2026-12-01, round-13 changes uncommitted)

Round 14 (14 runs, M14: 8 Jonah questions, 6 team questions) against round 13, same script:

| Metric | Round 13 (16 runs) | Round 14 (14 runs) |
|---|---|---|
| Complete | 81% | 93% |
| Requested charts delivered | 85% | 100% |
| Wall time mean | 81 s | 72 s |
| Calls per run | 15.3 | 14.1 |
| Output tokens per run | 6.2k | 5.7k |
| 429 wait per run | 6.0 s | 2.7 s |

**Findings.**
1. **Bubbles (2 of 2) "failed" for the user, but the data and the render are correct:** 31 points, sums 174 and 2026 h; `get_run?view=manager` returns the 31 drawn rows and the console draws them. They are hard to read: no team names on the points, a narrow size range with no key, a "(mixed)" unit in the subtitle, and in one run the axes in the reverse order of the question.
2. **Heatmaps (2 of 2) took 4 drafts and ended with a wrong label.** ZeroSugar read the inventory key `y_label` as a y axis in 4 of 5 reviews despite the rule and the drawn line; Lime then labelled the color legend "Month". Values were correct (31×3, sum 174).
3. **Proposal benefits** ("Expected benefit: ...") were rated insufficient_evidence in about 6 drafts across 5 runs, with flip-flops between drafts.
4. **A correct team average (4.97 / 57.89)** was flagged "without restricting Home_Team": the round-13 baseline sentence led ZeroSugar to check the roster instead of the work filter (about 40k tokens for one draft).
5. **Discovery did not fail and had its best round** with 8 model picks (pool 13): team runs Luca, Zoe and Jonah 6/6, Cameron 5/6, decoy never; Anya E1148 (5 runs) has a real informal config review with the partner's "thank you! the review went ahead", so she is a valid unplanted finding; 2 weak findings (E0301, E1183) in the no-period question. Discovery input about +24% (about 25k tokens per team run). Person runs: Jonah 8/8.

**Applied** (uncommitted at the time of writing):
- **(2, A)** Heatmap fields by role: ZeroSugar's inventory and support payload show `column_title`, `row_category` and `color_legend` instead of x_label/y_label (presentation only; the stored spec is unchanged), and Lime's chart schema describes each field by its heatmap role.
- **(3, B)** ZeroSugar: a proposed action's expected benefit, stated as expected or assumed, is an assumption, not an observed claim.
- **(4, B)** The baseline sentence (ZeroSugar, Cherry) now asks for the same work filters and says the roster is already the manager's team.
- **Discovery:** the user chose to keep the team selection at 5 (pool 10); the `informal_threads_with_partner_reply` column and the person-scope and Home-notice display stay.
- The offline demo fixture's extra repair call happens with the committed Discovery code too; the test now accepts it.

Not applied: bubble readability (labels, size key, axis order). Not Live-tested.

## 18. Round 15 (2026-12-01, rounds 13-14 changes uncommitted)

Round 15 (15 runs, M14: 5 Jonah questions, 10 team questions) against round 14, same script, split by question kind:

| Metric | R14 Jonah (8) | R15 Jonah (5) | R14 team (6) | R15 team (10) |
|---|---|---|---|---|
| Complete | 100% | 100% | 83% | 90% |
| Drafts per run | 1.62 | 1.00 | 2.50 | 1.80 |
| Wall time mean | 60 s | 37 s | 87 s | 93 s (median 69 s) |
| Calls per run | 12.4 | 9.8 | 16.3 | 13.9 |
| Input tokens per run | 55k | 38k | 131k | 100k |
| Output tokens per run | 4.2k | 2.8k | 7.6k | 7.1k |
| 429 retries (wait) | 0 | 0 | 11 (38 s) | 1 (5 s) |
| Requested charts delivered | 100% | 100% | 100% | 100% |

All runs: 93% complete (both rounds), drafts 2.00 → 1.53, input tokens 87k → 79k.

**Findings.**
1. **Heatmaps fixed:** 3 heatmaps in 1 draft each with the correct color legend; the round-14 role labels held.
2. **Bubbles:** the data is right (31 points, sums 174 and 2026 h), but the tooltip shows no team name and the chart has no point labels and a "(mixed)" unit. Not changed.
3. **Discovery timeout:** in run 20261201_215444 the judgment call waited 120 s with no provider answer (the same request took 21 s elsewhere) and was labelled `failed_budget`.
4. **Recognition (3-4 drafts):** ZeroSugar asked for one combined chart while Lime had split the charts by unit; it did not see Lime's reason. One run also summed 194 from overlapping categories.
5. **Discovery did not fail:** team runs found Jonah 9/10 with 5 model picks; person runs 5/5.

**Applied** (committed with rounds 13-14):
- **(3, A)** Discovery's provider limit per attempt falls from 120 s to 45 s (judgment calls take 15-25 s live); a timed-out attempt is retried once if time and calls remain, and a second timeout ends as `failed_provider`, not `failed_budget`. The budget refund is unchanged.
- **(4, B)** ZeroSugar's visible inventory carries Lime's `chart_reason` when charts are shown, and the chart rule asks it to judge whether those charts together show what the question asked rather than asking for a different layout.

Not applied: bubble readability and raw underscore labels. Not Live-tested.

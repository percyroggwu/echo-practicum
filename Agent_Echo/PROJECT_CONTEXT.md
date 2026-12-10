# Echo: current project context

**Setup status, 2026-12-02.** (1) The GW Azure endpoint, deployment and key are set in one file, `Agent_Echo/.env` (`GW_AZURE_ENDPOINT`, `GW_AZURE_DEPLOYMENT`, `GW_AZURE_OPENAI_KEY`); `connections.json` reads them and holds all other settings, and `connections.private.json` is optional and replaces it entirely. (2) `files_update/OP_work_requests.csv` is no longer in Git LFS: Git holds `OP_work_requests.csv.gz` and `import_data.py` unpacks it. (3) The UI server uses the Discovery database by default. The root README section "Important: how to run Echo" is the single setup guide for Windows and macOS.

Dated entries before 2026-11-15 were removed from the repository on 2026-12-02 to keep this file current; they remain in git history.

**Agent rename, 2026-12-01.** After the professor's 2026-11-18 feedback (Drafts/meeting_nov18.txt), the soft-drink code names became role names: Original -> Orchestrator, Cherry -> Data Builder, Vanilla -> Text Builder, Lime -> Visualizer, ZeroSugar -> Verifier (Discovery unchanged). Code, config and file names follow the role (`agents/orchestrator.py`, `data_builder.py`, `text_builder.py`, `visualizer.py`, `verifier.py`; `ask_data_builder`, `ask_text_builder`, `reviewed_by_verifier`). Dated sections, run tables and reports below keep the old names.

## Home office view (UI), 2026-12-02

Branch `home-office-3d`: Home opens on a 3D office floor (three.js; `Echo_UI/frontend/src/manager/OfficeHome.tsx`
and `office3d.ts`) built only from existing Home data (`/updates` visibility and recognition list, `/partners`,
the Ping's Discovery findings). The sign-in step uses the opening green with a white card. Frontend-only; no
API, agent or data contract changed. Checked by `npm run build` and `node --test tests/question-start.test.cjs`
(6 pass) and by screenshots with fixture data; not yet reviewed against live backend data. Details:
[Echo_UI/README.md](../Echo_UI/README.md#features).

Action Center redesign (same date, branch `action-center-look`): new look matching Home (top bar, olive banner,
postcards for people to thank, illustrated "What you can do"); frontend-only, same actions and tools. Also carries
the office polish (lighting, thinner threads) in `office3d.ts`, and the Ask Echo start page in the same look (all suggestions as
chips, six-agent E, meeting briefs and Recent). Checked by `npm run build`, the 6 question-start checks and fixture screenshots.

Room finder in 3D (2026-12-09, branch `room-3d`): the room finder and the scheduler's Location step show the office
as 3D toy rooms with a hover preview and click-to-choose; frontend-only, same rooms, availability and booking.
Checked by `npm run build` and browser runs of the full scheduler flow and the standalone booking with fixture data
(desktop and 390 px); see [Echo_UI/README.md](../Echo_UI/README.md#features).

Venue step in 3D (2026-12-09, same branch): the event planner's venue step shows the streets around the office as a
tilted 3D map with toy restaurants at their checked addresses, a hover preview, a linked side list and a walking
route; frontend-only, same venues and filters. Checked by `npm run build` and browser runs of the planner (event
details to the chosen venue) at 1440, 1920 and 390 px with fixture data.

## Rename branch: live check and chart-correction loop fix, 2026-12-01

Branch `rename-agents`, cut from `live-round6-fixes` at `4b32232`. Not pushed: the user pushes and opens the PR.
Commits: `8fc90d0` the rename above; `bbc232a` the chart-loop fix below.

**Rename verification.** Offline: the full suite ran 658 tests; the 5 failures the rename caused were fixed (two
expectations now read role ids such as `DataBuilder`; the gold loader mapped old role ids in saved reports and its cases were regenerated, names only; the gold tooling was removed on 2026-12-02). 7 failures remain and fail identically on
`4b32232`: `test_discovery_phase2_boundaries` (1), `test_release_boundaries` (1, `discovery_view` undefined in
`Echo_UI/backend/app.py`), `test_sentiment_workflow_repairs` (1), `test_ui_scope_clarification` (3), `test_workflow` (1).
Frontend build passes. The local `connections.private.json` agent keys were renamed (all null).
Live: 7 UI runs, 2026-12-01 22:48-23:11 local (`Echo_UI/runs/20261201_2248*`-`20261201_231107_cc71d3`), reviewed by two
read-only agents against the 15 Round 15 runs (16:51-17:22). No old names in logs or manager text; `ask_data_builder`
succeeded in every run; Verifier reviewed every run; no tool or role errors; no 429 waits. 4 runs complete in 1 draft
(52-90 s), 3 partial at 4 drafts (155-278 s, content corrections, none about names). Same-question runs with the same
calls and tokens took about 1.3-1.8x longer per call than Round 15 (bar 43 -> 52/75 s, heatmap 41 -> 53 s); inferred to
be provider latency, not confirmed. A same-hour A/B of both branches was not run.

**Chart-correction loop (`bbc232a`).** Run `20261201_231107_cc71d3` (Jonah monthly line vs team average per person) used
4 drafts: in draft 1 Verifier asked for "separate axes or clearer unit labeling", which the chart spec cannot draw (one
`y`, `unit`, `y_label`; one axis in `chart_export.py`); Visualizer's rule says a person's total and a team average per
person share one axis, so it re-planned the same chart with new labels three times. The old unchanged-chart check compared
the whole spec, so label edits hid the repeat, and its note went only to Orchestrator. The same chart was accepted in 1
draft in Round 15 run `20261201_165812_74ac2d` (Verifier judgment variance; the rename played no role).
- [verifier.py](agents/verifier.py) `CHART_RULE`: one sentence stating a line or bar chart has one y axis, how units can
  be shown (series labels, y-axis label, title, separate charts) and that a second axis is not available.
- [visualizer.py](agents/visualizer.py): one sentence listing its options when feedback objects to units on a shared axis
  (labels, separate charts via `prep` where/in, or keep the plan and say why). The shared-axis rule is unchanged.
- [orchestrator.py](agents/orchestrator.py) `plan_chart`: the unchanged check ignores `title`, `x_label`, `y_label`;
  `code_facts` ("Chart plan unchanged since draft N except labels" and, per open Visualizer correction, the number of
  consecutive reviews it stayed open) go to Visualizer's feedback and to `visualization.code_facts`, which Verifier reads.
  Facts only: nothing is skipped or decided by code; the manager projection does not show them.
- Tests: 122 in the 5 touched modules pass (one new scenario test, two new `CHART_RULE` assertions). Not live-verified:
  rerun the same line-chart question and check it resolves in fewer than 4 drafts.

## Chart pipeline (Data Builder and Visualizer), 2026-11-25

Branch `chart-pipeline`, cut from `main` at `24920c4` (PR #12 merge; `main` already holds PRs #9-#12). Not pushed:
the user runs one Live round first, then pushes and opens the PR. Commits: `774cfef` charts export on the
result's (narrowed) scope; `4c5298c` a per-case Data Builder pattern (one row per group), superseded and deleted by
`a422a2a`, the general fix below. Run outputs stay local.

**Why.** UI Live run 2026-11-18 23:19 UTC (`Echo_UI/runs/20261118_181917_7bdbf4`, log
`reports/logs/20261118_231918_65f866924653.jsonl`) asked for a monthly line graph. Data Builder mixed monthly rows with
NULL-month totals in one result (and used `YYYY-MM`, which Visualizer then rejected); Visualizer put a sentence in `denominator`
and resubmitted the same spec 8 times against a generic `visual_columns` error; each repair draft re-ran Visualizer on
unchanged evidence and routed the fix to Orchestrator only; the run hit the 32-call limit mid-review (partial).
Earlier runs (17:40, 17:45 local) failed on one wide row (`Jonah_*`, `Team_*`). The UI showed the presenter's
WorkJourney bars, which read as the requested chart. Five read-only researcher reports led to the plan below.

**What changed (`a422a2a`), for any chart kind.**
- **One contract.** [chart_export.py](agents/chart_export.py) holds `KINDS` (`bar` 18, `line` 24 x values),
  `LINE_X`, `MAX_ROWS` 48, `MAX_SERIES` 6 and `time_key`. Visualizer validates with them; Data Builder's prompt is built from
  them. Line x accepts `YYYY-MM-DD`, `YYYY-MM` and `YYYY-Qn`, sorted by date; an unknown kind raises.
- **Data Builder** ([data_builder.py](agents/data_builder.py) `CHART_DATA_RULES`): one long-format query per chart, totals in a
  separate query, no NULL x or group, first-of-month dates, denominators beside averages, histograms binned in
  SQL, scatter/bubble declared unsupported. Orchestrator adds `chart_requested` to Data Builder's context when Visualizer is planned.
- **Visualizer** ([visualizer.py](agents/visualizer.py)): the validator collects every row problem into one `ChartError` naming
  fields, columns, counts and row indices (never row or submitted values) with an owner: `DataBuilder` for data shape,
  `Visualizer` for the spec. An identical failed resubmission ends the plan with `ChartPlanError`. Histograms are bars
  over Data Builder's bins; other kinds are declined with the nearest bar or line offered.
- **Orchestrator** ([orchestrator.py](agents/orchestrator.py)): chart failures are memoised per evidence fingerprint (Visualizer is
  not re-run on the same rows), the chart correction goes to the error's owner, and the repair loop stops on
  `chart_unfixable` or `budget_reserve` (fewer than `REVIEW_RESERVE_CALLS` = 8 model calls left). The reason reads
  "Requested chart could not be built: ..."; `visualization.requested` records whether the question asked for one.
  The log event `chart_planning_failed` keeps only the error category and owner.
- **Run and UI.** `run_agent.py` keeps the artifact when chart export fails. `Echo_UI/backend/app.py` passes
  `requested`; Brief and AnswerBubble show an amber "Requested chart could not be built" note in the chart slot
  (WorkJourney stays beside it); the run chart sorts line x and names unsupported kinds. Restart the server.
- **Deferred.** A Visualizer row filter (only if Data Builder still mixes row types) and Verifier's repeated
  `finding_missing` (one call per draft). Stacked bars, scatter/bubble and the multi-chart UI came in the second fix below.
- **Tests.** 120 tests in the 7 touched files pass (about 18 new; one budget test now expects the review reserve
  to stop the loop instead of `workflow_call_limit`); frontend build passes. No full suite (user decision), no
  browser check. Commands: [TESTING_AND_RAG.md](TESTING_AND_RAG.md#chart-pipeline-checks).
- **Expected cost.** About +130 tokens per Data Builder call and +170 per Visualizer call (prompt text); far fewer calls when
  a chart fails (the incident spent 12 Visualizer calls and about 20 of 32 calls on repeats). An estimate, not measured.

### UI Live round, 2026-11-28 (7 runs on `a422a2a` + PR #14 merge `d9530c3`)

Logs `reports/logs/20261128_21*.jsonl`; UI runs `Echo_UI/runs/20261128_16*`. Reviewed by three read-only agents.

| Run (local) | Type | Status | Chart | Wall s | Calls used/32 | Tokens | Lime calls | Drafts |
|---|---|---|---|---|---|---|---|---|
| 16:09 | line | partial | 2 valid charts discarded | 86 | 18 | 105k | 2 | 4 |
| 16:11 | line | partial | none | 111 | 25 | 160k | 7 | 4 |
| 16:25 | line | complete | 1 line | 99 | 16 | 101k | 2 | 2 |
| 16:14 | bar | complete | 1 bar | 57 | 11 | 62k | 2 | 1 |
| 16:21 | bar | complete | 2 bars | 37 | 11 | 69k | 2 | 1 |
| 16:24 | histogram | complete | none (dropped as optional) | 37 | 12 | 87k | 2 | 2 |
| 16:41 | bubble | partial | none (Lime declined) | 112 | 18 | 162k | 1 | 4 |
| ref 11-18 23:19 | line, pre-fix | partial | none | 232 | 32 | 239k | 12 | 4 |

No run reached the call limit; reasoning tokens 0; Discovery refunds match its calls. Bar numbers check out
(Jonah 8 / 117 h; team 4.97 / 57.9 per person over 35 people). Causes found:
- Lime rejected NULL denominators (a rule kept from before `a422a2a`), with a contradicting rate rule: every
  first Lime attempt failed on it, and 16:11 could not pass at all.
- `charts=[]` on a requested chart counted as success (16:11, histogram), so memo, routing and stops never ran.
- A decline carried no reason ("no detail") and read as "An execution error interrupted the analysis".
- `incomplete()` replaced the reviewed visualization, dropping valid charts and `requested` (no amber note).
- ZeroSugar's completeness phase hard-codes owner Original for every omission, so "chart missing" went to Original
  each draft and it demanded one merged chart (16:09); stops required targets of only Lime/Cherry.
- `CHART_REQUEST` missed "histogram"; Cherry used wide or per-group columns and a prepared metric instead of bins;
  `Group` as an alias and ORDER BY over UNION cost SQL calls; the UI showed only the first chart.

### Second chart fix, 2026-11-28 (uncommitted at time of writing)

User decisions: Lime supports more chart kinds; several distinct charts are shown; ZeroSugar never asks to merge,
split, change or add charts, only flags a chart whose metric is absent from the evidence, mislabeled or repeated.
- **Kinds.** `KINDS`: bar, line, histogram, stacked_bar, scatter, bubble (new nullable `size` field; old specs
  without it still validate), pie, heatmap; per-kind validation and SVG drawing in
  [chart_export.py](agents/chart_export.py) and [visualizer.py](agents/visualizer.py). `CHART_REQUEST` moved to chart_export
  and matches the new kinds.
- **Lime.** NULL denominator allowed (non-null must be finite, >= 0, not 0 with y); a requested chart cannot
  return `charts=[]` (chart or decline: `out_of_role` unsupported, `insufficient_evidence` data); duplicate or
  axis-swapped charts rejected; up to 3 distinct charts; same-unit series in one chart.
- **Original.** A decline carries its reason and owner (Cherry for `insufficient_evidence`/`missing_input`);
  `explain_failure` has `task_declined`; partial runs keep the reviewed visualization; a repeated chart failure
  stops (`requested_specialist_declined` / `chart_unfixable`) when no other correction is pending, and is never
  sent back to its owner on a repeat.
- **ZeroSugar** ([verifier.py](agents/verifier.py)): `CHART_RULE` in both phases; code drops chart omissions
  (`chart_omission_dropped`, matched on the issue text) and Lime layout issues (`chart_layout_issue_dropped`);
  the support payload always carries `visualization`. A text promise of a chart not shown is a contradiction.
- **Cherry.** One value column plus a group label for comparisons (NULL only in a denominator); no SQL keywords as
  aliases; ORDER BY over UNION wrapped; histograms binned with `execute_sql`; shapes for the new kinds.
- **UI.** Brief, AnswerBubble and Present show every chart; the run chart draws all 8 kinds (heatmap as a grid);
  Excel, PowerPoint, Power BI and Tableau export 7 kinds natively and refuse heatmap with HTTP 422 (a deck keeps a
  text slide instead).
- **Tests.** 215 tests in the 16 touched modules pass (4 skipped); frontend build passes. No full suite, no
  browser check (sign-in needs the user), Power BI/Tableau files not opened in the apps.

Committed as `1cd2b8d` and pushed (`chart-pipeline`, no PR yet).

### UI Live round 2, 2026-11-28 18:44-18:53 local (6 runs on `1cd2b8d`)

Logs `reports/logs/20261128_2344*`..`2353*`. Reviewed by four read-only agents; causes confirmed by replaying the
logged SQL and rows.

| Run | Type | Status | Chart | Wall s | 429 wait s | Calls used/32 | Tokens | Lime calls | Drafts | Stop |
|---|---|---|---|---|---|---|---|---|---|---|
| 18:44 | line | complete | line | 36 | 0 | 10 | 67k | 1 | 1 | - |
| 18:49 | line | complete | line | 30 | 0 | 9 | 57k | 1 | 1 | - |
| 18:47 | bar | partial | none | 46 | 0 | 14 | 78k | 1 (decline) | 2 | requested_specialist_declined |
| 18:49 | bar | partial | none | 70 | 20 | 14 | 89k | 1 (decline) | 2 | requested_specialist_declined |
| 18:51 | histogram | partial | none | 43 | 0 | 12 | 88k | 1 (decline) | 2 | requested_specialist_declined |
| 18:53 | heatmap | partial | none | 321 | 220 | 26 | 377k | 4 | 3 | budget_reserve |

Line is fixed (first Lime attempt passes; 33 s and 62k tokens on average, against 99 s and 101k before). Causes of
the other four:
- **SQL authorizer bug.** Bar run 18:47: Cherry wrote a correct long-format query, rejected as "not authorized"
  because `COUNT(*)` over a CTE reports a read of the CTE name ([tools.py](agents/tools.py) `_authorize`); Cherry
  then declined. Replayed: the same SQL now returns Jonah 8 / team 4.97 contributions and 117 / 57.9 hours, 35 people.
- **Coordinator wording beats Cherry's rules.** Bar run 18:49 returned one wide row; histogram answered from the
  prepared aggregate metric and never binned; heatmap asked Cherry for a pivot and a top-16 subset. The repair asks
  offered an exit ("or confirm a chart cannot be produced"), so Cherry ran no new SQL and the memo stopped the run.
- **Heatmap caps.** 84 rows (31 teams x 3 months) exceeded the 48-row cap and 31 teams exceeded 12 series; with
  x = team it would fit. 220 s of the 321 s were 429 waits (11 retries).

### Third chart fix, 2026-11-28 (uncommitted at time of writing)

- [tools.py](agents/tools.py): reads with `database=None` (CTEs, COUNT(*)) are allowed; real tables must still be
  in `main` and authorized, `sqlite_master` stays denied.
- [orchestrator.py](agents/orchestrator.py) `chart_data_task`: when Lime is planned, code appends a required CHART DATA
  task to every Cherry delegation, with the row shape for the requested kind (bar, line, histogram, heatmap, pie,
  scatter, bubble) and, after a Cherry-owned chart failure, Lime's reason plus "run execute_sql again now".
- [visualizer.py](agents/visualizer.py) / [chart_export.py](agents/chart_export.py): heatmap up to `HEATMAP_ROWS` 100 cells and
  36 x categories; code puts the larger category on x. Replayed: the real 84-row heatmap SQL2 now validates.
- Not changed: 429 pacing (the heatmap's main time cost), the unpivot of wide rows (the code task should prevent
  them), and Original still writes its own repair question around the code task.

### Pre-Live audit fixes, 2026-11-28 (uncommitted at time of writing)

From the auditor's list. Each fix was checked against the logged live run that showed the problem.
- **Live preflight** ([Echo_UI/backend/app.py](../Echo_UI/backend/app.py)). Runs `20261129_001029` and
  `20261129_003207` failed with `missing_configuration` on the legacy range. Startup now prints
  `ECHO PREFLIGHT: database=... range=... live_config=ok|MISSING`. `GET /api/health` returns the database, its
  range and `live_config_ok`, never secret values. A Live start with missing config gets 503 before a run
  folder is made. The steps are in [Echo_UI/README.md](../Echo_UI/README.md) ("Before a Live round").
- **No team metric on person questions** ([orchestrator.py](agents/orchestrator.py), [data_builder.py](agents/data_builder.py)).
  In `jonah2_2` the plan asked for `cross_team_contributions`, and the team totals were attributed to Jonah.
  When people are resolved, the metric is dropped from the plan (`team_metric_dropped`). Cherry's
  `run_metric` refuses it and tells Cherry to filter by `Employee_ID`.
- **Titles do not identify teams** ([tools.py](agents/tools.py)). In `jonah2_3`, Cherry sorted work into teams
  with 16 or 32 `Project_Name LIKE '%Sales%'`-style keywords, none of them a real team name. A query is
  rejected when it has 3 or more title filters, or a title literal that is a team name. Replayed, every
  `jonah2_3` query is rejected.
- **Legacy database.** The subject check (people, period) still runs only on `discovery_v1`. Legacy runs now log
  `subject_check_skipped` (`reason=legacy_database`), and behaviour there is unchanged (gold benchmarks).
- **`declined_key`** includes the chart data task, so a cached decline no longer blocks the chart retry.
- **Word boundaries.** `CHART_SHAPES` ("deadline" is not a line chart, "scattered" is not a scatter) and
  `CHART_REQUEST` in [chart_export.py](agents/chart_export.py) ("pieces", "charter" and "scattered" are not chart
  requests).
- **Mixed units on one axis** ([visualizer.py](agents/visualizer.py)). A chart whose x or series labels name measures of
  different units (hours vs counts, scores, percents) is rejected, or whose x or series column is a
  `Metric`/`Measure` column with 2 or more values. The owner is Cherry: one query per unit. This is a keyword
  heuristic (`shortcut:` comment).
- **Tests.** 121 tests in 8 touched modules: OK.

### Round 4 and token/time fixes, 2026-11-29 (uncommitted at time of writing)

Live round 4 results: LIVE_ROUND4_REPORT_2026-11-29.md. The auditor's token and time
audit is in `reports/private/` (git-ignored). These changes come from both, and the auditor's C4 (delta retries),
C7 (compact Discovery) and Discovery 429 retries are not applied. Details are in §7 of the round 4 report.

**Phase 1: stop the repair rounds that caused the 429s**
- **Bubble and scatter labels.** When every row has its own series value and there are more rows than the series
  cap, code drops the series and the column becomes the point label. A remaining series error is owned by Lime.
- **Lime prompt.** It never declines for size, because code checks the limits. The heatmap limit is stated in
  one form.
- **SQL functions.** `printf` and `instr` are allowed.
- **Chart data task.** A team average per person divides by the whole roster, zeros included. Empty histogram
  bins come back with a count of 0.
- **429 wait.** The wait is (Retry-After + 0.5 s) × attempt. `request_cost` logs instructions, history and tools
  characters.

**Phase 2: smaller requests**
- **Compact catalog.** `FactCatalog.model_view()` lists per-cell facts grouped by source row, with the row's labels.
  Cherry and Original see it; it shows every row.
- **History.** `runtime.without_rows` replaces Cherry-produced table rows in model history with a stub, because
  the catalog already lists them.
- Stored evidence, fact ids, validation and checkpoints are unchanged.

**Measured effect.** Replayed on the logged heatmap run, the Original and Cherry requests are 30% smaller (565k to
397k characters). Tests: 13 modules, 198 tests OK. Not verified in Live.

**Round 5 and G1.** Bubble, histogram and line charts now complete. Heatmap and one bar run still failed because
Lime's model declined before code checked any spec. G1: on a requested chart with rows, the first decline before
a code rejection is refused once, and Lime must submit a spec for code to check (`lime.py` `_plan`). See §8 of the round 4
report.

**Round 6 fixes (H1, H3, H4, D1-D3).** Heatmap axis swap relabels x; Original must re-ask Cherry for a Cherry-owned chart
failure; Cherry compares sides with the same filters; Discovery follows the shared 429 cooldown, gets one deadline-bounded
429 retry and sees code record facts in its judgment. See §9 of the round 4 report.

**Round 7 fixes.** Cherry receives the code's ChartError text (not Lime's decline prose) on every repair path. A review
item saying a requested measure or series is absent from the delivered charts is kept as a Cherry correction. A chart
whose unit names two unit kinds is rejected. Discovery's dispute check and `record_facts.hidden_items` follow the
judgment rule: unrecognized work counts as hidden only when it was not formally requested, or when its partner praise
was not shared. Open: `check_finding` does not enforce the formal-request rule. See §10 of the round 4 report.
Round 8 (same day): `hidden_items` also counts informal cross-team units (threads, blockers, incidents), the
work planted as hidden; 0 is not proof of recognition. ZeroSugar reads a heatmap's y as the cell value, not an axis.

**Design rule (round 9).** Code checks facts and format or gives the model information; it never forces, blocks,
drops or rewrites a model's judgment, and retries are deltas. Applied: Discovery gets per-person `hidden_units` and a
delta repair of only the findings that failed a check (the forced dispute retry is gone); Lime gets code-computed
source facts and limits instead of the G1 override, and validates each chart separately; Original publishes valid
charts, keeps Lime's reason and gets notes instead of the H3 block and `chart_unfixable` stop; ZeroSugar keeps every
reviewer item with its owner, states chart facts without prohibitions, and marks repeats. See §12 of the round 4
report and `AUDIT_CHANGES_SINCE_TOKEN_AUDIT_2026-11-29.md`.

**Round 10 (2026-11-30).** All model calls ran without reasoning since the move to the Azure Responses path; Discovery,
Original and Lime now send `reasoning.effort` low (`AGENT_OVERRIDES`). Heatmap orientation and limits come from one
`heatmap_fit` helper shared by validation and Lime's facts. Original coordinates chart repairs from facts: the reuse of
a stored Lime decline, the stop on a specialist decline, the chart-only skip, owner routing and `CHART_SHAPES` /
`chart_data_task` are gone, and Cherry's chart rules are the single place for result shapes. Discovery counts units
from all period records and shows whole units with the partners' thread messages as context. See §13 of the round 4
report.

**Round 11 (2026-11-30).** Charts fell to 30% delivered because a Lime decline was owned by Lime and Original stopped
re-asking Cherry. Now Lime declares `prep` ops (`where`, `pivot`, `unpivot`, `select`, `sort`) that code applies
before validation and export, reads up to 300 `chart_rows`, and may state `data_needed`, which makes Cherry the
correction's owner. Cherry always returns long rows. See §14 of the round 4 report.

**Round 12 (2026-11-30).** 75% complete and 86% of charts delivered (16 runs), but the correct chart was visible to the
user in 9 of 14 chart runs. Bubbles rendered empty because the web and the CSV/Tableau export drew un-prepped rows; now
they draw the post-prep rows Lime validated (`chart_export.drawn_rows`; restart the server). Code also tells ZeroSugar
and Original what a chart draws (`drawn_facts`), all three reviewers are told every SQL table is already limited to the
authorized team, Cherry's prepared-evidence note is reference only, and ZeroSugar's support schema requires an
assertion per finding. Discovery selection change not applied (pending). Not Live-tested. See §15 of the round 4 report.

**Round 13 (2026-11-30).** 81% complete; requested charts absent or wrong in 3 of 13 (was 5 of 14). The validator no
longer blocks bubbles whose unit names x, y and size units, nor a `metric` column whose labels share one unit; Lime is
told a person's total and a team average per person are one unit; Cherry and ZeroSugar are told a baseline uses the
measure's filters. The web heatmap, tooltips, axis titles and long labels were fixed. Discovery's selection table gains
an informal-thread partner-reply column; the Home notice uses the newest team run, and a person question says Discovery
reviewed only that person. See §16 of the round 4 report.

**Round 14 (2026-12-01).** 93% complete and 100% of requested charts delivered (14 runs). ZeroSugar sees heatmap
labels by role (`column_title`, `row_category`, `color_legend`) and Lime's schema describes them the same way; a
proposal's expected benefit is an assumption, not an observed claim; the baseline sentence asks for the same work
filters. Discovery's team selection stays at 5 model picks (user decision; round 13 had raised it to 8). Bubble
readability is open. See §17 of the round 4 report.

**Round 15 (2026-12-01).** 93% complete; Jonah questions 100% in 37 s, team questions 90% in 93 s (median 69 s);
requested charts 100% delivered and heatmaps right in one draft. Discovery's provider limit is 45 s per attempt with one
retry, and a provider timeout is reported as `failed_provider`. ZeroSugar sees Lime's `chart_reason` (for example a split
by unit) and judges whether the charts together answer the question. Bubble readability is open. Not Live-tested. See
§18 of the round 4 report.

### Next Live round (user-run in the UI, before the PR)

Start the server (it uses the Discovery database by default; launch config `echo-ui-discovery`), and check
`/api/health` shows `live_config_ok: true` before the first question. One new chat per question, Live mode. Outputs: `Echo_UI/runs/<id>/` and
`Agent_Echo/reports/logs/<id>.jsonl`.

| Question | What we expect to see |
|---|---|
| "For Q2 2026, show a line chart of Jonah's contributions to other teams per month compared with my team's average per person." (x2) | One value column plus a group label; Visualizer accepts on the first attempt (no denominator rejection); complete with a line chart |
| "For Q2 2026, compare Jonah's contributions and hours for other teams with my team's average per person in a bar chart." | One or two bar charts, both shown; no merge/split request from Verifier |
| "For Q2 2026, show a histogram of hours per cross-team contribution for my team." | Data Builder bins with `execute_sql` and CASE; Visualizer kind `histogram`; `requested` true |
| "For Q2 2026, show a bubble chart of my team's contributions, hours and people by partner team." | Visualizer kind `bubble` with `size`; chart shown |
| "For Q2 2026, show a pie chart of my team's cross-team hours by partner team." | Kind `pie`, at most 8 slices (Data Builder groups the rest) |
| "For Q2 2026, show a heatmap of my team's cross-team contributions by partner team and month." | Kind `heatmap` with partner teams on x and months as series (up to 100 cells); Excel/PowerPoint export says it is not supported |
| "For Q2 2026, how many contributions did Jonah make to other teams and how many hours?" | Control: no Visualizer call; 8 contributions, 117 h |

In every chart run: no `chart_omission_dropped` loop, no "no detail" or "execution error" text, no
`workflow_call_limit`; a failed requested chart shows the amber note with Visualizer's reason. Then push and open the PR.

## Discovery implementation status, 2026-11-18

Branch `discovery-phases-0-5` is merged into `main` (PR #9, `ae1aff5`, 2026-11-18), after `main`'s UI redesign
was merged into it (`c0ff87f`; `ManagerApp.tsx` keeps both; build and 522 tests OK). Commits: `661c947` phases 0-5;
`fcbf7c3` phase 6 tests, scorer and T6.4 fixes R1-R7; `4fb218e` T6.5 tooling and selection/judgment fixes;
`7372152` the discovery_v1 generator and its inputs; `465bcec` status update; `b172991` the Jonah name fix;
`0afc67a` the follow-up fixes P1-P4/P6, the pacing test isolation and the round's docs; `9866c48` status.
The user runs pushes. Live run outputs (`reports/`, `data/`) stay local and are gitignored.

**Latest live round (fix2, 12 runs, 2026-11-18 UTC).** 10 complete, 2 partial (Data Builder declined). P3, P4 and P6
behave as expected; the main open problem is aggregate answers to "who"/"what work" questions (D1), with
proposals A-F not yet approved: the T6.5 report.

Phases 0-6 of WORK_BREAKDOWN_DISCOVERY.md are implemented. T6.5 live
runs are in progress: DISCOVERY_T65_LIVE_REPORT_2026-11-17.md.
Earlier results: T6.4 review,
DISCOVERY_PHASE6_OFFLINE_REPORT_2026-11-16.md (test coverage, scorer and regression fixtures),
DISCOVERY_PHASE5_OFFLINE_REPORT_2026-11-16.md (actions, follow-up, UI),
DISCOVERY_PHASE4_OFFLINE_REPORT_2026-11-16.md (Orchestrator integration)
and DISCOVERY_PHASE3_OFFLINE_REPORT_2026-11-16.md (the agent).
The phase 2 report has outdated numbers.
- **Team pool (user decision 2026-11-15).** 5 people chosen by code from the lowest satisfaction
  scores, plus 5 chosen by Discovery's selection call from a factual summary. No coded ranking.
- **Calls.** At most 3 logical calls: selection, judgment and one shared schema retry.
- **Orchestrator integration.** Discovery runs only on `data/echo_discovery_v1.db` (fixed range
  2025-10-01 to 2026-06-30, `run_agent.py --database discovery_v1`). Its section is
  `discovery_section`, appended after review and outside `answer`.
- **UI.** The Echo UI uses the Discovery database (fixed range) by default (2026-12-02).
  Discovery actions live in `Echo_UI/cache/manager_actions.db` (synthetic data only, no authentication).
- **Database rebuild.** The pack and database are not in git (over GitHub's 100 MB limit). The
  generator rebuilds them byte-identical: [data_discovery/README.md](data_discovery/README.md).
- **Offline environment follow-up, 2026-11-17.** The all-role pacing test now copies the public
  connection template into a temporary directory, avoiding the ignored private configuration;
  all 13 pacing tests pass. `Agent_Echo/.venv` was recreated from the installed Python 3.12.10
  with both requirements files (the old one pointed to a removed Python); `Echo_UI/.venv` and
  `Echo_UI/.venv-windows` were deleted and `.claude/launch.json` uses the new environment. Full
  suite: 522 tests, OK, 4 skipped; offline demo and UI startup checked. A missing Discovery role
  uses Orchestrator's profile plus `_discovery` with `DISCOVERY_OVERRIDES` in
  [connections.py](agents/connections.py); a public-template-only probe confirmed this fallback.

### UI question startup, 2026-11-18

Fixed a frontend race: `busy` used to start only after `POST /api/runs` returned, so six
rapid suggestion clicks could start six runs without displaying a question. Workspace now
shows the pending question immediately and blocks submissions through startup and playback;
failed starts remain retryable without saving phantom chats. Offline playback uses 80 ms
per event instead of 280 ms. Six frontend checks and the production build pass. The M14
offline example completed in 6.301 s without profiling (zero model calls, 58 events); its
playback is now 4.64 s instead of 16.24 s. No backend/data changes or browser validation.
Commands and test limits: [TESTING_AND_RAG.md](TESTING_AND_RAG.md#ui-question-startup-checks).

### Changes this round (2026-11-17)

- **T6.5 tooling.** `run_discovery_selection.py` runs the selection call alone for every team (gate 7);
  `run_agent.py original --no-discovery` runs the same workflow without the Discovery step and records
  `execution.discovery_disabled`.
- **Selection.** The summary leads with facts that are rare in the team (help without a formal
  request, unshared partner praise); volume columns go last and `help_by_team` is gone (summary about
  6 times shorter). The instruction treats volume and load as background. Accepted by the user.
- **Judgment.** Extra goal rows no longer push out the person's own work and partner feedback (8-item
  cap unchanged); excerpts keep short records whole and cut on word boundaries (fixes the
  "orking with..." quote). The instruction defines impact, needs more than missing feedback for
  formal work, and counts repeated informal help without feedback only with load above the team
  range (keeps decoy D2 out).
- **User decisions.** Gate 7's pool recall (77% before the fix) is not critical; a 5+5 or 3+5 pool
  is acceptable. Vague questions ("How is my team doing?") are out of scope: the planner asks for a
  metric and Discovery never runs. Gate 8 and D8 are skipped. The live demo uses M14 and Jonah Meyer
  (E0001, case P5).
- **Verification.** Full offline suite after all of this round's changes, including the Jonah fix:
  514 tests, OK, 4 skipped. Database hashes unchanged.

### Jonah name fix (2026-11-17)

On "What work has Jonah done for other teams that I may not have seen?" (M14), Discovery found
Jonah's work for Customer Renewals, but Original's answer said no Jonah rows exist: Cherry queried
`Employee_Name = 'Jonah'` while the name is "Jonah Meyer". The subject check resolved the name to
E0001, but the resolved ID did not reach Cherry or Vanilla.
- **Fix.** When the subject check resolves named people, Original keeps `resolved_people` (ID and full
  name) and adds it to the context of every Cherry and Vanilla task, with a note to filter by
  `Employee_ID` ([agents/orchestrator.py](agents/orchestrator.py), `delegate` and the subject check). Team
  questions get nothing extra. This comes from the code subject check, not from Discovery's findings,
  so Original still receives nothing from Discovery.
- **Tests.** Two offline tests in [tests/test_discovery_t65_runners.py](tests/test_discovery_t65_runners.py):
  a named person reaches Cherry's context with the resolved ID; a team question adds nothing.
- **Not shown offline.** Whether Cherry's live SQL now filters by `Employee_ID`; the `jonah2` run shows it.

### Live M14 round, 10 runs (2026-11-17)

Details, metrics and diagnosis: the T6.5 report.
- **Result.** 8 accepted, 2 partial. `jonah2` ran before the Jonah fix; `jonah2_2` and `jonah2_3` after it.
  Both post-fix runs filter by `Employee_ID = 'E0001'`; only `jonah2_2`'s answer agrees with Discovery.
- **Discovery.** Within its rules in all 10 (at most 2 calls, no schema retry, refunded, code-checked).
  On the "hidden" question it found E1412 and E0135 in 4 of 4 runs and E0001 in 2 of 4; decoy E1254 never.
  E1183 (one 1-day blocker, D2/D3) is an unplanted, weak finding; accepted as noise (user decision).
- **Partial runs.** `hidden_3`: Cherry declined after `describe_schema`, so the run ended partial with a
  misleading "numerical calculation" limitation and an answer that said nobody could be identified.
  `hard`: Vanilla classified three survey waves for a Q2 question; four drafts could not remove them.

### Follow-up fixes (2026-11-17, user decisions; offline only)

- **Declined specialist (P1).** `safe_follow_up` says the specialist declined and that part was not
  analyzed ([agents/findings.py](agents/findings.py)). A decline still blocks acceptance.
- **Separate-source note (P2, option a).** A Discovery section with findings adds one fixed line: it reads
  the collaboration records separately from the answer above. Original still receives nothing from Discovery.
- **The question's period always applies (P3).** The period reader accepts "the second quarter of 2026"
  and "Q2 of 2026" ([agents/discovery_tools.py](agents/discovery_tools.py)). After the subject check,
  Original narrows `self.scope` to the resolved period, so Cherry, Vanilla (including sentiment), Lime,
  ZeroSugar and the answer all use it; `scope_narrowed` is logged. The caller's window is kept in
  `full_scope` and restored on every run. Discovery reads its own period from the same resolution.
- **Schema note (P4).** Cherry's `describe_schema` defines `Home_Team`/`Beneficiary_Team` and says not to
  infer the benefited team from project titles ([agents/tools.py](agents/tools.py)).
- **Discovery beside Original (P6).** Discovery now runs in its own thread with a copied context, started
  after the subject check; `run()` joins it before attaching the section. This supersedes the plan's
  "before the drafts loop". Discovery counts its own calls and costs through `call_ledger`
  ([agents/runtime.py](agents/runtime.py)), refunds its models but pauses no clock (it no longer waits
  in front of Original). `RunBudget`, the run log and the capture are guarded by locks. An unexpected
  Discovery error goes through `workflow_failure` with stage `discovery`; Original's reviewed findings are kept.
  No extra request spacing was added (user decision).
- **Not changed.** Discovery's section stays on every in-scope answer, even when the question is about
  something else (user decision); the planner is unchanged.
- **Tests.** Seven new offline tests in [tests/test_discovery_t65_runners.py](tests/test_discovery_t65_runners.py).
  Full suite with the recreated environment: 522 tests, OK, 4 skipped.

### Next live runs (user-run, after the follow-up fixes)

Done for M14 as the fix2 round (jonah 3, hidden 5, hard 4); results above. No UI test recorded.

From `Agent_Echo`, all with `.\.venv\Scripts\python.exe run_agent.py original --database discovery_v1
--manager M14 --start 2025-10-01 --end 2026-06-30 --profile gw_azure --run-seconds 1000`. Two runs per
question, because the last round showed run-to-run variance.

| Reports | Question | What we expect to see |
|---|---|---|
| `reports/discovery_t65_m14_fix2_jonah_1.json`, `_2.json` | "What work has Jonah done for other teams that I may not have seen?" | No `scope_narrowed`. Cherry filters `Employee_ID = 'E0001'` and uses `Beneficiary_Team`, not project titles. The answer names Customer Renewals, in agreement with Discovery (E0001, 1 call). The section has the separate-source line |
| `reports/discovery_t65_m14_fix2_hidden_1.json`, `_2.json` | "Who on my team helped other teams without that work being visible to me?" | Discovery: 2 calls, E1412 and E0135 found, E0001 sometimes, E1254 never. A Cherry decline, if any, reads "The numeric specialist declined its task..." |
| `reports/discovery_t65_m14_fix2_hard_1.json`, `_2.json` | The hard sentiment question, "...for the second quarter of 2026..." (as in `hard_3`) | `scope_narrowed` to 2026-04-01..2026-06-30; result scope Q2; Vanilla's sentiment rows only for 2026-06-30; no "non-Q2 rows" correction; Discovery period Q2 without "not recognized"; fewer Vanilla tokens than `hard` (45.7k) |

In every M14 run: the log has `discovery_call` events while Original is already working (Discovery
in parallel); `budget.paused_seconds` is 0 and `refunded_models` equals Discovery's calls; Original's
calls and remaining budget match a run without Discovery; wall time near Original's own time.
Then: the UI test with `ECHO_DATABASE=discovery_v1`, Phase 7 documentation, push and PR.

## Current Discovery plan v10, 2026-11-15

[DISCOVERY_SCOPE_AND_PLAN_v10_2026-11-15.md](DISCOVERY_PLAN.md)
supersedes v9. It is one document: v9's six errata are written into the text, and nothing in it
is superseded. Its §12 lists the contracts they added: the `declined` rejection, the `not_run`
section, the manager-view allow-list, and a 120 s per-call cap (each Discovery request gets the
time left) with a 135 s backstop and `max_retries: 0`. Code-level contracts are acceptance
criteria in WORK_BREAKDOWN_DISCOVERY.md §12. v9 and its errata
trail are kept as history.

v9 decisions (kept in v10):
- A named beneficiary team governs the pool and the evidence.
- Unresolved names get a clarification, after accent- and case-insensitive matching.
- Baselines are computed inside the analysis window, so new tables cover only 2025-10 to 2026-09.
- Follow-up runs only for accepted or edited actions.
- A failed M3 rerun falls back to a separate subject call.
- The extra cost per question is accepted.
- Discovery's result lives in `AgentResult.discovery`, and the section in
  `discovery_section.rendered`, never in `answer`.

The v8 changes it builds on:
- Discovery runs on every in-scope question; there is no `needs_discovery` flag.
- Questions about or comparing with another team are rejected; a partner team named only
  as the beneficiary of the manager's team's help is allowed.
- A clarification choice is applied by its employee ID.
- The refund is recorded in separate `refunded_models` and `paused_seconds` fields.
- A new `DiscoveryTimeout` exception exists.
- The `discovery_v1` date range is fixed.

The v7 design it builds on: Tasks are in
WORK_BREAKDOWN_DISCOVERY.md. Proposed design:

- **Workflow order.** `plan()` identifies the subject (team, one person or two to five
  people). Then come `resolve_subject` (clarify or stop), `set_delegations` and a new
  Discovery step.
- **Discovery.** Discovery is a sixth, model-based role and a small class of its own, not a
  `Specialist`. For a team question it makes a selection call and a judgment call, with one
  shared schema retry. Measured offline (characters/4): about 3.6k tokens for the selection
  summary and about 13-14k for the judgment pool in M32.
- **What reaches the manager.** Original receives nothing from Discovery. Code writes the
  pointer line and a Discovery section with at most 5 findings and template drafts. The
  section is appended after review and marked "not reviewed by ZeroSugar", which stays at
  `review-v8` unchanged.
- **Budget.** Discovery has its own 3-call cap and time limit, and its actual use is
  refunded, so Original keeps today's budget.
- **Dates and clarification.** The as-of date is the `end_date` the UI already sends:
  2026-06-30, explicit on `discovery_v1`. A clarification resends the original question plus
  the chosen person.
- **Follow-up.** A separate `FollowUpScope` covers July to September. Follow-up is Python
  code over seeded records, labelled as a simulation.
- **Gates.** These include an M3 planning-benchmark rerun.
- **Data.** The pack `files_discovery_v1/` has fourteen new tables. Rafay's side project is
  required as P5 (M14), and all 60 managers get automatic plants.

Historical Discovery plan v8, 2026-11-15:
DISCOVERY_SCOPE_AND_PLAN_v8_2026-11-15.md.
Superseded by v9, then v10.

Historical Discovery plan v7, 2026-11-15:
DISCOVERY_SCOPE_AND_PLAN_v7_2026-11-15.md.
Superseded by v8.

Historical Discovery plan v6, 2026-11-15:
DISCOVERY_SCOPE_AND_PLAN_v6_2026-11-15.md.
Superseded by v7. It raised the run limit for Discovery and let Original cite findings in a
pointer that ZeroSugar reviewed.

Not yet approved: implementation, the AGENTS.md change needed for a sixth role, and live runs.

Historical Discovery plan v5, 2026-11-14:
DISCOVERY_SCOPE_AND_PLAN_v5_2026-11-14.md.
It had a separate subject call, typed proposals by Original with a code-assigned `origin`, and
a budget reserve.

## Purpose and architecture

Echo is the Practicum HR/people-analytics prototype. It uses synthetic employee data to support manager review. The application runs in a terminal and exports local artifacts; a local web UI is also available in [Echo_UI](../Echo_UI/README.md).

Local UI setup, 2026-10-22: copied only `Echo_UI/` from `origin/main` at `fcc014a`, preserving the existing uncommitted agent changes. Built the frontend and started FastAPI at `http://127.0.0.1:8765` using the separate Windows Python 3.12 environment `Echo_UI/.venv-windows`. HTTP checks confirmed the page, M14 lookup and scoped overview; browser inspection confirmed M14's manager workspace in its default Demo mode. No analysis or live model call was run. This verifies local UI startup, not answer quality. The repository's `start.sh` is for macOS/Linux; this local Windows server was started directly with `.venv-windows/Scripts/python.exe -m uvicorn app:app --host 127.0.0.1 --port 8765` from `Echo_UI/backend/`. The existing local Git branch was not merged or committed.

| Role | Current responsibility | Main implementation |
| --- | --- | --- |
| Orchestrator | Plan the analysis, select specialists, integrate proposed actions, and coordinate corrections. | [orchestrator.py](agents/orchestrator.py) |
| Data Builder | Obtain scoped numeric evidence through SQL and prepared metrics. | [data_builder.py](agents/data_builder.py), [metrics.py](agents/metrics.py) |
| Text Builder | Retrieve source-linked text and classify scoped survey sentiment when requested. | [text_builder.py](agents/text_builder.py), [tools.py](agents/tools.py), [semantic_search.py](agents/semantic_search.py) |
| Visualizer | Select supported charts from Data Builder's evidence and export accepted SVG/CSV/provenance artifacts. | [visualizer.py](agents/visualizer.py), [chart_export.py](agents/chart_export.py) |
| Verifier | Review evidence, findings, and chart plans; identify corrections. | [verifier.py](agents/verifier.py), [findings.py](agents/findings.py) |

Typical flow: question/scope -> Orchestrator's plan -> Data Builder and/or Text Builder -> candidate answer -> Visualizer when needed -> Verifier -> accepted output or localized correction. Specialists are selected by need, not always all invoked. Final states include `complete`, `partial`, `needs_clarification`, and `failed`.

Specialists can also return structured `declined` or `incomplete` task outcomes. Orchestrator
uses those to correct routing or explain unresolved work; a decline does not prove absent
data. Sentiment-label counts belong to Text Builder; SQL/rating metrics belong to Data Builder.

Unsupported findings are withheld. Independently supported blocks may be released as partial output; charts are withheld for incomplete packages. A missing recognition record is not proof that recognition never occurred. Sentiment prevalence requires the complete eligible population, not selected search hits.

Sources: [AGENT_ROLES.md](AGENT_ROLES.md), [WORKFLOW_RELIABILITY.md](WORKFLOW_RELIABILITY.md).
The [documentation map](DOCUMENTATION_MAP.md) lists every current guide, coding-assistant
instruction file and local historical reference. `AGENTS.md` guides project maintenance;
`agents/policies.py` supplies the shared rules actually composed into model calls.

## Retrieval and configuration

- Default text retrieval is local SQLite FTS5/BM25. Semantic and hybrid retrieval are optional and use a separately configured embedding provider. A graph is not required by the existing RAG.
- [connections.json](connections.json) is the current source for non-secret models, endpoints, API versions, limits, default profile, and role assignments. Current [connections.py](agents/connections.py) reads the GW Azure endpoint and deployment from `.env` through `endpoint_env`/`model_env`. Prefer this code and [TESTING_AND_RAG.md](TESTING_AND_RAG.md) over older setup paragraphs when they conflict.
- Credentials and the GW Azure endpoint and deployment are loaded from the ignored private `.env` or process environment. Do not inspect them for orientation.
- The configured shared default is `gw_azure`; role assignments are currently unset and inherit it. `google_test` currently names `gemini-3.5-flash-lite`. Other provider profiles are experiments, not automatic fallbacks or proof of availability. An explicit `--profile` selects the profile for that run.
- No OpenRouter profile exists in the inspected configuration. Paid comparisons and Graphify were discussed in chat; this task does not implement either integration or select a winning model.
- Added on 2026-10-20: optional `apinex_test` uses the existing Chat Completions adapter with `https://api.apinex.bond/v1`, `free/gpt-6-luna`, and the private `APINEX_API_KEY`. The user selected Luna for all roles via `--profile apinex_test` and 20-second request spacing (3 RPM target). [request_pacing.py](agents/request_pacing.py) shares spacing and HTTP 429 cooldowns by endpoint/credential within one process; two bounded retries honor `Retry-After` with fallback backoff. SDK retries stay disabled. Existing model-turn and elapsed-time budgets remain unchanged; waits consume elapsed time. Separate processes are not coordinated. The user approved raising the shared Luna output allowance from 3500 to 6000 tokens. The connection probe confirmed one real tool call on this date; this is not proof of analytic quality. See [APInex setup and probe](TESTING_AND_RAG.md#apinex-sdk-trial).

## Current implemented contracts

Selected autonomy/review update, 2026-10-23: implemented 1A/2A/3A/4A/5B/6A/7B/8A.
Original's role instructions are consolidated and favor integration of adequate specialist
analysis without losing meaning. The mandatory deliverable checklist is retired; only
actual review corrections persist. ZeroSugar now performs separate visible-answer
completeness and evidence-support calls. The first call sees question/answer and visible
chart labels when present, without source data; its
omissions cannot be overridden by later source acceptance. Code attaches citations to
reviewed finding IDs. New phase diagnostics contain counts/status metadata only. Existing
five roles, specialist formats, sentiment repair, routing flags, scope/privacy gates and
source-facts-v3/v1/v2 replay remain. No provider/model configuration is changed. The agent
suite passed 242 offline tests on Windows Python 3.12.14, including 19 new regressions;
initial baseline was 223 tests with 15 failures and 4 errors. Earlier tests were aligned
with explicit v2 replay/current v3 contracts, and partial-result compatibility was repaired.
No live provider call was performed. The user authorized GitHub publication after tests.
One additional normal review call per candidate consumes the existing budgets; live quality,
cost and latency are still unmeasured. See the [current workflow](WORKFLOW_RELIABILITY.md#autonomous-synthesis-and-two-stage-review-2026-10-23).


Historical first-stage coordination update, 2026-10-22, after run ten (checklist retired on 2026-10-23): Original's existing plan now
requests literal request-derived deliverables with analytical owners. The checklist
accompanies specialist assignment, final synthesis and review; the original question
remains authoritative. Existing Vanilla/Cherry answer/evidence formats and standalone
commands remain. ZeroSugar returns explicit corrections per mandatory issue, including
owner, requested change and available sources, and assesses each previous pending item
on the next candidate while reviewing the entire revised package. Optional wording is
a suggestion, not a reason to block. Partial output names current reviewed gaps rather
than inferring them from the agent targeted for repair. Older planning/review fields
remain readable; no source-facts-v3 answer or v1/v2 replay change is introduced. Code
checks structure/references, not semantic completion. No tests, replay, provider calls,
commit or GitHub publication were performed at that initial stage, as requested. The existing
revision/call/time/token limits remain. Evidence-only handoff is still deferred. See
[coordination contract](WORKFLOW_RELIABILITY.md#requested-deliverables-and-explicit-corrections-2026-10-22).

Publication follow-up, 2026-10-22: the user subsequently authorized committing and pushing
the pending coordination code and reference updates, incorporating the group's UI commits
from `origin/main`. This publication does not validate runtime behavior or answer quality;
no new runtime tests, artifact replay or provider calls are part of this follow-up.

First-stage v3 update, 2026-10-21, after run nine: narrative quantities/quantifiers now
produce nonblocking review warnings, not automatic answer rejection. Interpretations may
cite text or source rows with `quote=null`, regardless of source count; supplied illustrative
quotes remain literal. Whitespace and unambiguous known citations normalize without a
repair turn. ZeroSugar receives flagged claims and available computed comparisons, and
explains their support/uncertainty in per-finding reasons. Code still verifies scope,
sources, exact excerpts, coverage and controlled calculations; it does not assign sentiment
or prove prose meaning. Rejections/normalizations retain bounded redacted narrative context
and feedback; warning assessments are logged. Saved v1/v2 rendering remains implemented.
No tests, artifact replay or API calls were run, by user instruction; only static review.
At that point the proposed next filename was `apinex_prueba_vanilla_10.json`; its later
observed result and the current next filename are recorded below.
A successful answer remains the goal, not a demonstrated outcome of these code changes.
Specialist evidence-only handoff remains a separate second-stage proposal. See
[v3 workflow](WORKFLOW_RELIABILITY.md#narrative-review-signals-and-presentation-v3-2026-10-21)
and [source contract](SOURCE_GROUNDING.md).

Planning update, 2026-10-21, after run eight: Original normalizes an unused clarification
basis to null when no clarification question is proposed, preserving all other plan checks
and the two-attempt limit. Rejected/normalized attempts retain bounded, redacted received
clarification values, cause and feedback in JSONL and `diagnostics.planning_attempts`,
including on failure. Real clarification requests still require a valid basis and
reconsideration. Redaction covers recognizable patterns, not every possible personal
detail; artifacts remain local. No tests or API calls were run, as requested. Prior test
results predate this change; live confirmation is pending. See
[planning normalization](WORKFLOW_RELIABILITY.md#planning-normalization-and-diagnostics-2026-10-21).

Historical synthesis/presentation update, 2026-10-21: v2 allowed several cited
text sources to support a provisional synthesis with `quote=null`, while individual
examples still need literal excerpts. Exact source tables suppress repeated cell sentences,
and narrative labels are grouped. Original preserves facts/meaning/provenance during
repair without freezing the previous layout. ZeroSugar checks all cited sources and
separates mandatory `issues` from optional `suggestions`. Stored v1 answers retain their
original replay contract. Five roles, existing tools, scope/privacy gates and 6000 APInex
output tokens were unchanged. Only focused final offline checks were authorized; no initial,
general or live test was part of that update. See
[the contract](SOURCE_GROUNDING.md) and [workflow](WORKFLOW_RELIABILITY.md#cited-synthesis-and-presentation-2026-10-21).
Final evidence: 36 focused offline tests passed. The saved seventh-run v1 candidate still
passes source-claim replay; its same selection renders as 10 blocks in v2 instead of 21,
without the repeated cell sentences. No saved artifact was overwritten or live model run
performed. These checks do not certify future agent compliance or sentiment semantics.

The approved updates on 2026-10-20/21 preserve the five roles, source restrictions and
independent review. Detailed change history belongs in the linked operating guides;
the observed live runs are recorded separately below.

| Area | Current behavior | Detailed reference |
| --- | --- | --- |
| Numeric evidence | Original plans all needed dimensions; Cherry retains metric/schema/SQL tools and reuses completed work. Models select source facts; Python renders tables, differences and matched-date comparisons. | [Source contract](SOURCE_GROUNDING.md), [workflow](WORKFLOW_RELIABILITY.md) |
| Shared instructions and scope | Six rules in `agents/policies.py` reach every analysis call path. A proposed initial clarification must identify a missing detail and reconsider the full request within the existing two planning attempts. Normal planning adds no call. | [Shared rules](WORKFLOW_RELIABILITY.md#shared-rules-and-initial-planning-clarifications-2026-10-21) |
| Text classification | Original distinguishes full sentiment from SQL ratings. Vanilla uses batches of 20, three attempts per batch, retained valid records/counters within the same workflow, literal quotes up to 400 characters and separate explanations up to 160. No partial percentages. | [Role contract](AGENT_ROLES.md), [sentiment repairs](WORKFLOW_RELIABILITY.md#sentiment-routing-retained-progress-and-task-declines-2026-10-21) |
| Individual text sources | Publishable summary examples also become canonical `survey_response` evidence for Vanilla/Original citations; ZeroSugar checks the actual scoped response, labels, hashes, coverage and aggregation. Labels/interpretations remain provisional. | [Source grounding](SOURCE_GROUNDING.md) |
| Task outcomes | Cherry, Vanilla and Lime can decline incompatible work in an existing turn. Original can correct routing and reuses identical closed-task outcomes. Missing evidence, incomplete work and failure stay distinct. No new agent or mandatory preflight call. | [Workflow repairs](WORKFLOW_RELIABILITY.md#sentiment-routing-retained-progress-and-task-declines-2026-10-21) |
| Diagnostics and release | V3 answer rejections/normalizations retain bounded redacted narrative context and feedback; batch diagnostics stay minimized. Narrative warnings reach ZeroSugar without becoming integrity errors. Unsupported findings stay withheld; complete status requires completed review and requested coverage. | [V3 diagnostics](WORKFLOW_RELIABILITY.md#narrative-review-signals-and-presentation-v3-2026-10-21), [CLI guide](README.md) |

The earlier full implementation check passed **207 offline tests on 2026-10-21**, including
22 [sentiment workflow regressions](tests/test_sentiment_workflow_repairs.py), without
provider requests. Scripted labels test contracts, not model quality. The current
documentation review did not rerun that suite. Live confirmation of the fifth-run repairs
and independently measured sentiment quality remain pending.

Later repair, 2026-10-21: permit quarter/ISO-date references, provide precise structured
citation feedback and repeated-error guidance, reuse retained specialist evidence for
independent review, and distinguish failed/unexecuted reviews. Lime and ZeroSugar retain
minimized repair diagnostics; provider token counters and failure stages improve local
diagnosis. Roles, tools, APInex's 6000 tokens and all execution budgets are unchanged.
The 75 focused offline checks listed in TESTING_AND_RAG.md passed; the full suite was
not rerun and live confirmation remains pending. See
[repair and recovery](WORKFLOW_RELIABILITY.md#repair-feedback-and-retained-evidence-2026-10-21).

## What is implemented versus demonstrated

Engineering checks/demo use scripted or mocked model responses. A connection probe establishes API/tool access for that request. A live answer establishes an observed execution, not general analytical accuracy. Model acceptance is not independent human validation.

Live testing has already begun. The following existing local artifacts were inspected for mode, status, call counts, and verification metadata through 2026-10-21:

| Artifact under local `reports/` | Observed metadata |
| --- | --- |
| `prueba_gemini_encuestas.json` | `live`, 7 successful Gemini calls, `complete`, verifier `accept`. |
| `workflow_improvements_live_check_v4.json` | `live`, 8 successful NVIDIA calls, `partial`, verifier `revise`. |
| `apinex_prueba_media.json` | `live`, 17 successful Luna calls, `failed`; Vanilla quote validation failed and all three ZeroSugar review attempts were invalid. The earlier log does not identify the exact invalid review field. |
| `apinex_prueba_media_corregida.json` | Follow-up attempt could not connect, zero successful API calls, `failed` with `provider_connection`. It does not test the corrected model behavior or 6000-token support. |
| `apinex_prueba_media_actualizada.json` | User's live follow-up: 19 successful Luna calls, `partial`, 5 released findings; both dimensions retrieved. Original delegated sentiment to Cherry, the table lacked in-block citations, and ZeroSugar approved contradictory comparison prose. Vanilla was not invoked. This demonstrated a grounding/semantic-review gap, not successful analytic validation. |
| `apinex_prueba_media_3.json` | User's third live run: 1 successful Luna planning call, `needs_clarification`. Original incorrectly asked to complete an already complete question. No data tools, specialists or source-bound final answers were exercised. The shared-policy/clarification update followed this observation. |
| `apinex_prueba_media_4.json` | User's fourth live run: `complete`, 9 successful Luna calls, verifier `accept`, 14 reviewed units, 168.718 seconds. Original 4 calls, Cherry 4, ZeroSugar 1; Vanilla/Lime skipped. Source aggregates and numerical changes independently matched. Four source submissions were corrected; their exact rejected arguments were not preserved and cannot be recovered. The gateway file reports 71,630 actual tokens and 214,890 quota units (x3). Final prose is repetitive, changing response denominators deserve fuller explanation, and one ZeroSugar rationale has a reversed comparison sign despite the correct coverage count. This is an observed numeric success, not general model/text quality validation. |
| `apinex_prueba_vanilla_5.json` | User's fifth live run: `failed`, 28 successful Luna calls, 545.36 seconds; Original 8 calls, Vanilla 13, Cherry 7, ZeroSugar 0. Incorrect routing, repeated classification and missing individual text sources exhausted the workflow. The third Vanilla delegation retained 13 complete labels (8 positive, 3 negative, 2 mixed), but no independent review occurred and no answer was released. Gateway usage: 151,229 actual tokens / 453,687 quota units (x3); no HTTP 429 observed. The repairs above follow this failure and have not yet been tested live. |

Sixth-run observation, 2026-10-21: `apinex_prueba_vanilla_6.json` and
`logs/20261021_140043_cc88dedfe33b.jsonl` record 14 generation attempts, 13 successful calls,
270.188 seconds and final `failed`. Thirteen provisional labels were retained (9 positive,
2 negative, 2 mixed). Vanilla's later generation hit the output limit; Original exhausted
seven turns after six validation rejections, including two `Q3` matches. ZeroSugar made
zero calls; `revise` was the failure default, not an independent verdict. Semantic label
quality and live confirmation of the new repair remain pending.

These files are ignored local artifacts and may be absent in another checkout. Their metadata was checked; this maintenance task did not rerun them or certify the findings. Do not describe all live evaluation as unstarted. A comparative winner remains unestablished.

Seventh-run observation: `apinex_prueba_vanilla_7.json` and
`logs/20261021_151118_6e9a78baa4d6.jsonl` record `partial`, 18 successful calls and 349.719
seconds (Original 7, Vanilla 6, ZeroSugar 5). The 13 labels cover unchanged sources:
8 positive, 2 negative and 3 mixed. CMT27512 changed from positive to mixed. Quotes,
hashes and aggregation matched the scoped source in a read-only audit; semantic accuracy
remains unvalidated. Both reviews supported all 21 blocks with no deterministic issues,
but requested synthesis/presentation repair. The old format repeated 11 numeric cells
after the table. Current changes follow this observation; no live confirmation is claimed.

Eighth-run observation: `apinex_prueba_vanilla_8.json` and
`logs/20261021_171341_9c0e36b4cea2.jsonl` record `failed`, two successful calls and
25.187 seconds. Original's plans were rejected for `unexpected_clarification_basis` then
`clarification_basis_required`. No specialist, data tool or independent review ran. The
planning update above follows this failure; the saved run is preserved unchanged.

Eleventh-run observation, 2026-10-22: `apinex_prueba_vanilla_11.json` and
`logs/20261022_185013_34573b500c0b.jsonl` record `complete`, 9 successful calls
(Original 3, Vanilla 4, ZeroSugar 2), 172.812 seconds and one candidate. Source coverage,
hashes, excerpts and aggregation matched 13 comments (8 positive, 2 negative, 3 mixed)
in the read-only audit. Vanilla repaired one nonliteral excerpt; ZeroSugar repaired an
F2 citation submission, then accepted all eight blocks. Requested literal examples were
still absent from both visible answers, despite being present in attached evidence. The
verifier's completeness rationale incorrectly treated them as displayed. No Original
correction pass ran. Synthesis also blurred favorable recognition with access concerns.
The deliverable list was not persisted by the diagnostic allowlist, so its contents cannot
be reconstructed. This exposed review/trace limitations, not validated classifier quality.
The selected 2026-10-23 update follows this result. Preserve run eleven; a later authorized
live attempt should use a fresh filename such as `apinex_prueba_vanilla_12.json`.

Tenth-run observation, inspected 2026-10-21/22: `apinex_prueba_vanilla_10.json` and
`logs/20261021_233751_93460f0e607c.jsonl` record `partial`, 12 successful Luna calls
(Original 4, Vanilla 4, ZeroSugar 4) and 228.875 seconds. All 13 comments were classified
(8 positive, 2 negative, 3 mixed; zero neutral/indeterminate); current scoped source IDs,
hashes, literal excerpts and aggregation matched in a read-only audit. They belong to
SUR2134, dated 2026-09-30. Vanilla's batch repaired two nonliteral excerpts; each review
repaired a rating-schema submission. The final review supported all six included blocks
with zero deterministic issues but requested the positive/critical literal examples
missing from the visible answer. Both examples were already in attached evidence.
Original added patterns during its one correction pass but still omitted the examples;
two candidate versions exhausted the revision bound, not the 1000-second allowance.
The reviewer also objected to usable "ask the team:" question phrasing. Semantic labels
remain provisional; this result does not validate the new coordination update. Preserve
run ten and use a fresh filename such as `apinex_prueba_vanilla_11.json` for a later run.

Ninth-run observation: `apinex_prueba_vanilla_9.json` and
`logs/20261021_182928_c61f05bcd469.jsonl` record `failed`, 17 successful calls
(Original 8, Vanilla 9) and 328.235 seconds. Planning passed immediately without needing
normalization. All 13 comments were classified (9 positive, 2 negative, 2 mixed; 0 neutral
or indeterminate). A nonliteral excerpt was corrected on batch attempt two. Vanilla and
Original each had six final-answer rejections and exhausted seven turns; nine of the
twelve rejections were narrative digit matches. Complete evidence was retained but no
independent review ran. These are provisional labels, not validated sentiment accuracy.
The first-stage v3 change above follows this failure; the original artifacts are unchanged.

Offline historical audit: four local artifacts, 13 role executions across Original/Cherry/Vanilla, zero API calls; source review packet at `reports/grounding_audit_before_upgrade.json`. No complete classification labels were preserved in those files, so semantic classifier accuracy is unavailable. Human query/entailment review remains pending; no old narrative result was retroactively certified.

For testing instructions, use [TESTING_AND_RAG.md](TESTING_AND_RAG.md). Run commands from `Agent_Echo/` with the project's Python environment:

```powershell
python -m unittest discover -s tests
python run_agent.py --show-connections
```

The second lists configuration without making model requests. Live runs require configured provider access. Reports and incremental execution logs are local evidence; inspect them before reporting outcomes.

## Decisions, proposals, and pending work

- The sixth run was inspected and motivated the repair above. The user deferred live
  repeats, the full suite, token-limit increases and new agents. Any later authorized live
  comparison must preserve run six and use a fresh artifact filename. The
  [historical command](TESTING_AND_RAG.md#next-live-test-sixth-luna-run) remains a reference.

- Preserve the five-role baseline (Discovery is an approved sixth role, plan v10, 2026-11-15) while evaluating answer quality, usefulness, and provider/model fit.
- The user wants evidence-grounded conclusions and useful partial results when independent findings survive a component failure.
- The existing decision document historically deferred UI and enterprise integration. The group's local UI is now available as recorded above; enterprise integration remains deferred. Dedicated recommendation/planning/execution/monitoring roles are proposals, not implemented agents.
- The existing [brainstorming and decisions document](../echo_brainstorm_resumen_y_decisiones.md), reviewed 2026-10-17, already records architecture, reviewed live examples, limitations, and candidate extensions. It is the detailed source for those discussions; do not present every proposal as approved. This source is present locally but currently ignored by Git, so another checkout may not contain it.
- The current model-selection discussion is exploratory. Compare the same representative HR questions and inspect tool correctness, cited findings, unsupported claims, total task cost, and latency before choosing.

## Reading map and maintenance

| Need | Start here |
| --- | --- |
| Complete reference inventory and maintenance rules | [DOCUMENTATION_MAP.md](DOCUMENTATION_MAP.md) |
| Roles and worked examples | [AGENT_ROLES.md](AGENT_ROLES.md) |
| Scope/review/partial-result behavior | [WORKFLOW_RELIABILITY.md](WORKFLOW_RELIABILITY.md) |
| Setup and live/offline/RAG evaluation | [TESTING_AND_RAG.md](TESTING_AND_RAG.md) |
| Provider assignments and adapters | [connections.json](connections.json), [connections.py](agents/connections.py), [model.py](agents/model.py) |
| Product discussion and proposed extensions | [Existing decisions document](../echo_brainstorm_resumen_y_decisiones.md) |
| Dataset/import documentation | [files_update/README.md](../files_update/README.md) |

Read the orientation documents once per chat when Echo work first becomes relevant, unless their contents are already available in the chat context. Reuse that orientation for subsequent questions; reread only relevant sections if the documents change or verification is needed. Additional source files and other chats are consulted only as needed for the current request.

Update only affected sections after material changes, with a review date and source. Keep live observations separate from planned tests. This file is project documentation, separate from Codex's machine-local generated memories.

Documentation review, 2026-10-21: reconciled setup/profile precedence, selective Lime
execution, batch retries, literal citations, current test history and the next live case
across current guides and local background. Historical classroom inspection dates and
license notices were preserved. This review changed documentation only; no new API call,
runtime feature or measured accuracy result was introduced.

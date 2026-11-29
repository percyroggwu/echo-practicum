# Audit fix list: chart pipeline and Discovery, 2026-11-28

This is a companion to `AUDIT_HANDOFF_2026-11-28.md`. It lists every fix made or proposed since the last
commit on branch `chart-pipeline` (`1cd2b8d`). Each fix carries the logged Live run that motivated it.

- **Applied:** 10, uncommitted (§1).
- **Proposed:** 6 (§3). After the audit review, 5 are applied, plus the Retry-After change and two cosmetic
  fixes (§5). P4 stays off, as the auditor advised.

Paths are relative to `Final_Project/Agent_Echo/`. Logs are in `reports/logs/<log_id>.jsonl`, with details in
`reports/logs/details/<log_id>/`. UI runs are in `Echo_UI/runs/<ui_id>/`.

## 1. Applied, uncommitted (10)

### 1.1 Third chart fix, after Live round 2 (3)

| # | Fix | Files | Evidence |
|---|---|---|---|
| A1 | The SQL authorizer allows reads with `database=None` (CTEs and COUNT(*)). Real tables must still be in `main` and authorized, and `sqlite_master` stays denied | `agents/tools.py` `_authorize` | A valid long-format bar query was rejected as "not authorized" (round 2, bar 18:47). Replayed after the fix, it validates |
| A2 | Code appends a "CHART DATA" task to every Cherry delegation when Lime is planned, giving the row shape per chart kind. After a Cherry-owned chart failure, the task carries Lime's reason | `agents/original.py` `chart_data_task`, `CHART_SHAPES`, `delegate` | Round 2: wide rows, an unbinned histogram, and a pivot plus top-16 heatmap asked for by Original |
| A3 | A heatmap may have up to 100 cells (`HEATMAP_ROWS`) and 36 x categories. Code puts the larger category on x | `agents/lime.py`, `agents/chart_export.py` | Round 2 heatmap: 84 rows (31 teams x 3 months) exceeded the old caps |

### 1.2 Pre-Live audit fixes, from the auditor's P0/P1 list (7)

| # | Fix | Files | Evidence |
|---|---|---|---|
| A4 | Live preflight: a startup `ECHO PREFLIGHT` line, `GET /api/health` (database, range, `live_config_ok`, no secrets), and HTTP 503 on a Live start with missing config | `Echo_UI/backend/app.py`, `Echo_UI/README.md` | `20261129_001029`, `20261129_003207`: `missing_configuration` on the legacy range |
| A5 | No team metric on a person question. `cross_team_contributions` is dropped from the plan when people are resolved (`team_metric_dropped`), and Cherry's `run_metric` refuses it | `agents/original.py`, `agents/cherry.py` | `jonah2_2`: team totals attributed to Jonah |
| A6 | Titles do not identify teams. A query is rejected when it has 3 or more `Project_Name`/`Work_Title` filters, or a title literal equal to a team name | `agents/tools.py` `execute` | `jonah2_3`: 16 and 32 `LIKE '%Sales%'`-style keywords. Replayed, every query is rejected |
| A7 | On the legacy database the subject check stays off, as before; the run logs `subject_check_skipped` | `agents/original.py` | Auditor P0-4 |
| A8 | `declined_key` is computed after the chart data task is appended | `agents/original.py` `delegate` | Auditor P1-5 |
| A9 | Whole-word matching in `CHART_SHAPES` and `CHART_REQUEST`. "deadline", "scattered", "pieces" and "charter" are no longer chart requests | `agents/original.py`, `agents/chart_export.py` | Auditor P1-6 |
| A10 | Mixed units on one axis are rejected; owner Cherry, one query per unit | `agents/lime.py` `validate_visuals` | Replay: contributions and hours on one axis validated. **This fix caused a regression; see P1** |

Tests: 121 tests in 8 touched modules, OK. They use scripted models only.

## 2. Live round 3, after the applied fixes (6 runs, 2026-11-28 20:06-20:14 local)

| Run (UI id) | Question | Status | Wall s | Input tokens | 429 waits | Cause |
|---|---|---|---|---|---|---|
| `9ff983` | Bar: Jonah vs team | partial | 59 | 78k | 0 | HTTP 400: duplicate correction ID (P2) |
| `367df1` | Bar: Jonah vs team | complete | 37 | 45k | 0 | Clean: 2 queries, 2 charts. Discovery wrongly rejected Jonah (P5) |
| `ad3dc1` | Bubble | complete | 52 | 94k | 1 / 20 s | Correct; bubbles unnamed |
| `66042c` | Histogram | complete | 40 | 90k | 0 | Correct, 4 h bins |
| `5d677a` | Histogram | complete | 54 | 106k | 0 | Correct, 2 h bins; same 174 contributions |
| `89fcc9` | Heatmap | partial | 327 | 355k | 11 / 220 s | A10 false positive (P1); Discovery failed on 429 (P4) |

The applied fixes behaved as intended: `team_metric_dropped` was logged in both Jonah runs, and no `Project_Name`
query was used.

**Rate limit.** The provider message is "exceeded token rate limit" (tokens per minute, Azure gpt-5.4, eastus2).
- A rejected request uses no tokens, but each wait costs 20 s.
- In the heatmap run, 25 successful calls averaged 14k input tokens each. Original, Cherry, Lime, ZeroSugar
  and Discovery share one quota.
- The extra repair rounds caused by P1 (8 Cherry, 4 Lime and 6 ZeroSugar calls) pushed the run over the limit
  about every 25 s.

## 3. Proposed, not applied (6)

| # | Problem (evidence) | Proposed fix | Files |
|---|---|---|---|
| P1 | **A10 false positive.** `UNIT_WORDS` matched team names: "Accounting Operations" and "Enterprise Accounts" as count, "HR Business Partners" as hours. A valid 84-cell heatmap was rejected, Lime declined twice, and Original asked Cherry for a "top 12" (`89fcc9`, `20261129_011418_fb7fb1ef059a`) | Whole-word unit keywords. Flag a column only when **every** label names a measure, or when the column is a `Metric`/`Measure` column | `agents/lime.py` |
| P2 | **HTTP 400, duplicate correction ID.** ZeroSugar's support phase raised "chart missing" with `obligation_ref` `C_<id>_chart`, and Original appended its own chart correction with the same ID. The `submit_answer` schema listed it twice in `required`. The run ended with 14 calls left (`9ff983`, `20261129_010625_a145c53bf9a1`) | Original's code chart correction replaces any reviewer correction with the same ID | `agents/original.py` |
| P3 | **Histogram bins vary by run** (4 h vs 2 h bins, one with an open "20+" bin). Both are correct | The CHART DATA task asks for equal-width bins with no open-ended last bin | `agents/original.py` `CHART_SHAPES` |
| P4 | **Discovery fails on a 429.** Selection and judgment each got one 429, and Discovery stopped after 0.4 s ("Discovery couldn't finish", 5 of 35 reviewed). Plan v10 gives Discovery no 429 retries and no pacing (`DISCOVERY_OVERRIDES`) | Discovery inherits its base profile's request pacing and 429 retries (the same shared pacer as the other agents), within its 120 s per-call cap. This changes a plan v10 decision | `agents/connections.py` |
| P5 | **Discovery rejected Jonah as `no_hidden_work`** while his Q2 records show 7 of 8 cross-team items with no recorded recognition (`367df1`, `20261129_011323_1587bd55ec07`). The code check that forces one re-judgment covers only `already_recognized`; in `9ff983` that reason was used, the check fired, and the retry produced a finding | `disputed_rejections` also covers `no_hidden_work` when a visible cross-team item has no recorded recognition; update the retry hint | `agents/discovery_checks.py`, `agents/discovery.py` |
| P6 | **Empty Discovery section** on no findings or failure | Show code-computed facts for the people reviewed, for example cross-team items in the period and how many have no recorded recognition, labelled as code facts. No model text. Not designed in detail yet | `agents/discovery.py` (section), `Echo_UI/frontend/src/manager/DiscoverySection.tsx` |

Also seen, not proposed yet:
- Bubble points carry no team label in the chart or the CSV.
- The y-axis reads "Hours · Hours".
- Token-per-minute pacing remains the main time cost on long runs.

## 4. Points for the auditor

1. **P4** reverses a plan v10 rule ("a 429 ends as failed_provider and is refunded instead of waiting"). Check
   that a paced Discovery cannot delay Original's own calls beyond today's behaviour. Both share one pacer per
   credential.
2. **P5** widens a model-output check. It costs at most the one shared retry, and the model's second answer still
   stands, recorded in `internal.disputed_rejections`.
3. **P6** puts code facts in a section that today holds only model findings checked by code. Check the labelling
   and that it never repeats Original's answer.
4. **A10/P1** are keyword heuristics, marked with a `shortcut:` comment in the code.
5. All tests use scripted models. Only a Live round shows model behaviour.

## 5. Applied after the audit review (uncommitted)

The auditor agreed with §3, put P1 first, and advised against P4. These changes follow that review. Each was
replayed against the logged run behind it.

| # | Change | Files | Replay or test |
|---|---|---|---|
| P1 | Unit keywords match whole words only, and a label column counts as measures only when **every** label names a unit kind | `agents/lime.py` | The real heatmap SQL2 from `89fcc9` (84 rows, 31 teams) now validates. `9ff983`'s mixed contributions/hours bar is still rejected (owner Cherry). `367df1`'s two bars still validate |
| P2 | Original's code chart correction replaces any reviewer correction with the same id | `agents/original.py` | A regression test fails without the fix |
| P3 | The histogram data task asks for equal-width, closed bins with no open-ended last bin | `agents/original.py` `CHART_SHAPES` | Prompt text; needs a Live run |
| P4 | **Not applied.** Discovery keeps no 429 retries; P6 covers its failures | none | none |
| P5 | `disputed_rejections` also covers `no_hidden_work` | `agents/discovery_checks.py`, `agents/discovery.py` | Replaying `367df1`'s pool and Jonah's logged rejection now spends the retry |
| P6 | `record_facts` gives per-person code counts from the pool: distinct contributions to other teams, how many have no recorded recognition, help threads, and partner teams. The UI shows them when Discovery finds nothing or fails, labelled "From the records (computed by code, not judged)" | `agents/discovery_checks.py`, `agents/discovery.py`, `Echo_UI/backend/app.py` (`discovery_view` allow-list), `Echo_UI/frontend/src/lib/api.ts`, `DiscoverySection.tsx` | `367df1` replay: Jonah Meyer, 8 contributions, 7 unrecognized, 7 partner teams, the same 8 as the answer. A first version counted pool items (14 for Jonah: a contribution, its feedback and its threads); it was changed to distinct contributions |
| R1 | 429 wait: with a provider Retry-After (`retry-after-ms` or `retry-after`), wait max(header, 5 s); without one, keep the 20 s exponential fallback. The log records `retry_after_header_seconds` | `agents/model.py`, `agents/request_pacing.py` | `tests.test_request_pacing` |
| C1 | Bubble and scatter points show their label column in the UI tooltip, the SVG and the CSV | `agents/chart_export.py` `label_column`, `Echo_UI/backend/app.py` `chart_table`, `Charts.tsx` | `tests.test_ui_chart_exports` |
| C2 | The axis caption drops the unit when the y label already contains it ("Hours · Hours") | `agents/chart_export.py` `axis_caption`, `Charts.tsx`, `AnswerBubble.tsx` | `tests.test_visuals_rag` |

**Tests.** These 8 modules pass, and the frontend build succeeds (`test_agents` last passed before this round; `tools.py` was not changed in it):
- `test_discovery_phase3`, `test_ui_live_story`, `test_discovery_t65_runners`;
- `test_visuals_rag`, `test_ui_chart_exports`, `test_request_pacing`;
- `test_workflow_scenarios`, `test_cherry_chart_rules`.

**Limits.**
- `record_facts` counts come from the pool, which holds up to 8 items per person on team questions. The UI says "in
  the records reviewed".
- The Label column is not yet in the Excel, Power BI or Tableau exports.
- R1 is a guess until the next Live round logs what Azure actually sends.
- Settings left to the owner, in the private connection config: `max_output_tokens`, `request_interval_seconds`, and
  any per-role model split.

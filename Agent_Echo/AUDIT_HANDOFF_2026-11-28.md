# Audit handoff: Discovery, single-employee answers and the chart pipeline, 2026-11-15 to 2026-11-28

This file maps the work done since the last handoff (`AUDIT_HANDOFF_2026-11-10.md`), with the
evidence behind it and the points that need a second look. It has three parts:

- **Part A.** Discovery, the sixth agent, and how it relates to Original and ZeroSugar (PR #9).
- **Part B.** Single-employee answers (the Jonah case), the Live answer card and manager sign-in
  (PRs #9-#12).
- **Part C.** The Cherry-Lime chart pipeline (branch `chart-pipeline`, no PR yet).

The decision record is `PROJECT_CONTEXT.md`, newest first. The git root is `Final_Project/`.
Paths are relative to `Final_Project/Agent_Echo/` unless they start with `Final_Project/` or
`Echo_UI/`.

## Merged history

| PR | Merge | Branch | Commits |
|---|---|---|---|
| #9 | `ae1aff5` | `discovery-phases-0-5` | `661c947` phases 0-5; `fcbf7c3` phase 6 tests, scorer, T6.4 fixes R1-R7; `4fb218e` T6.5 tooling; `7372152` discovery_v1 generator; `b172991` Jonah name fix; `0afc67a` follow-up fixes P1-P4, P6; `9866c48` status; `c0ff87f` merge of main |
| #10 | `f493e63` | `live-story-ui` | `8a5ceb0` Live answer card from evidence, manager sign-in, period parser |
| #11 | `b912154` | `ui-discovery-polish` | `68edef3` Simulation note dropped, agent-map seat |
| #12 | `24920c4` | `live-story-ui` | `9bd1fad` specialist rebuild after narrowing; `783b1e7` Live brief format; `b16e495` already_recognized check, soft recognition gaps |

# Part A. Discovery

## A1. Design (plan v10)

The plan is `DISCOVERY_SCOPE_AND_PLAN_v10_2026-11-15.md`. Its tasks and acceptance criteria are
in `WORK_BREAKDOWN_DISCOVERY.md` §12.

- **What it is.** Discovery is a sixth, model-based role in its own small class
  (`agents/discovery.py`). It is not a `Specialist`, and Original cannot delegate to it.
- **Job.** It looks for cross-team work by the manager's people that the manager may not have
  seen, and reports at most 5 findings with template drafts (thanks notes, actions).
- **Calls.** At most 3 logical calls: a selection call, a judgment call and one shared schema
  retry. Each call is capped at 120 s, with a 135 s backstop and `max_retries: 0`.
  `DiscoveryTimeout` is its own exception.
- **Pool.** 5 people are chosen by code (lowest satisfaction scores) and 5 by the selection call
  from a factual summary. There is no coded ranking (user decision, 2026-11-15).
- **Facts checked by code.** `agents/discovery_checks.py` checks every finding against the
  records: the IDs exist, the person is in the pool, and the contribution and its dates are
  real. Code fills `employee_names`, `contribution_id` and `contribution_date` (`8a5ceb0`).
- **Data.** Discovery runs only on `data/echo_discovery_v1.db`, fixed range 2025-10-01 to
  2026-06-30. It is selected with `run_agent.py --database discovery_v1` or, in the UI, with
  `ECHO_DATABASE=discovery_v1`.
  - The pack `files_discovery_v1/` has 14 new tables with planted cases. P5 is Jonah Meyer,
    E0001, in M14.
  - The pack and database are not in git (over 100 MB). `data_discovery/` rebuilds them
    byte-identical (`7372152`, `data_discovery/README.md`).
- **Follow-up.** Manager actions (accept or edit a draft) are stored in
  `Echo_UI/cache/manager_actions.db`. Follow-up over July to September is Python code over
  seeded records, labelled as a simulation (`Echo_UI/backend/followup.py`).
- **Out of scope.** Vague questions ("How is my team doing?") get a clarification asking for a
  metric, and Discovery does not run. Questions about another team are rejected.

## A2. Relation to Original and ZeroSugar

This is the main boundary to audit.

- **Original receives nothing from Discovery.** Discovery's result lives in
  `AgentResult.discovery`. Its rendered text lives in `discovery_section.rendered`, never in
  `answer`. Original's drafts, ZeroSugar's review and the acceptance decision do not see it.
- **Not reviewed by ZeroSugar.**
  - The section is appended after review and labelled "Found by the Discovery agent · facts
    checked by code".
  - ZeroSugar stays at `review-v8`, unchanged.
  - The only check on the section is code (A1, facts checked by code).
- **One fixed line links the two (P2).** A section with findings adds a fixed sentence: it reads
  the collaboration records separately from the answer above. Original's answer and
  Discovery's findings can therefore disagree. The `jonah2_3` live run did.
- **Shared inputs, not shared outputs.**
  - Both use the subject check's result (team, person, period). The resolved period narrows
    Original's scope and sets Discovery's period (Part B).
  - `resolved_people` reaching Cherry comes from the code subject check, not from Discovery.
- **Runs beside Original (P6, `0afc67a`).**
  - Discovery runs in its own thread with a copied context, started after the subject check.
    `run()` joins it before attaching the section. This supersedes the plan's "before the drafts
    loop".
  - Its calls and costs go through `call_ledger` (`agents/runtime.py`). Its model use is
    refunded (`refunded_models`), and no clock is paused (`paused_seconds` 0), so Original keeps
    its full budget.
  - `RunBudget`, the run log and the capture are guarded by locks.
  - An unexpected Discovery error goes through `workflow_failure` with stage `discovery`, and
    Original's reviewed findings are kept.
- **`already_recognized` check (`b16e495`).**
  - Live run 2026-11-18 19:40 UTC rejected Jonah as `already_recognized` while 7 of 8 Q2
    cross-team items had no recorded recognition.
  - Now such a rejection, contradicted by a visible unrecognized item, spends the one retry with
    a note. If the model repeats it, the rejection stands, and
    `internal.disputed_rejections` records the disagreement.

## A3. Evidence

- **Offline.** Phase reports 2-6 (`DISCOVERY_PHASE*_OFFLINE_REPORT_2026-11-16.md`) and the T6.4
  review (`DISCOVERY_T64_REVIEW_2026-11-16.md`, fixes R1-R7).
- **Live T6.5, M14.** `DISCOVERY_T65_LIVE_REPORT_2026-11-17.md`.
  - The 2026-11-17 round had 10 runs: 8 accepted, 2 partial. Discovery stayed within its rules
    in all 10 (at most 2 calls, refunded, code-checked).
  - On the "hidden" question it found E1412 and E0135 in 4 of 4 runs and E0001 in 2 of 4. Decoy
    E1254 was never found.
  - The fix2 round on 2026-11-18 had 12 runs: 10 complete, 2 partial (Cherry declined).
- **Open (D1).** Aggregate answers to "who" or "what work" questions. Proposals A-F are not
  approved.
- **Accepted by the user.** Gate 7's pool recall (77%) is not critical. Gate 8 and D8 are
  skipped. E1183 is accepted as noise. The section shows on every in-scope answer, even off-topic
  ones.

## A4. Points to check

1. Nothing in Original's prompt, context or review input can carry Discovery output. Check the
   thread's copied context and `run()`'s join.
2. Refund accounting under concurrency: the locks on `RunBudget`, the log and the capture, and
   that `refunded_models` equals Discovery's actual calls.
3. The section is unreviewed model text bounded only by code checks. Check that
   `discovery_checks.py` rejects a finding whose IDs or dates are not in the records.
4. The `disputed_rejections` retry uses the single shared retry. A schema error after it cannot
   be retried.
5. The manager actions store has no authentication of its own (synthetic data only).

# Part B. Single-employee answers, Live answer card and sign-in

The driving case is "What work has Jonah done for other teams...?" (M14, Jonah Meyer, E0001).

## B1. Changes in Echo (`Agent_Echo/`)

- **Resolved people reach the specialists (`b172991`).**
  - Before the fix, Cherry queried `Employee_Name = 'Jonah'`, found no rows, and the answer
    said Jonah had none. The subject check had resolved E0001, but the ID never reached Cherry.
  - Now Original keeps `resolved_people` (ID and full name) and adds it, with a note to filter by
    `Employee_ID`, to every Cherry and Vanilla task (`agents/original.py`, `delegate`). Team
    questions get nothing extra.
- **The question's period always applies (P3, `0afc67a`).**
  - After the subject check, Original narrows `self.scope` to the resolved period (for example
    Q2 2026). Cherry, Vanilla (including sentiment), Lime, ZeroSugar and the answer all use it,
    and `scope_narrowed` is logged.
  - The caller's window is kept in `full_scope` and restored on every run.
- **Period parser (`agents/discovery_tools.py`).**
  - It reads "the second quarter of 2026" and "Q2 of 2026" (`0afc67a`).
  - It reads "Q2 2026 (April 1 to June 30, 2026)", "April 1 to June 30, 2026" and "between
    October 2025 and June 2026" (`8a5ceb0`).
- **Specialist rebuild after narrowing (`9bd1fad`).**
  - Planning builds Cherry on the full window to read survey dimensions. After narrowing,
    Original kept that Cherry, so every `ask_cherry` failed `specialist_scope_binding` until the
    32-call limit (live run 2026-11-18 15:41 UTC).
  - Narrowing now closes and drops the built specialists. A regression test fails without the
    fix.
- **Schema note (P4).** `describe_schema` defines `Home_Team` and `Beneficiary_Team` and says
  not to infer the benefited team from project titles (`agents/tools.py`).
- **Declined specialist (P1).** `safe_follow_up` says the specialist declined and that part was
  not analyzed (`agents/findings.py`). A decline still blocks acceptance.
- **Metric v2 (`8a5ceb0`).** `cross_team_contributions` adds praise reach, unnoticed counts and
  hours, people, top-3 share and own-team recognition. Cherry's contributions copy exposes
  `Effort_Hours` and `Team_Goal_ID`.

## B2. Changes in the UI (`Echo_UI/`)

- **Live answer card (`8a5ceb0`).**
  - `backend/presenter.py` builds the card from supported Echo evidence only: headline, tiles,
    journey, triangle, meaning, impact, watch, examples, actions and next steps.
  - Five suggested questions send a fuller prompt with a default period.
  - The clarification card offers metric buttons.
- **Soft recognition gaps (`b16e495`).** The "helping elsewhere does not count" conclusion needs
  a gap of at least `RECOGNITION_GAP_POINTS` = 5 points between cross-team and own-team
  recognition. Smaller gaps read "about as often".
- **Brief format (`783b1e7`).**
  - Label lines become headings, and work excerpts fold into "Supporting records".
  - Text-record citations show as chips.
  - The date line shows the scope Echo used (Q2 2026 when the question names it), not the
    request's full range.
- **Discovery display.** It shows compact person cards and has a seat on the agent map. With no
  findings, it shows one plain line and the people reviewed. The Simulation note was dropped
  (`68edef3`).
- **Manager sign-in (`8a5ceb0`).** This came from a teammate's repository
  (kavurutanya-04/echo_practicum_UI).
  - `backend/auth.py` uses PBKDF2-SHA256 with 200,000 rounds and an 8-hour HttpOnly
    `SameSite=Lax` cookie.
  - An ASGI gate covers `/api/managers/<id>/...`, `/api/manager/<code>`, `/api/recordings` and
    `POST /api/runs`.
  - The demo password files stay local and gitignored.

## B3. Evidence

- **`jonah2_2` and `jonah2_3` (2026-11-17, after `b172991`).** Both filter by
  `Employee_ID = 'E0001'`. Only `jonah2_2`'s answer agrees with Discovery (Customer Renewals).
- **The fix2 round.** It checked P3 (`scope_narrowed` to Q2 on the hard sentiment question) and
  P4 (`Beneficiary_Team` used, not project titles).
- **`9bd1fad` and `b16e495`.** Each fixed a failure seen in a logged live run (15:41 and 19:40
  UTC, 2026-11-18). Each has a regression test; neither had a live rerun recorded in the docs.
- **Tests.** 535 OK, 4 skipped, at `8a5ceb0` (`tests/test_ui_live_story.py`,
  `tests/test_discovery_t65_runners.py`).

## B4. Points to check

1. **Sign-in gaps.** These are known and by design, but they need an owner's decision before any
   non-demo use.
   - When nobody is signed in, a request with the header `X-Echo-Console: 1` passes the gate.
     Any client can send that header.
   - `GET /api/runs/{id}` and its files, charts and events are not team-gated. A run ID is
     enough to read a run.
2. **Narrowing restores `full_scope` on every run.** Check a clarification resend and a
   Discovery run that start from an already narrowed scope.
3. **`presenter.py` builds manager-facing text in code from evidence fields.** Check that every
   number on the card traces to a cited evidence row, and that `RECOGNITION_GAP_POINTS` = 5 is
   the wanted threshold.
4. **Period parser.** Ambiguous phrasings, such as a month range crossing a year without the
   year, are untested.

# Part C. Chart pipeline

## C1. Scope and working rules

- **Goal.** Live answers that ask for a chart should get a correct chart from Cherry's SQL rows
  (Cherry = SQL agent, Lime = chart agent, Original = coordinator, ZeroSugar = reviewer). When no
  chart can be made, the answer should say why, without burning the call budget.
- **Branch.** `chart-pipeline`, cut from `main` at `24920c4` and pushed. No PR yet.
- **Live runs.** The owner runs them from the UI. Outputs stay local and gitignored:
  - `Echo_UI/runs/<id>/` holds meta.json, artifact.json and console.txt.
  - `reports/logs/<id>.jsonl` is the execution log.
  - `reports/logs/details/<id>/` holds exchanges.jsonl and checkpoints.
- **Tests.** Only the touched modules are run; the owner forbids the full suite. pytest is not
  installed, so the modules run with `unittest`. Commands are in
  `TESTING_AND_RAG.md#chart-pipeline-checks`.
- **Privacy.**
  - Validator messages carry field names, column names, counts and row indices, never row values
    or the model's submitted text.
  - The `chart_planning_failed` log event keeps the category and owner only.

## C2. Timeline of changes

| Commit | Date | What | Status |
|---|---|---|---|
| `774cfef` | 11-18 | Chart export uses the result's narrowed scope (`run_agent.py`). It fixed a `visual_source` failure after acceptance | Kept |
| `4c5298c` | 11-18 | A per-case Cherry prompt pattern ("Compare Jonah..."). It told Cherry to use `YYYY-MM`, which contradicted Lime's line rule | Deleted by `a422a2a` |
| `a422a2a` | 11-24 | First general fix: shared chart contract, owner-routed validator errors, memo, stop rules, honest UI note | Kept, then amended |
| `dff3a28` | 11-25 | Docs and the planned Live round | Docs |
| `d9530c3` | 11-28 | Merge of `origin/main` (PR #14, agent-map UI). It is not chart work but touches `Brief.tsx`, `AnswerBubble.tsx` and `app.py` | Check that the chart note survived (it did) |
| `1cd2b8d` | 11-28 | Second fix: 8 chart kinds, several charts per answer, ZeroSugar no longer judges chart layout | Kept |
| *uncommitted* | 11-28 | Third fix: SQL authorizer bug, code-written chart data task for Cherry, heatmap caps and orientation | To commit |

### C2.1 `a422a2a`: first general fix
- **Shared contract.** It lives in `agents/chart_export.py`: `KINDS`, `LINE_X`, `MAX_ROWS` 48,
  `MAX_SERIES` 6 and `time_key`. Lime validates with it, and Cherry's prompt (`CHART_DATA_RULES`)
  is built from it.
- **`agents/lime.py` validator.**
  - It collects every problem into one `ChartError` with an owner: `Cherry` for data shape,
    `Lime` for spec errors.
  - An identical failed resubmission raises `ChartPlanError`.
- **`agents/original.py`.**
  - It memoises chart failures by evidence fingerprint (`chart_outcomes`).
  - It routes the chart correction to the error's owner.
  - It stops the repair loop on `chart_unfixable` and on `budget_reserve`, when fewer than
    `REVIEW_RESERVE_CALLS` = 8 model calls are left.
  - It writes the reason "Requested chart could not be built: ..." and sets
    `visualization.requested`.
  - It adds `chart_requested` to Cherry's context.
- **`run_agent.py`.** The chart export is guarded, so the artifact survives an export failure.
- **UI.** `app.py` passes `requested`. Brief and AnswerBubble show an amber "Requested chart could
  not be built" note.

### C2.2 `1cd2b8d`: second fix, after Live round 1
- **Kinds.** bar, line, histogram, stacked_bar, scatter, bubble, pie and heatmap.
  - Each kind has its own validation and SVG drawing.
  - A new nullable `size` field is used by bubble. Old specs without it still validate.
- **`CHART_REQUEST`.** It moved to chart_export and also matches histogram, scatter, bubble, pie
  and heatmap.
- **Lime.**
  - A NULL denominator is allowed.
  - A requested chart can no longer return `charts=[]`. Lime must chart or decline, with
    `out_of_role` for an unsupported type or `insufficient_evidence` when the data cannot be
    charted.
  - Duplicate and axis-swapped charts are rejected.
  - Up to 3 distinct charts are allowed.
- **Original.**
  - A decline carries its reason and owner. `insufficient_evidence` goes to Cherry.
  - `explain_failure` has a `task_declined` entry, so a decline no longer reads as an
    "execution error".
  - `incomplete()` keeps the reviewed visualization.
  - A repeated chart failure stops the loop when nothing else is pending.
- **`agents/zero_sugar.py`.** This was an owner decision: ZeroSugar never asks to add, merge,
  split or change charts.
  - Code drops chart omissions, matched on the issue text (`chart_omission_dropped`).
  - Code drops Lime layout issues (`chart_layout_issue_dropped`).
  - Only a chart metric that is absent from the evidence, mislabeled or repeated may be flagged.
  - The visualization is always sent to ZeroSugar.
- **Cherry prompt.**
  - Comparisons use one value column plus a group label.
  - Column aliases must not be SQL keywords.
  - Histograms are binned with `execute_sql`.
  - The data shapes for the new kinds are listed.
- **UI.**
  - Every chart is shown, and all 8 kinds are drawn.
  - Excel, PowerPoint, Power BI and Tableau export 7 kinds.
  - Heatmap export returns HTTP 422. A deck keeps a text slide instead of failing.

### C2.3 Uncommitted: third fix, after Live round 2
- **`agents/tools.py` `_authorize`.**
  - It now allows `SQLITE_READ` when `database is None`. SQLite reports a CTE read this way under
    `COUNT(*)`.
  - Real tables must still be in `main` and in the authorized set.
  - `sqlite_master` stays denied (test `test_count_star_over_a_cte_is_allowed`).
- **`agents/original.py` `chart_data_task` / `CHART_SHAPES`.**
  - When Lime is planned, code appends a required "CHART DATA" task to every Cherry delegation.
    The task gives the row shape for the requested kind.
  - After a Cherry-owned chart failure, the task also carries Lime's reason (`last_chart_failure`)
    and "run execute_sql again now".
- **`agents/lime.py` and `agents/chart_export.py`.**
  - Heatmap caps are `HEATMAP_ROWS` 100 cells and 36 x categories.
  - Code moves the larger category to x. This is a presentation-only swap, and it is idempotent.

### C2.4 Uncommitted: pre-Live audit fixes

These come from the auditor's P0/P1 list, and each was checked against the logged run behind it.
Details are in `PROJECT_CONTEXT.md` ("Pre-Live audit fixes").

| Point | Fix | Where |
|---|---|---|
| P0-1 server config | Startup `ECHO PREFLIGHT` line, `GET /api/health` (no secrets), and 503 on a Live start with missing config | `Echo_UI/backend/app.py`, `Echo_UI/README.md` |
| P0-2 team metric on a person | Dropped from the plan when people are resolved (`team_metric_dropped`), and refused by Cherry's `run_metric` | `agents/original.py`, `agents/cherry.py` |
| P0-3 team from `Project_Name` | Reject 3 or more title filters, or a title literal that is a team name. The real `jonah2_3` queries are rejected | `agents/tools.py` |
| P0-4 subject check legacy | Behaviour unchanged; logs `subject_check_skipped` | `agents/original.py` |
| P1-5 `declined_key` | Computed after the chart data task is appended | `agents/original.py` |
| P1-6 word boundaries | `CHART_SHAPES` and `CHART_REQUEST` match whole words | `agents/original.py`, `agents/chart_export.py` |
| P1-7 mixed units | Labels naming 2 or more unit kinds, or a `Metric`/`Measure` column, are rejected; owner Cherry | `agents/lime.py` |

Limits:
- The title guard reads inline literals only, so bound parameters and `IN` lists pass. One or two
  keyword filters also pass.
- The unit check is a keyword heuristic (`UNIT_WORDS`).
- `live_preflight` calls the private `ModelRegistry._client`.

## C3. Live evidence

| Round | Code | Runs | Result | Notes |
|---|---|---|---|---|
| Pre-fix, 11-18 23:19 UTC | before `a422a2a` | 1 line | partial | 32/32 calls, 239k tokens, 232 s, Lime 12 calls on one failing spec |
| Round 1, 11-28 16:09-16:41 | `a422a2a` | 7 | 3 charts (2 bar, 1 line); 3 partial | Causes: NULL-denominator rule, `charts=[]` counted as success, decline with no reason, reviewer routing to Original, partial run discarded charts |
| Round 2, 11-28 18:44-18:53 | `1cd2b8d` | 6 | 2 line complete; bar x2, histogram, heatmap partial | Line 33 s / 62k tokens average. The heatmap took 321 s, of which 220 s were 429 waits |

Round 2 causes, each confirmed by replaying logged SQL and rows:
- **Bar 18:47.** A correct long-format query was rejected as "not authorized" (the authorizer bug).
  Replayed after the fix, it returns Jonah 8 vs team 4.97 contributions and 117 vs 57.9 hours,
  over 35 people. `validate_visuals` accepts the bar.
- **Bar 18:49.** Cherry returned one wide row.
- **Histogram.** Cherry answered from the prepared aggregate metric and never binned.
- **Heatmap.** Original asked Cherry for a pivot and a top-16 subset.
- **Repair asks.** In the bar and histogram runs, Original's repair asks offered an exit ("or
  confirm a chart cannot be produced"). Cherry ran no new SQL, and the memo ended the run.
- **Heatmap SQL2.** 84 rows (31 teams × 3 months) exceeded the caps. Replayed with the new caps, it
  validates with teams on x.

## C4. Points to check

1. **Authorizer.** Is allowing every read with `database=None` safe? The assumption is that only
   CTEs, subqueries and COUNT(*) produce it. Attached or temp databases are not reachable:
   `ATTACH` is denied, and the connection is `query_only`.
2. **`chart_data_task`.**
   - It is appended to the delegated question text, and `declined_key` is now computed after the
     append (C2.4).
   - Kind detection is regex over the original request; the first match wins. Whole words only
     since C2.4, so "deadline" no longer matches.
   - Lime's decline reason, which is model text, is passed to Cherry as data.
3. **Heatmap auto-swap.** It mutates the normalized copy of the chart inside `validate_visuals`.
   Export re-validation sees an already-swapped spec, and the swap does not repeat.
4. **ZeroSugar code filters.** A chart-word match in the issue text drops a completeness omission
   unless the text contains "contradict". A genuine non-chart omission whose text mentions
   "plot", "graph" and similar words would be dropped.
5. **Stop rules.**
   - A repeated failure stops only when no non-chart correction is pending.
   - `budget_reserve` = 8 is a guess. It fired in round 2's heatmap because 429 retries are
     paced, not because the calls ran out.
6. **Partial status.** A requested chart that fails forces `revise`, so the run ends partial even
   when ZeroSugar accepts the analysis. This is a deliberate choice; check that it is the
   desired product behaviour.
7. **Exports.** Power BI and Tableau scatter, bubble and pie files were written by hand to the
   format and were never opened in those apps.
8. **Metric definitions.** The team "average per person" differed between the two line runs.
   One used 35 people; the other used only people with cross-team work. That is a Cherry SQL
   choice, not a chart issue.

## C5. Not done

- No Live run on the third fix yet. The owner runs the 7-question round in `PROJECT_CONTEXT.md`
  ("Next Live round").
- No browser check of the UI. Sign-in needs the owner.
- 429 pacing, the main time cost, is unchanged.
- There is no deterministic unpivot of wide rows. The code-written task is expected to prevent
  them.

## C6. Tests

- `a422a2a`: 120 tests in 7 modules.
- `1cd2b8d`: 215 tests in 16 modules.
- Third fix: 188 tests in 12 modules, including `tests/test_agents.py`. OK, 4 skipped.
- Pre-Live audit fixes: 121 tests in 8 modules, including the new `tests/test_ui_live_preflight.py`.
  OK.

All of these use scripted models only, so they prove the plumbing, not live model behaviour.
New test files are `test_cherry_chart_rules.py`, `test_zero_sugar_charts.py` and
`test_ui_chart_exports.py`.

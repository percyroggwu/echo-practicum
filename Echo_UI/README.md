# Echo Console

Current runtime, 2026-10-27: review-v5 uses concise assertion descriptions instead of
literal answer reconstruction. Technical Evidence checks can include assigned assertion
IDs; legacy fields remain readable. New artifacts link private full captures/checkpoints;
the manager projection excludes these details. Phase-only retry is currently a CLI
operation, documented in [capture/resumption](../Agent_Echo/RESUME_AND_CAPTURE.md), not a
new manager workflow. No build, browser test or provider call validated this update.

Current support review, 2026-10-27: review-v4 findings include individual assertion
assessments; this field is optional when reading historical artifacts. The technical
Answer view exposes Evidence checks with claim, sources, judgment and reason. The
manager projection is unchanged. The production build passed; browser interaction and
a new live workflow remain unverified. See the
[runtime contract](../Agent_Echo/WORKFLOW_RELIABILITY.md#assertion-level-support-review-review-v4-2026-10-27).

Current review contract, 2026-10-27: [review-v3 correction judgments](../Agent_Echo/WORKFLOW_RELIABILITY.md#explicit-correction-judgments-after-run-twenty-one-2026-10-27) retain canonical correction states, ratings and reviewed-source identities while code derives states from explicit model judgments. Historical review-v2 and answer replay remain supported; five roles and the manager UI flow are unchanged. Runtime checks and their limits are recorded in the linked testing guide; no UI build or complete workflow validation is claimed here.

A local web interface for the Echo multi-agent prototype. Echo's agents are not modified: every
analysis runs `Agent_Echo/run_agent.py` as a subprocess, so the console gets exactly the same scope
checks, evidence rules and Verifier verification as the terminal. Progress streams to the browser
from Echo's own JSONL execution log.

## Run it

Set up Echo first by following [Important: how to run Echo](../README.md#important-how-to-run-echo) in the root README (virtual environment, `.env`, databases, UI build, server start; Windows and macOS). Alternatively, on macOS/Linux:

```bash
./Echo_UI/start.sh
```

and open http://127.0.0.1:8765. The script installs FastAPI/Uvicorn into `Agent_Echo/.venv`,
installs and builds the frontend (Node 20+ required), and serves the API and the built UI on one
port, bound to localhost only. Use `./Echo_UI/start.sh --no-build` to skip rebuilding.

For frontend development with hot reload, run the backend and Vite separately:

```bash
cd Echo_UI/backend && ../../Agent_Echo/.venv/bin/python -m uvicorn app:app --port 8765 --reload
cd Echo_UI/frontend && npm run dev   # http://localhost:5173, proxies /api to 8765
```

The Windows start command is in the root README (step 7).

## Features

Question startup, 2026-11-18: selecting a suggestion immediately shows the question and a
preparation indicator. Further submissions are blocked while the request is starting and
while its answer is playing. Demo answers may take a few seconds to calculate from the data;
their timeline uses 80 ms per event. A failed start displays its error and permits retry,
without saving an empty chat. These startup behaviors have six offline frontend regression
checks (see [the testing guide](../Agent_Echo/TESTING_AND_RAG.md#ui-question-startup-checks)).

Home office view, 2026-12-02: Home opens on a full-screen 3D office (`OfficeHome.tsx`, `office3d.ts`,
three.js). The manager's team sits in one room and the top six partner teams from `/partners` each have
a room, joined by threads (green: contributions; terracotta: praise not passed on). Hovering or tapping
a room lifts it and lists who helped there and what they did, from the Home recognition list and any
Ping findings; nothing is drawn that the API did not return. Side panels show the visibility totals,
capacity, the agents, who helped and a floor guide; the rest of Home follows below. On Home the
sidebar gives way to a slim top bar. The sign-in step now uses the opening page's green with a white
card. Browsers without WebGL see a short note instead of the floor. Checked with `npm run build` and
the six question-start checks, and visually with fixture data; not yet with the live backend data.

Action Center redesign, 2026-12-02: the Action Center shares Home's top bar (no sidebar) and opens on a dark
olive banner. For an answer's plan it shows the headline's leading number large and a small map from the
manager's team to the teams the actions touch; "Do it for me" sits in the banner. Recognize and 1:1 actions
appear as postcard cards ("People to thank"), the rest as wide cards ("Bridges to build") with the first
count from the action's own text; "What you can do" uses three illustrated cards (`actionLook.tsx`,
`AnswerPlanSection.tsx`, `ActionCenter.tsx`). Same actions, tools and saved records as before. Checked with
`npm run build` and screenshots with fixture data.

Ask Echo start page, same date: shares the top bar and olive banner. The greeting sits left with the question
box and all suggested questions as small chips (plus the guardrail example); the six agents are drawn as a neat
"E" on the right (`askLook.tsx`). Below: "Prepare for a meeting" as three illustrated brief cards and "Recent",
the browser's saved questions with each answer's headline and a link to its plan in the Action Center. Once a
question is open, the answer page and sidebar are unchanged.

Recognize someone, 2026-12-03: olive banner with the person, gift choices as tiles, the note shown as a postcard
with the required own-words line inside it, and a send button that always looks ready. If the person or the
own-words line is missing, pressing send moves to that field instead of sending (`RecognizeTool.tsx`).

Smart Meeting Scheduler, same date: same six steps and rules, in the new look: olive banner with the meeting
and the chosen people, a pill step track, numbered cards, coloured people tiles, olive time slots and place
choices, and the shared buttons (`MeetingScheduler.tsx`, plus card styling in `WeeklyCalendar.tsx` and
`OfficeSpaceFinder.tsx`).

Team Dinner & Event Planner, same date: same four steps and rules in the new look (banner with the event, pill
step track, Lunch/Dinner tiles, a honey "suggested intervention" card with the shared-meal drawing, honey venue
cards and map pins, olive table times, shared buttons) (`TeamEventPlanner.tsx`, `RestaurantMap.tsx`).

Room finder as a 3D office, 2026-12-09: "Find and book a room" and the scheduler's Location step show the office
in 3D, each floor an island and each room a toy diorama (`OfficeRoomPicker.tsx`, `roomOffice3d.ts`, `roomToys.ts`).
Hovering a room (or focusing its pin) lifts it and pops up a card with a turning close-up, its size and
equipment, and why it is or is not free (booked rooms name the next free time). Clicking a free room chooses it;
a booking card shows times around the chosen one and the fit check, and books through the existing flow. Floor
and equipment filters are chips. The same rooms stay as a plain list for keyboards and screen readers; without
WebGL the old floor plan (`OfficeFloorMap.tsx`) is shown. Room data, availability and booking rules are unchanged.

Venue step as a 3D map, 2026-12-09: the Team Dinner & Event Planner's "Choose venue" step shows the streets around
the office as a tilted 3D map, north up (`VenueMap3D.tsx`, `venueScene3d.ts`, `venueToys.ts`). Streets follow the DC
grid around Foggy Bottom (numbered and lettered streets, Pennsylvania, New Hampshire and Connecticut Avenues,
Washington Circle); blocks hold simplified colourful buildings, not real footprints. Each checked restaurant from
`venues.ts` is a toy shop at its address, nudged off the street. Hover a shop or its row in the side list to peek
inside at a table set for the team; click to choose it: it glows, a dotted route along streets and three walkers
appear, and the side panel shows the place, the route, the budget and Continue to review. Walk chips and food tiles
filter the same 42 places as before; the camera fits what is shown and pans to a place hovered in the list. The map moves like a street map: drag to move, scroll (or pinch) to zoom where the pointer is, right-drag (or Shift-drag) to turn, N to reset, 3D to switch between tilted and flat. Without
WebGL the OpenStreetMap view (`RestaurantMap.tsx`) is shown. Venue data and booking rules are unchanged.

Answer pages, same date: the shared top bar replaces the sidebar on every Ask Echo page; "Your questions" in the
top bar opens the question list as a drawer. The olive banner shows the whole question (smaller type for long
questions instead of cutting it off), with the agents' progress, Stop / New question / Executive deck and the
follow-up box (`AnswerBand` in `ManagerApp.tsx`).

- **Ask Echo** — manager scope and date window, offline demo or live models, connection picker
  (any profile from `connections.private.json` when present, otherwise `connections.json`,
  or the explicit per-agent split in `connections.local.json`),
  suggested questions.
- **Live agent pipeline** — the five agents light up as the execution log streams in, with a
  readable event timeline. Offline demos and finished runs can be replayed.
- **Cited answers** — `[SQL1]` / `[survey:CMT…]` citations open the exact query and result rows
  or the anonymous comment in a side panel. Findings show Verifier's supported/withheld status.
- **Evidence, charts, review, sentiment** — SQL with copy and CSV export, interactive charts built
  from Visualizer's evidence-bound chart specs (plus Visualizer's own SVG/CSV files), the seven rubric ratings,
  and stacked sentiment percentages when Text Builder's classifier ran.
- **Runs** — searchable history, delete, and side-by-side comparison of two runs (for example, the
  same question on two models).
- **Your team panel (manager view)** — one slide-out panel with four tabs: *What changed* (latest survey
  quarter compared with the one before), *Goals* (measures saved with "Track next quarter", with their latest
  value), *Gaps* (praised cross-team work with no manager-recognition record; "Mark as thanked" is stored only
  in the browser) and *Team pulse*. Served by `/api/managers/{id}/updates`, which runs scoped read-only SQL
  without model calls and never reads survey comment text.
- **Business-oriented briefs** — each answer adds a "Why it matters" box (risk to engagement,
  retention, delivery or capacity, stated without invented numbers or causal claims), business-framed next steps, and
  metrics to watch that also appear in the Your team panel. The same text goes into the Power BI description.
- **Open a chart in Power BI** — clicking any answer chart (manager view or console) asks first, then downloads a
  zipped Power BI Project (PBIP: PBIR report + TMDL model, generally available in Power BI Desktop since September
  2026) from `/api/runs/{id}/charts/{source}/powerbi.zip`. Extract it and open the `.pbip` file: one page with the
  chart in Echo's pastel theme, the question, findings, limitations, a data table and a privacy note. The plotted
  columns are embedded as a DAX `DATATABLE`, so it opens offline with no data source; nothing else is exported. The
  plain CSV is also available at `/api/runs/{id}/charts/{source}/data.csv`. Generated JSON files are validated
  against Microsoft's published PBIR schemas; opening in Power BI Desktop itself has not been tested here.
- **Open a chart in Tableau or Excel** — the same dialog has an "Open in" dropdown (Power BI, Tableau, Excel; the
  last choice is remembered). Tableau: `/api/runs/{id}/charts/{source}/tableau.twbx`, a packaged workbook (TWB 26.1
  with the chart's CSV inside) that opens on the chart, with the description in the worksheet caption; the XML is
  validated against Tableau's published TWB 2026.1 schema, so Tableau 2026.1 or newer is needed. Excel:
  `/api/runs/{id}/charts/{source}/excel.xlsx` (needs `openpyxl`, in `backend/requirements.txt`): a native Excel chart
  in the pastel palette with the description on the first sheet and the numbers on a Numbers sheet. All three share
  one description (question, findings, why it matters, what to do first, limitations). Neither file has been opened
  in Tableau or Excel here; the Excel file was checked by rendering it in LibreOffice.
- **Layout options** — the suggested questions show the first four when collapsed ("Show N more" brings the rest
  back, however many there are). The Live-round questions show a short label and send the full question. The agents box can be minimized to a one-line strip that still shows which agent
  is working. Both choices are remembered in the browser.
- **Investigations and Present** — a question asked while an investigation is open is added to it as a follow-up;
  **New investigation** (sidebar or the investigation bar) starts a fresh one. Earlier results fold up under the
  latest. **Present** opens `/present/{investigation}` in a new tab: a designed 16:9 deck (cover, agenda, per
  question a findings + chart slide and a "what it means / what to do" slide, actions for the quarter, how it was
  checked) with arrow-key navigation and full screen. **Save as PDF** prints one slide per page; **Download
  PowerPoint** calls `POST /api/presentation.pptx` (needs `python-pptx`) for an editable deck with
  native charts. Slides use only the results' own manager projections; the endpoint refuses runs of another manager.
  Checked here by rendering the .pptx in LibreOffice and the PDF in headless Chromium; not opened in PowerPoint.
- **Team dashboard** — deterministic survey trends and a favorable-% heatmap from Echo's scoped
  data layer. No model calls.
- **Data** — the eleven tables with row counts and the schema dictionary.
- **Connections** — which profiles have keys (never the keys themselves) and an estimated
  free-tier usage meter per model, from Echo's run logs.

## Before a Live round

1. Start the server. It uses the Discovery database (`discovery_v1`) and its fixed range 2025-10-01..2026-06-30.
2. Check the startup line `ECHO PREFLIGHT: database=... range=... live_config=ok|MISSING - ...` or `GET /api/health` (`database`, `range`, `live_config_ok`, `live_config_error`; no secrets).
3. If live config is missing, fill the three variables `GW_AZURE_ENDPOINT`, `GW_AZURE_DEPLOYMENT` and `GW_AZURE_OPENAI_KEY` in `Agent_Echo/.env` (see root README step 4), then restart the server. A Live `POST /api/runs` returns 503 "Live configuration missing: ..." until the check passes; offline and demo runs are unaffected.

## Layout

```
Echo_UI/
  backend/app.py        FastAPI: /api/meta, /api/managers (+ /updates, /pulse), /api/runs (+ SSE events, chart CSV and Power BI project), /api/quota, /api/data
  frontend/             React + TypeScript + Vite, Tailwind CSS v4, Recharts, lucide icons
  runs/                 one folder per console run: meta.json, artifact.json, console.txt, charts/ (git-ignored)
  start.sh              build and serve on http://127.0.0.1:8765
```

## Notes

- The server reads `Agent_Echo/data/echo_discovery_v1.db`. The range is fixed at 2025-10-01 to 2026-06-30: `POST /api/runs` returns 422 for any other or missing dates, and the side panels default to that range. `/api/meta` reports `database` and `fixed_range`.
- The manager picker is a demo scope, not authentication. Do not expose the server beyond localhost.
- The `/api/managers/{id}/actions` endpoints (store: `cache/manager_actions.db`) have no authentication: manager selection is a demo, not a login. The store holds employee names, quotes from other teams' texts and drafts, so it is for synthetic data only and must never hold real data.
- Offline demos always run Echo's fixed scripted recognition review; a typed question is ignored.
- The usage meter counts only calls made through Echo, and Google can change free-tier limits.
- The repository's root `.gitignore` allow-lists top-level folders and does not list `Echo_UI/`.
  Changes to files already in Git are tracked normally, but a **new** file must be added with
  `git add -f <path>`. Never force-add `node_modules/`, `dist/` or `runs/` (see `Echo_UI/.gitignore`).

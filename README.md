# Echo

Echo is a multi-agent people-analytics prototype for managers, built for the GWU Practicum (Gallup employee-engagement case). A manager asks a question about their team in a chat UI; Echo answers from scoped HR and operations data, with citations, charts and an independent review. All employee data is synthetic. Echo supports human review; it does not make personnel decisions.

## Agents

| Agent | Role |
| --- | --- |
| Orchestrator | Plans the analysis, delegates to specialists, writes the answer and coordinates corrections. |
| Data Builder | Numeric evidence through read-only SQL and prepared metrics. |
| Text Builder | Source-linked text retrieval (RAG) and survey sentiment labels. |
| Visualizer | Chooses charts from Data Builder's evidence and exports SVG/CSV. |
| Verifier | Reviews the answer twice (completeness, then evidence support) and routes corrections to their owner. |
| Discovery | Looks for things the manager may not have seen, such as work done for other teams without visible recognition. Its findings are checked by code and appended as a separate section. Runs only on the `discovery_v1` database. |

Unsupported findings are withheld; partial answers say what is missing. Details: [Agent_Echo/AGENT_ROLES.md](Agent_Echo/AGENT_ROLES.md) and [Agent_Echo/WORKFLOW_RELIABILITY.md](Agent_Echo/WORKFLOW_RELIABILITY.md).

## Repository contents

| Path | Contents |
| --- | --- |
| `Agent_Echo/` | Agents (`agents/`), CLI (`run_agent.py`), data import, Discovery data generator (`data_discovery/`), tests and documentation. |
| `Echo_UI/` | Manager UI: FastAPI backend and React/Vite frontend. |
| `files_update/` | The 11 base CSV tables and their schema (`OP_work_requests.csv` uses Git LFS). |
| `data_extensions/` | Goals and self-review tables used by the Discovery data pack. |
| `files_discovery_v1/`, `files_discovery_v1_private/` | Schema and hand-built story inputs for the Discovery data pack. The answer key is for tests and scoring only; it is never loaded into a runtime database or a prompt. |

Not in Git: the databases (`Agent_Echo/data/`, over GitHub's 100 MB file limit; rebuilt below), run reports (`Agent_Echo/reports/`, which hold full model inputs and outputs), and credentials (`.env`, `connections.private.json`).

## Setup (Windows)

Requires Python 3.11+, Git with Git LFS, and Node 20+ for the UI. From the repository root:

```powershell
git lfs pull
cd Agent_Echo
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt -r ..\Echo_UI\backend\requirements.txt
```

Build the databases once (no API calls):

```powershell
.\.venv\Scripts\python.exe import_data.py
.\.venv\Scripts\python.exe -m data_discovery.build_discovery_v1
```

The first creates `data/echo.db`, the source data the second step needs. The second generates the Discovery data pack and `data/echo_discovery_v1.db`, byte-identical on every machine; see [Agent_Echo/data_discovery/README.md](Agent_Echo/data_discovery/README.md). Add `--replace` to `import_data.py` to rebuild an existing database.

On macOS or Linux, use `.venv/bin/python` instead of `.\.venv\Scripts\python.exe`.

## Live model configuration

The default connection is the group's GW Azure resource (`gw_azure`), used by every agent.

1. Copy `Agent_Echo/.env.example` to `Agent_Echo/.env` and set `GW_AZURE_OPENAI_KEY`. Keys go only in `.env`.
2. Copy `Agent_Echo/connections.json` to `Agent_Echo/connections.private.json` and fill in the GW endpoint and deployment. Echo uses the private copy automatically.

Other profiles in `connections.json` are optional experiments; there is no automatic fallback. Both files are Git-ignored; do not share them. Without credentials you can still run the scripted demo and the offline tests.

## Run

**Manager UI.** Build the frontend once, then start the server from `Echo_UI\backend`:

```powershell
cd ..\Echo_UI\frontend
npm install
npm run build
cd ..\backend
..\..\Agent_Echo\.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8765
```

Open http://127.0.0.1:8765. The UI uses the Discovery database (`data/echo_discovery_v1.db`). After a change to `Echo_UI/frontend/src`, run `npm run build` again and reload the page; after a backend change, restart the server. The startup line `ECHO PREFLIGHT` reports whether the live configuration is complete. More in [Echo_UI/README.md](Echo_UI/README.md).

**Command line**, from `Agent_Echo`:

```powershell
.\.venv\Scripts\python.exe run_agent.py orchestrator --manager M14 --demo
.\.venv\Scripts\python.exe run_agent.py orchestrator --database discovery_v1 --manager M14 --start 2026-04-01 --end 2026-06-30 --question "Who on my team helped other teams without that work being visible to me?"
```

The first is a scripted offline demo with real local tools; it does not evaluate model reasoning. The second is a live run; its report and logs go to `reports/`.

## Tests

From `Agent_Echo` (offline, no API calls):

```powershell
$env:PYTHONPATH = ".;tests"
.\.venv\Scripts\python.exe -m unittest discover -s tests
.\.venv\Scripts\python.exe check_release.py --quick
```

`check_release.py --quick` is the pre-live subset. Passing tests do not establish answer quality; that requires inspecting a live run and its review. See [Agent_Echo/TESTING_AND_RAG.md](Agent_Echo/TESTING_AND_RAG.md).

## Documentation

- [Agent_Echo/PROJECT_CONTEXT.md](Agent_Echo/PROJECT_CONTEXT.md): current state, recent live rounds and open decisions.
- [Agent_Echo/DOCUMENTATION_MAP.md](Agent_Echo/DOCUMENTATION_MAP.md): every current guide.
- [Agent_Echo/LIVE_TEST_HISTORY.md](Agent_Echo/LIVE_TEST_HISTORY.md): dated live results.
- [AGENTS.md](AGENTS.md): rules for coding assistants working on this repository.

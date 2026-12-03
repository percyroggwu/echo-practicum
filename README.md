# Echo

Echo is a multi-agent people-analytics prototype for managers, built for the GWU Practicum (Gallup employee-engagement case). A manager asks a question about their team in a chat UI; Echo answers from scoped HR and operations data, with citations, charts and an independent review. All employee data is synthetic. Echo supports human review; it does not make personnel decisions.

## Important: how to run Echo

Follow these steps in order, on Windows (PowerShell) or macOS (Terminal). Run each block from the folder named in the step. Demo mode needs no credentials; only Live mode needs step 4.

**1. Install Python 3.11+ and Node 20+.** Python: https://www.python.org/downloads/ (on Windows tick "Add python.exe to PATH"). Node: https://nodejs.org/ (LTS). Check the versions in a new terminal:

```powershell
# Windows
python --version
node --version
```

```bash
# macOS
python3 --version
node --version
```

**2. Get the project folder.** Unzip the file you received, or clone the repository. Git LFS is not needed. Open the terminal in the folder that contains `Agent_Echo`, `Echo_UI` and `files_update` (called the project root below).

**3. Create the virtual environment and install the requirements.** From the project root:

```powershell
# Windows
cd Agent_Echo
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt -r ..\Echo_UI\backend\requirements.txt
```

```bash
# macOS
cd Agent_Echo
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt -r ../Echo_UI/backend/requirements.txt
```

**4. Add the GW Azure connection (Live mode only).** In `Agent_Echo`, copy the template to `.env` and fill the three values you were given:

```powershell
# Windows (from Agent_Echo)
Copy-Item .env.example .env
notepad .env
```

```bash
# macOS (from Agent_Echo)
cp .env.example .env
open -e .env
```

```dotenv
GW_AZURE_ENDPOINT=https://your-resource.openai.azure.com/
GW_AZURE_DEPLOYMENT=gpt-5.4
GW_AZURE_OPENAI_KEY=your-key
```

The key is private: never commit, post or share `.env` (Git ignores it). Everything else is configured in `Agent_Echo/connections.json`. `Agent_Echo/connections.private.json` is optional, for local experiments only; when present it replaces `connections.json` entirely.

**5. Build the two databases.** From `Agent_Echo`. This takes a few minutes and about 1 GB of disk, makes no API calls and gives the same result on every machine. The first command unpacks `files_update/OP_work_requests.csv.gz` automatically and creates `data/echo.db`; the second needs it and creates `data/echo_discovery_v1.db`.

```powershell
# Windows
.\.venv\Scripts\python.exe import_data.py
.\.venv\Scripts\python.exe -m data_discovery.build_discovery_v1
```

```bash
# macOS
.venv/bin/python import_data.py
.venv/bin/python -m data_discovery.build_discovery_v1
```

Add `--replace` to `import_data.py` to rebuild an existing database. Details: [Agent_Echo/data_discovery/README.md](Agent_Echo/data_discovery/README.md).

**6. Build the UI** (once; `Echo_UI/frontend/dist` is not in Git):

```powershell
# Windows (from Agent_Echo)
cd ..\Echo_UI\frontend
npm install
npm run build
```

```bash
# macOS (from Agent_Echo)
cd ../Echo_UI/frontend
npm install
npm run build
```

After a change in `Echo_UI/frontend/src`, run `npm run build` again and reload the page.

**7. Start the server and open the UI.** From `Echo_UI/frontend`:

```powershell
# Windows
cd ..\backend
..\..\Agent_Echo\.venv\Scripts\python.exe -m uvicorn app:app --host 127.0.0.1 --port 8765
```

```bash
# macOS
cd ../backend
../../Agent_Echo/.venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 8765
```

Open http://127.0.0.1:8765. The server uses the Discovery database by default (no setting needed). In the terminal, the startup line `ECHO PREFLIGHT: ... live_config=ok` means the step 4 values are complete; `live_config=MISSING - ...` says what is missing (Demo still works). `http://127.0.0.1:8765/api/health` shows the same. After a backend change, restart the server. More in [Echo_UI/README.md](Echo_UI/README.md).

**8. Optional: run the offline tests** (no API calls), from `Agent_Echo`:

```powershell
# Windows
.\.venv\Scripts\python.exe -m unittest discover -s tests
```

```bash
# macOS
.venv/bin/python -m unittest discover -s tests
```

Run it from `Agent_Echo`, because the tests import the `agents` package from there.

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
| `files_update/` | The 11 base CSV tables and their schema. |
| `data_extensions/` | Goals and self-review tables used by the Discovery data pack. |
| `files_discovery_v1/`, `files_discovery_v1_private/` | Schema and hand-built story inputs for the Discovery data pack. The answer key is for tests and scoring only; it is never loaded into a runtime database or a prompt. |

Not in Git: the databases (`Agent_Echo/data/`, over GitHub's 100 MB file limit; rebuilt in step 5 above), run reports (`Agent_Echo/reports/`, which hold full model inputs and outputs), and credentials (`Agent_Echo/.env` and the optional `connections.private.json`).

## Run

**Manager UI:** see step 7 above.

**Command line**, from `Agent_Echo`:

Windows shown; on macOS use `.venv/bin/python`.

```powershell
.\.venv\Scripts\python.exe run_agent.py orchestrator --manager M14 --demo
.\.venv\Scripts\python.exe run_agent.py orchestrator --database discovery_v1 --manager M14 --start 2026-04-01 --end 2026-06-30 --question "Who on my team helped other teams without that work being visible to me?"
```

The first is a scripted offline demo with real local tools; it does not evaluate model reasoning. The second is a live run; its report and logs go to `reports/`.

## Tests

From `Agent_Echo` (offline, no API calls):

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests
.\.venv\Scripts\python.exe check_release.py --quick
```

`check_release.py --quick` is the pre-live subset. Passing tests do not establish answer quality; that requires inspecting a live run and its review. See [Agent_Echo/TESTING_AND_RAG.md](Agent_Echo/TESTING_AND_RAG.md).

## Documentation

- [Agent_Echo/PROJECT_CONTEXT.md](Agent_Echo/PROJECT_CONTEXT.md): current state, recent live rounds and open decisions.
- [Agent_Echo/DOCUMENTATION_MAP.md](Agent_Echo/DOCUMENTATION_MAP.md): every current guide.
- [Agent_Echo/LIVE_TEST_HISTORY.md](Agent_Echo/LIVE_TEST_HISTORY.md): dated live results.
- [AGENTS.md](AGENTS.md): rules for coding assistants working on this repository.

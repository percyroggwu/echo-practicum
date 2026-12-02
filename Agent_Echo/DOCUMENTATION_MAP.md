# Echo documentation map

Current guides only. Dated audits, superseded plans, update notes and per-run analyses were removed from the repository on 2026-12-02; they remain in git history.

## Guidance and current state

| Reference | Purpose |
| --- | --- |
| [Workspace guidance](../../AGENTS.md) | Routes Practicum work to Echo. Local parent file, outside the Echo Git repository. |
| [Project guidance](../AGENTS.md) | Rules for the coding assistant maintaining Echo. Echo does not load it as an agent prompt. |
| [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) | Current state, recent live rounds, contracts, decisions and next steps. |
| [Repository README](../README.md) | Clone/setup, repository contents and collaboration. |
| [Application README](README.md) | Running Echo, configuration, artifacts, statuses and data access. |
| [UI README](../Echo_UI/README.md) | Local manager UI and technical console. |

## Operating guides

| Reference | Purpose |
| --- | --- |
| [AGENT_ROLES.md](AGENT_ROLES.md) | Responsibilities, tools, inputs/outputs and boundaries of each role. |
| [WORKFLOW_RELIABILITY.md](WORKFLOW_RELIABILITY.md) | Planning, bounded retries, declines, repair feedback, independent review, release gates and diagnostics. |
| [SOURCE_GROUNDING.md](SOURCE_GROUNDING.md) | Source-bound numeric facts, cited synthesis, literal examples and replay compatibility. |
| [RESUME_AND_CAPTURE.md](RESUME_AND_CAPTURE.md) | Checkpoints, resumption and private capture files. |
| [DELIVERY_RELIABILITY_UPDATE.md](DELIVERY_RELIABILITY_UPDATE.md) and [C1_RELIABILITY_UPDATE.md](C1_RELIABILITY_UPDATE.md) | Delivery and review-reliability contracts with their dated evidence. |
| [TESTING_AND_RAG.md](TESTING_AND_RAG.md) | Offline checks, provider probes, live evaluation, pacing and retrieval inspection. |
| [LIVE_TEST_HISTORY.md](LIVE_TEST_HISTORY.md) | Dated live-run results. |
| [DISCOVERY_PLAN.md](DISCOVERY_PLAN.md) | Discovery plan v10 (2026-11-15); `score_discovery.py` reads its section 8. |
| [GOLD_CASEBOOK_v1.md](GOLD_CASEBOOK_v1.md), [GOLD_V1_RECORD.md](GOLD_V1_RECORD.md), [GOLD_REAL_CANDIDATES.md](GOLD_REAL_CANDIDATES.md) | Frozen human gold cases (hash-checked by `gold_cases.py`), the adjudication record and the real answers they cite. Gold run outputs are in `reports_gold/`. |
| [REFERENCE_VALIDATION.md](REFERENCE_VALIDATION.md) | Classroom reference comparison. |
| [Dataset README](../files_update/README.md) | Source definitions, periods, denominators and privacy assumptions. |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) | Attribution and license text. Preserve as is. |

## Executable configuration and instructions

| Source | Controls |
| --- | --- |
| [connections.json](connections.json) and [connections.py](agents/connections.py) | Shared non-secret settings; a complete Git-ignored `connections.private.json` is loaded when present. |
| [.env.example](.env.example) | Empty key-name template; never actual credentials. |
| [policies.py](agents/policies.py) | Shared rules composed into model calls. |
| [Orchestrator](agents/orchestrator.py), [Data Builder](agents/data_builder.py), [Text Builder](agents/text_builder.py), [Visualizer](agents/visualizer.py), [Verifier](agents/verifier.py), [Discovery](agents/discovery.py) | Role-specific prompts, tools and call paths. |
| [run_agent.py](run_agent.py), [runtime.py](agents/runtime.py), [data_access.py](agents/data_access.py), [grounding.py](agents/grounding.py) | CLI options, execution, source restrictions and deterministic checks. Code is authoritative when prose disagrees. |

## Maintenance rules

1. Verify changed behavior in code/configuration and the relevant result before updating claims.
2. Update `PROJECT_CONTEXT.md` and the affected guides together; update this map when a reference is added, moved or retired.
3. Keep implemented, observed, locally tested and pending-live behavior separate. Keep source-bearing reports local.
4. Check relative links and commands. Documentation-only updates need link/content review, not live model calls.
5. Classroom sources, source datasets, the frozen gold casebook and license text are not edited by documentation maintenance.

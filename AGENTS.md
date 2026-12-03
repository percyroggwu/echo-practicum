# Echo project guidance

This file guides the coding assistant; it is not an Echo runtime prompt. It holds current rules only. History, dated authorizations and live-run evidence live in `Agent_Echo/PROJECT_CONTEXT.md`, `Agent_Echo/DELIVERY_RELIABILITY_UPDATE.md` and `Agent_Echo/LIVE_TEST_HISTORY.md`; find other guides through `Agent_Echo/DOCUMENTATION_MAP.md`.

## Start with a small amount of context

Read this guidance and [Agent_Echo/PROJECT_CONTEXT.md](Agent_Echo/PROJECT_CONTEXT.md) once per chat when Echo work first becomes relevant, unless their contents are already available in the chat context. Reuse that orientation rather than repeating the reading chain for every question. Reread only relevant sections if the documents change or verification is needed, and follow only the links needed for the current request. This applies when opening `Final_Project` directly as well as when working from the parent Practicum workspace.

- Verify current code/configuration before changing behavior. Do not reread the entire repository for each question.
- Keep implemented behavior, observed results, proposals, and unresolved decisions distinct. Do not turn a suggestion from a conversation into an approved implementation. Explain unresolved contradictions instead of silently choosing an older note.

## Roles

- Echo has six roles: Orchestrator, Data Builder, Text Builder, Visualizer, Verifier and Discovery. Echo is the overall system, not an agent. Do not add roles unless the user requests a role change.
- Code names: `agents/orchestrator.py` (`OrchestratorAgent`), `data_builder.py`, `text_builder.py`, `visualizer.py`, `verifier.py`; role ids `DataBuilder` and `TextBuilder`; tools `ask_data_builder` and `ask_text_builder`. Discovery keeps its name.
- Shared model rules live in `Agent_Echo/agents/policies.py`, role-specific instructions in the agent modules, CLI behavior in `Agent_Echo/run_agent.py`. Keep responsibilities and deterministic controls in their existing modules; do not introduce a new policy agent or move role-specific logic into this guidance.

## Contracts to preserve

- Preserve manager/date scoping, read-only data tools, citations, independent finding review, and withholding of unsupported output.
- Orchestrator integrates specialist meaning with presentation autonomy: no mandatory per-question deliverable checklist, and no mandatory template for its internal analysis or manager action proposals. Planned tasks are not automatically user requirements; model judgment evaluates metric relevance. Code retains citations by finding ID. Review corrections persist.
- Verifier runs two reviews (completeness, then support) and separates visible-answer completeness from evidence support. Both reviews and the source/scope controls are required for acceptance of Orchestrator's own text. Do not replace semantic judgment with new wording rules or case-specific language patterns, including sentiment labels (shared `survey-sentiment-v3`).
- Keep objective integrity checks separate from model judgment. Narrative digits, quantifiers and repairable presentation are not proof of false meaning; current source-facts signals go to Verifier without becoming deterministic failures. Retain source/scope, quote-literalness, coverage and structured arithmetic checks. Keep quote-only fallback candidates unverified until review; never infer semantic truth from literal coverage or assertion-alignment diagnostics.
- Current versions: `source-facts-v7` (v1-v6 replay is preserved), `review-v8`, `answer-edit-v2` delivery. Keep role instructions, the answer/replay contract and the review schema aligned, distinguish mandatory corrections from optional suggestions, and retain compatibility for saved answer versions. Preserve old checkpoints and audits; keep identity checks strict and never bypass them to resume under changed code. Legacy phase-only checkpoints stay on their old review version.
- Discovery findings are checked by code, not corrected or reviewed by Verifier. Code appends the Discovery section after review, labelled "Found by the Discovery agent · facts checked by code" (`agents/discovery_section.py`). Replaying old runs is not required for Discovery. Discovery does not claim effects on engagement, retention, burnout, productivity or savings.
- Budgets stay shared and bounded (calls, time, tools, tokens, retries, drafts); do not widen them as a fix. A repair handoff after invalid support submissions is not a completed review and cannot release findings. Preserve phase diagnostics and source-version identity for partial release.
- Update UI projections and export descriptions alongside shared contracts.
- Trace and log metadata must avoid copying questions or source text; short logs and manager projections stay minimized. The separate ignored private detail files capture full inputs, model responses, arguments, tool results and checkpoints, excluding credentials. Preserve parent artifacts, lineage, and scope/source/profile identity.
- Treat supplied data by content, definitions and method; do not presume or warn about synthetic origin. Preserve dataset history.
- Do not invent numbers, missing coverage, causal effects, benchmark results, or successful provider access. Demo and connection tests do not establish analytical quality. A successful-answer claim requires inspecting an actual new run and its completed review; earlier runs and test totals do not validate later changes. Preserve captured runs and use a fresh output filename for any later live evaluation.

## Working rules

- Use English for application code, prompts, project documentation, and manager-facing outputs. Explain work in the user's requested language.
- Credentials belong in the ignored local `.env` or approved process environment. Never read or print keys for orientation. The GW Azure endpoint and deployment also go in `.env`. Other non-secret model/endpoint settings and role assignments belong in `Agent_Echo/connections.json`.
- For code changes, use the checks documented in `Agent_Echo/TESTING_AND_RAG.md` as appropriate, and report what was actually run. Documentation-only changes need link/content review, not live API calls. Respect a user instruction to skip tests, builds or live calls; static review is not functional validation.
- Do not publish to Git or run live model calls unless the user asks for it in the current task.

## Maintain continuity

After a user-authorized change materially affects architecture, configuration, verified results, priorities, or pending decisions, update the relevant section of `Agent_Echo/PROJECT_CONTEXT.md` in the same task. Keep it compact and point to detailed sources rather than copying them.

Use [Agent_Echo/DOCUMENTATION_MAP.md](Agent_Echo/DOCUMENTATION_MAP.md) to find all operating guides, source contracts, dataset documentation and local historical notes. Update affected references together, checking links and obsolete commands. Preserve historical evidence and license notices rather than rewriting every file after each change.

Record dates and evidence for observations. Do not replace detailed source documentation with an unsupported summary.

This guidance and the context file support future chats; they do not automatically import every previous conversation or start background synchronization. Do not edit Codex's generated memory store as part of ordinary project documentation maintenance.

## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.

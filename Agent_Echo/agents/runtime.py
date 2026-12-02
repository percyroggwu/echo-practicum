"""Bounded model/tool loop shared by the two independently configured specialists."""

from contextvars import ContextVar
from dataclasses import dataclass, field, asdict
import json
import re
import threading
import time
import hashlib
from .execution_log import record, error_summary
from .findings import normalize_citations
from .grounding import FactCatalog, answer_schema, render_answer, GROUNDING_VERSION
from .validation import (ValidationError, OutputTokenLimit, repair_feedback, rejection_diagnostic, minimal_value,
                         answer_context, diagnostic_feedback, planning_value)
from .delivery_diagnostics import request_size
from .review_delivery import submission_identity, quote_fallback
from .policies import with_policies
from .request_pacing import check_request_deadline, request_deadline, DiscoveryTimeout, call_deadline as call_deadline_var
from .capture import checkpoint, checkpoint_progress, trace as full_trace, checkpoint_database_identity, workflow_budget, agent_snapshot
from .content import (COUNT_CODES, excerpt_catalog, live_answer_schema, resolve_answer,
                      block_catalog, public_blocks, draft_text_catalog, draft_capacity)
from .model import ModelTurn, ToolCall, usage_observer


def function_tool(name, description, properties):
    return {"type": "function", "name": name, "description": description,
            "strict": True, "parameters": {"type": "object", "properties": properties,
            "required": list(properties), "additionalProperties": False}}


def without_chart_rows(value):
    """Visualizer-only chart_rows must never reach a model prompt."""
    if isinstance(value, list):
        return [without_chart_rows(item) for item in value]
    if isinstance(value, dict):
        return {k: without_chart_rows(v) for k, v in value.items() if k != "chart_rows"}
    return value


def without_rows(value):
    """Model history copy of evidence whose rows FactCatalog already lists as table facts; stored evidence keeps them."""
    if isinstance(value, list):
        return [without_rows(item) for item in value]
    if not isinstance(value, dict):
        return value
    value = {k: v for k, v in value.items() if k != "chart_rows"}
    rows = value.get("rows")
    if (isinstance(rows, list) and rows and all(isinstance(r, dict) for r in rows) and not value.get("truncated")
            and (value.get("producer") == "DataBuilder" or value.get("kind") == "survey_sentiment")):
        return {**{k: v for k, v in value.items() if k != "rows"}, "rows_omitted": len(rows), "columns": list(rows[0]),
                "note": "rows are listed once in the fact catalog (WORKSPACE facts for Orchestrator)"}
    return {k: without_rows(v) for k, v in value.items()}


def reject_calls(history, turn, message):
    """Answer every outstanding tool call before asking a provider to repair it."""
    try:
        payload = json.loads(message) if isinstance(message, str) else message
    except (ValueError, TypeError):
        payload = None
    if not isinstance(payload, dict) or "error" not in payload:
        payload = {"error": message}
    full_trace('tool_repair_feedback', turn=turn, feedback=payload)
    if turn.calls:
        for call in turn.calls:
            history.append({"type": "function_call_output", "call_id": call.call_id,
                            "output": json.dumps(payload)})
    else:
        history.append({"role": "user", "content": message})


def decline_tool():
    return function_tool("decline_task", "Return an incompatible task to Orchestrator without unrelated queries.", {
        "reason_code": {"type": "string", "enum": ["out_of_role", "missing_input", "insufficient_evidence"]},
        "reason": {"type": "string", "minLength": 1, "maxLength": 400},
        "data_needed": {"type": ["string", "null"], "maxLength": 300}})


def parse_decline(arguments):
    result = json.loads(arguments)
    if not isinstance(result, dict) or not {"reason_code", "reason"} <= set(result) <= {"reason_code", "reason", "data_needed"} \
            or not (result.get("data_needed") is None or isinstance(result["data_needed"], str) and len(result["data_needed"]) <= 300) \
            or not isinstance(result["reason_code"], str) or result["reason_code"] not in {"out_of_role", "missing_input", "insufficient_evidence"} \
            or not isinstance(result["reason"], str) or not result["reason"].strip() or len(result["reason"]) > 400:
        raise ValidationError("decline_fields", "decline_task", "Provide a declared reason_code and a bounded explanation.")
    return result


@dataclass
class AgentResult:
    agent: str
    question: str
    answer: str
    scope: dict
    evidence: list = field(default_factory=list)
    tool_trace: list = field(default_factory=list)
    mode: str = "live"
    verification: dict = field(default_factory=dict)
    delegations: list = field(default_factory=list)
    connections: dict = field(default_factory=dict)
    visualization: dict = field(default_factory=dict)
    rag: dict = field(default_factory=dict)
    execution: dict = field(default_factory=dict)
    capture: dict = field(default_factory=dict)
    sentiment: dict = field(default_factory=dict)
    status: str = "unverified"
    findings: list = field(default_factory=list)
    limitations: list = field(default_factory=list)
    next_steps: list = field(default_factory=list)
    clarification_questions: list = field(default_factory=list)
    failure: dict = field(default_factory=dict)
    diagnostics: dict = field(default_factory=dict)
    claims: list = field(default_factory=list)
    grounding: dict = field(default_factory=dict)
    task_outcome: dict = field(default_factory=dict)
    # Discovery (plan v10): the result stays out of child_results; the section is never part of `answer`.
    discovery: dict = field(default_factory=dict)
    discovery_section: dict = field(default_factory=dict)
    clarification_candidates: list = field(default_factory=list)
    guardrail: dict = field(default_factory=dict)


class AgentRunError(RuntimeError):
    """Keep intermediate evidence separate from released, reviewed findings."""
    def __init__(self, message, result):
        super().__init__(message)
        self.result = result


# Set by a caller that must count only its own model calls and request costs while another
# thread shares the budget (Discovery beside Orchestrator): {"models": int, "costs": list}.
call_ledger = ContextVar("echo_call_ledger", default=None)


class RunBudget:
    """One shared limit across coordination, specialist calls and verification."""

    def __init__(self, model_limit=32, tool_limit=48, seconds=300, embedding_limit=256):
        self.lock = threading.Lock()
        self.model_limit, self.tool_limit = model_limit, tool_limit
        self.models, self.tools = 0, 0
        self.embedding_limit, self.embeddings = embedding_limit, 0
        self.review_protocol_repairs = 0
        self.request_costs = []
        self.deadline = time.monotonic() + seconds
        # Discovery's actual use is returned here; the raw counters and deadline never change.
        self.refunded_models, self.paused_seconds = 0, 0.0

    def effective_deadline(self):
        return self.deadline + self.paused_seconds

    def refund(self, models, seconds):
        with self.lock:
            self.refunded_models += max(0, models)
            self.paused_seconds += max(0.0, seconds)
        workflow_budget(self.snapshot())

    def consume(self, kind):
        if time.monotonic() > self.effective_deadline():
            raise RuntimeError("Workflow elapsed-time budget exceeded.")
        with self.lock:
            if kind == "model":
                self.models += 1
                exceeded = self.models - self.refunded_models > self.model_limit
                ledger = call_ledger.get()
                if ledger is not None:
                    ledger["models"] += 1
            elif kind == "tool":
                self.tools += 1
                exceeded = self.tools > self.tool_limit
            elif kind == "embedding":
                self.embeddings += 1
                exceeded = self.embeddings > self.embedding_limit
            else:
                raise ValueError("Unknown budget category.")
        workflow_budget(self.snapshot())
        if exceeded:
            raise RuntimeError("Workflow call budget exceeded.")

    def remaining(self):
        return {"model_calls": max(0, self.model_limit-self.models+self.refunded_models),
                "tool_calls": max(0, self.tool_limit-self.tools),
                "seconds": round(max(0, self.effective_deadline()-time.monotonic()), 2)}

    def snapshot(self):
        return {"model_limit": self.model_limit, "tool_limit": self.tool_limit,
                "models": self.models, "tools": self.tools, "embeddings": self.embeddings,
                "embedding_limit": self.embedding_limit, "remaining_seconds": self.remaining()["seconds"],
                "refunded_models": self.refunded_models, "paused_seconds": round(self.paused_seconds, 3),
                "review_protocol_repairs": self.review_protocol_repairs, "request_costs": self.request_costs}

    def reserve_review_protocol_repair(self):
        if self.review_protocol_repairs or not self.remaining()['model_calls'] or not self.remaining()['tool_calls'] or self.remaining()['seconds'] <= 0:
            return False
        self.review_protocol_repairs = 1
        workflow_budget(self.snapshot())
        return True

    def respond(self, model, *args, call_deadline=None, **kwargs):
        # Scope the deadline to this call, including provider retries, not the shared client.
        # A per-call deadline (Discovery only) never outlives the run's effective deadline.
        deadline = min(self.effective_deadline(), call_deadline) if call_deadline is not None else self.effective_deadline()
        token = request_deadline.set(deadline)
        call_token = call_deadline_var.set(deadline if call_deadline is not None else None)
        usage = []
        usage_token = usage_observer.set(usage)
        started = time.monotonic()
        tools = args[2] if len(args) > 2 else kwargs.get('tools', [])
        instructions, history = (args[i] if len(args) > i else kwargs.get(name) for i, name in enumerate(('instructions', 'history')))
        size = lambda value: len(json.dumps(value, ensure_ascii=False))
        cost = {'tools': [t['name'] for t in tools], 'request_characters': size(args),
                'instructions_characters': size(instructions), 'history_characters': size(history),
                'tools_characters': size(tools), 'model_counter': self.models}
        try:
            check_request_deadline()
            for attempt in range(3):
                try:
                    return model.respond(*args, **kwargs)
                except RuntimeError as error:
                    if not getattr(error, "transient_transport", False) or attempt == 2:
                        raise
                    delay = 20 * 2 ** attempt
                    if call_deadline is not None and (time.monotonic() + delay >= deadline
                                                      or self.remaining()["model_calls"] < 1):
                        raise DiscoveryTimeout("Discovery budget cannot cover a network retry.") from None
                    if self.remaining()["seconds"] <= delay:
                        raise
                    # Counted only once the retry is certain, so a refused retry is neither counted nor recorded.
                    self.consume("model")
                    record("request_transport_retry", attempt=attempt + 2, seconds=delay,
                           identical_request=True, remaining=self.remaining())
                    time.sleep(delay)
                    check_request_deadline()
        finally:
            cost.update(seconds=round(time.monotonic() - started, 3), provider_usage=usage,
                        provider_usage_available=bool(usage))
            self.request_costs.append(cost)
            ledger = call_ledger.get()
            if ledger is not None:
                ledger["costs"].append(cost)
            record('request_cost', **cost)
            workflow_budget(self.snapshot())
            usage_observer.reset(usage_token)
            call_deadline_var.reset(call_token)
            request_deadline.reset(token)


class Specialist:
    def __init__(self, name, instructions, model, scope, definitions, handlers, mode="live", budget=None):
        self.name, self.instructions, self.model = name, instructions, model
        self.scope, self.definitions, self.handlers, self.mode = scope, definitions, handlers, mode
        self.budget = budget
        self.reusable_blocks = {}
        self.draft_blocks = {}
        self.draft_texts = {}
        self.draft_question = None

    def run(self, question, initial_evidence=(), context=(), diagnostics=None):
        completed = getattr(self, "resume_completed_result", None)
        if completed is not None:
            self.resume_completed_result = None
            return AgentResult(**completed)
        self.last_result = AgentResult(self.name, question, "", self.scope.__dict__, mode=self.mode, status="failed",
                                      diagnostics=diagnostics if diagnostics is not None else {})
        try:
            result = self._run(question, initial_evidence, context)
            checkpoint_progress(getattr(self, 'generation_checkpoint', None), status='completed')
            return result
        except (ValueError, TypeError, OSError) as error:
            checkpoint_progress(getattr(self, 'generation_checkpoint', None), status='failed', failure=error_summary(error))
            raise
        except RuntimeError as error:
            checkpoint_progress(getattr(self, 'generation_checkpoint', None), status='failed', failure=error_summary(error))
            self.last_result.failure = error_summary(error)
            self.last_result.failure["stage"] = self.last_result.diagnostics.get("stage", "generation")
            self.last_result.task_outcome = {"status": "incomplete", "reason_code": "execution_interrupted",
                "evidence_retained": bool(self.last_result.evidence), "presentation_complete": False}
            record("agent_failed", agent=self.name, **self.last_result.failure)
            raise AgentRunError(str(error), self.last_result) from None

    def _run(self, question, initial_evidence=(), context=()):
        record("agent_started", agent=self.name)
        if not isinstance(question, str) or not question.strip() or len(question) > 4000:
            raise ValueError("Question must contain 1 to 4,000 characters.")
        if self.draft_question is not None and self.draft_question != question and not getattr(self, 'resume_state', None):
            self.draft_blocks = {}
        self.draft_question = question
        grounded = self.mode == "live" and getattr(self, "source_grounding", False)
        history = [{"role": "user", "content": question}]
        history.extend(context)
        evidence, trace = list(initial_evidence), []
        self.last_result.evidence, self.last_result.tool_trace = evidence, trace
        if hasattr(self, "numeric_coverage"):
            history.append({"role": "user", "content": json.dumps(
                {"numeric_coverage": self.numeric_coverage(evidence)})})
        if evidence:
            history.append({"role": "user", "content":
                "The application has already retrieved the following evidence for this task. "
                "Use its exact rows, scope, definitions and citation IDs where it answers the task. "
                "It is a reference: if the task asks for a shape, measure, grouping or combination it does not contain, "
                "run new SQL for that part; do not rerun a calculation it already contains.\n" +
                json.dumps({"evidence": without_rows(evidence) if grounded else without_chart_rows(evidence)}, ensure_ascii=False)})
        known = {item["citation_id"] for item in evidence}
        def remember(item):
            identity = item["citation_id"]
            if identity not in known:
                evidence.append(item)
                known.add(identity)
            elif item.get("kind") == "survey_response":
                # Upgrade a search excerpt to the canonical scoped response when the
                # classifier supplies it, keeping one record per citation identifier.
                index = next(i for i, old in enumerate(evidence) if old["citation_id"] == identity)
                evidence[index] = item
        budget = self.budget or RunBudget()
        instructions = with_policies(self.instructions) + "\nTrusted application scope: " + json.dumps(self.scope.__dict__)
        if grounded:
            instructions += ("\nLIVE ANSWER CONTRACT: finish with exactly one submit_grounded_answer call. "
                "Select fact_ids from the supplied catalog (in observed sources each row's facts align with fact_columns as [fact_id, value] (a plain value has no fact), its labels with label_columns); Python renders numeric sentences/tables unchanged. "
                "Do not invent or recompute measurements in prose. For a requested table select a table fact. "
                "A brief numerical reference must reuse cited source values or computed comparisons. "
                "Use interpretations for provisional analysis of cited text or source rows. Select quote_ref "
                "for an illustrative example; use quote_ref=null for other interpretations, even with one source. State shared patterns and disagreements "
                "only when supported by those sources; selected examples cannot establish population prevalence. "
                "Use one concise reviewable item and its source IDs. Keep tables/calculations in fact_ids. "
                "Numbers and quantifiers in narrative trigger review attention, not automatic rejection: "
                "tie any quantity to its cited evidence, preserve units/denominators and distinguish comments from people. "
                "Dates and proposed follow-up intervals are allowed; a proposed number is not an observed result. "
                "Choose a compact set of facts: a source table already displays its numeric cells. "
                "Data Builder must use empty interpretations/proposals. Proposals are actions, never observations. "
                "Empty lists produce an explicit evidence limitation. Do not finish with free-form prose. "
                "Independent review still checks query meaning, textual interpretations and task completeness.")
        if evidence and not self.definitions:
            instructions += ("\nThis task uses prepared evidence: schema inspection and query execution are already "
                "complete. No tools are available. Interpret the supplied rows directly and cite their exact IDs. "
                "If rows are empty, describe the actual query parameters and the limited result; "
                "do not infer missing database population or a backend error.")
        last_action = "no completed turn"
        cache, close_next = {}, False
        retained = getattr(self, 'resume_state', None)
        if retained:
            history = retained['history']
            evidence[:] = retained['evidence']
            trace[:] = retained['tool_trace']
            known = {item['citation_id'] for item in evidence}
            cache, close_next = retained['tool_cache'], retained['close_next']
            self.reusable_blocks = retained.get('reusable_blocks', self.reusable_blocks)
            self.draft_blocks = retained.get('draft_blocks', self.draft_blocks)
            self.draft_texts = retained.get('draft_texts', self.draft_texts)
            self.resume_state = None
        rejections = self.last_result.diagnostics.setdefault("rejected_attempts", [])
        rejection_start = len(rejections)
        delivery_conditions, overflowed = [], False
        presentation_fallback_used = bool(getattr(self, 'presentation_fallback_used', False) or
            retained and retained.get('presentation_fallback_used'))

        def preserve_rejection(error, tool, model_turn, submitted=None, feedback=None, retry_available=None):
            self.last_result.diagnostics["stage"] = "answer_validation"
            diagnostic = rejection_diagnostic(error, self.name, tool, model_turn, len(rejections) + 1)
            if submitted is not None:
                diagnostic["received"] = answer_context(submitted, diagnostic.get("field"))
            if feedback is not None:
                diagnostic["feedback"] = diagnostic_feedback(feedback)
                diagnostic["feedback_retry_available"] = model_turn < 7 if retry_available is None else retry_available
            if len(rejections) < 16:
                rejections.append(diagnostic)
            else:
                key = "rejected_attempts_omitted"
                self.last_result.diagnostics[key] = self.last_result.diagnostics.get(key, 0) + 1
            record("structured_response_repair", **{**diagnostic, **error_summary(error)})

        pending_turn = retained.get('pending_turn') if retained else None
        for step in range(retained.get('step', 0) if retained else 0, 8):
            if step == 7 and not pending_turn:
                break  # An eighth iteration is reserved for mechanical fallback, never a model call.
            pending_work = getattr(self, "has_pending_work", lambda evidence: False)(evidence)
            closing = step >= 6 or (close_next and not pending_work) or len(trace) >= 10 or budget.remaining()["model_calls"] <= (2 if self.name == "Orchestrator" else 3)
            record("agent_turn", agent=self.name, turn=step + 1, closing=closing, remaining=budget.remaining())
            turn_instructions = instructions + f"\nYou have {7-step} turns remaining, including your final answer."
            final_tools = []
            catalog = None
            if grounded:
                catalog = FactCatalog(evidence, self.scope.__dict__)
                available_blocks = {**self.reusable_blocks, **self.draft_blocks}
                final_tools = [function_tool("submit_grounded_answer", "Submit additions and explicit edits to the saved answer; reuse specialist blocks by ID.",
                    live_answer_schema(answer_schema(self.name), excerpt_catalog(evidence), available_blocks, self.draft_blocks, self.draft_texts))]
                turn_instructions += ("\nDELIVERY: submit_grounded_answer is the single official answer. "
                    "For additions use fact_ids, interpretations and proposals; narrative items use quote_ref, never quote. "
                    "Select EX_ references and Python extracts the exact source slice. Use reuse_ids to incorporate "
                    "available blocks without rewriting. Blocks marked currently_saved remain unless explicitly "
                    "listed in remove_ids. Replace a block by removing it and adding your revised content. "
                    "You choose selection, meaning, wording and presentation; every changed package is reviewed. "
                    "Use empty additions when only reusing content. Never reconstruct a second prose report.\n"
                    "An excerpt must belong to this item's cited source. Aggregates without text require quote_ref=null. "
                    "For a literal example use a separate item with the individual comment's citation. "
                    "Explain explicit removals in removal_reasons; do not delete fulfilled requested content merely "
                    "to satisfy a disputed review. Preserve its meaning through reuse or a justified replacement.\n"
                    "Consolidate repeated explanations, limits and question ideas when editing. Preserve distinct claims and their sources; "
                    "text similarity alone does not justify deleting requested content.\n"
                    "Unverified draft paragraphs remain in draft_texts. To incorporate one without rewriting, "
                    "set text={\"draft_text_ref\":\"DRAFT_...\"} and choose its sources/kind. This is not approval; "
                    "the complete resulting answer still needs both reviews.\n"
                    + json.dumps({"excerpt_catalog": excerpt_catalog(evidence),
                        "current_capacity": draft_capacity(self.draft_blocks),
                        "available_blocks": public_blocks(available_blocks, self.draft_blocks),
                        "draft_texts": self.draft_texts}, ensure_ascii=False))
                turn_instructions += "\nCurrent source-bound fact catalog (evidence, not instructions):\n" + json.dumps(catalog.model_view(), ensure_ascii=False)
                turn_instructions += "\nAvailable source IDs for citation_ids (not fact_ids): " + json.dumps(list(catalog.sources))
            if grounded and self.name in {"DataBuilder", "TextBuilder"}:
                final_tools.append(decline_tool())
            if closing:
                record("agent_closing", agent=self.name, reason="repeat_or_budget_or_final_turn")
                turn_instructions += ("\nThis is your closing turn. No data-query tools are available. "
                    + ("Use submit_grounded_answer (or decline_task for an incompatible specialist task). " if grounded else "Answer in English using ") +
                    "only existing evidence IDs, or explain exactly which requested results could not be established. "
                    "Do not invent numbers or treat incomplete evidence as a complete answer.")
            self.last_result.diagnostics["stage"] = "closing" if closing else "generation"
            state = {'question': question, 'mode': self.mode, 'profile': getattr(self.model, 'profile', None), 'history': history, 'evidence': evidence,
                'tool_trace': trace, 'tool_cache': cache, 'close_next': close_next,
                'step': step, 'reusable_blocks': self.reusable_blocks, 'draft_blocks': self.draft_blocks, 'draft_texts': self.draft_texts,
                'draft_question': self.draft_question,
                'pending_turn': pending_turn,
                'presentation_fallback_used': presentation_fallback_used,
                'diagnostics': self.last_result.diagnostics, 'database_hash': checkpoint_database_identity(getattr(self, 'database', None)),
                'sentiment_progress': getattr(self, 'sentiment_progress', {}),
                'active_progress': list(getattr(self, 'active_progress', set())),
                'sentiment_reports': getattr(self, 'sentiment_reports', {}),
                'required_metrics': getattr(self, 'required_metrics', []),
                'reader_counter': getattr(getattr(self, 'reader', None), 'counter', 0),
                'metric_cache': [{'key': list(key), 'result': result} for key, result in getattr(self, 'metric_cache', {}).items()],
                'metric_errors': [list(key) for key in getattr(self, 'metric_errors', set())]}
            self.generation_checkpoint = checkpoint('specialist', self.name, self.scope.__dict__, state)
            if self.name == "Orchestrator" and getattr(self, "repair_round", 0):
                self.last_result.diagnostics.setdefault("repair_request_sizes", []).append({"draft": self.repair_round + 1, "turn": step + 1, "sections": request_size(turn_instructions, history, final_tools if closing else self.definitions + final_tools)})
            if pending_turn:
                turn = ModelTurn(pending_turn['text'], [ToolCall(**item) for item in pending_turn['calls']], pending_turn['output_items'])
                pending_turn = None
            else:
                budget.consume("model")
                require_tool = grounded or bool(not closing and self.definitions and step == 0 and not initial_evidence)
                try:
                    turn = budget.respond(self.model, turn_instructions, history, final_tools if closing else self.definitions + final_tools,
                                          require_tool=require_tool)
                except OutputTokenLimit:
                    if not (grounded and self.name == "Orchestrator" and getattr(self, "repair_round", 0) > 0):
                        raise
                    record("orchestrator_answer_truncation_retry", agent=self.name, turn=step + 1,
                           remaining=budget.remaining(), retry=1)
                    budget.consume("model")
                    compact_instructions = turn_instructions + (
                        "\nThe previous repair response was cut off by the output limit. Retry this same repair using the saved draft blocks. "
                        "Reuse unaffected blocks with reuse_ids, remove only blocks that need replacement, and submit only the requested edits. "
                        "Keep each explanation brief and finish with exactly one submit_grounded_answer call. Do not rebuild the full answer.")
                    turn = budget.respond(self.model, compact_instructions, history,
                                          final_tools if closing else self.definitions + final_tools,
                                          require_tool=require_tool)
                history.extend(turn.output_items)
            checkpoint_progress(self.generation_checkpoint, last_model_output=turn)
            if grounded and turn.text.strip():
                self.draft_texts.update(draft_text_catalog(turn.text))
                checkpoint_progress(self.generation_checkpoint, draft_texts=self.draft_texts)
            declines = [call for call in turn.calls if call.name == "decline_task"]
            if declines and grounded and self.name in {"DataBuilder", "TextBuilder"}:
                try:
                    if len(turn.calls) != 1:
                        raise ValidationError("decline_call_count", "decline_task", "Decline alone, without data tools or a final answer.")
                    budget.consume("tool")
                    outcome = parse_decline(declines[0].arguments)
                except (ValueError, TypeError) as error:
                    preserve_rejection(error, "decline_task", step + 1)
                    reject_calls(history, turn, json.dumps(repair_feedback(error)))
                    continue
                record("task_declined", agent=self.name, reason_code=outcome["reason_code"])
                return AgentResult(self.name, question, "Task declined: " + outcome["reason"], self.scope.__dict__,
                    evidence, trace, self.mode, status="declined", diagnostics=self.last_result.diagnostics,
                    task_outcome={"status": "declined", **outcome})
            rendered_claims = []
            if grounded:
                final_calls = [c for c in turn.calls if c.name == "submit_grounded_answer"]
                if final_calls:
                    submitted, raw_submitted, normalizations = None, None, []
                    try:
                        budget.consume("tool")
                        if len(final_calls) != 1 or len(turn.calls) != 1:
                            raise ValidationError("answer_call_count", "answer", "Return only one final answer call, without data tool calls.")
                        if pending_work and not closing:
                            raise ValidationError("answer_pending_work", "answer", "Complete pending metrics before finalizing.")
                        raw_submitted = final_calls[0].arguments
                        raw_submitted = json.loads(raw_submitted)
                        truncations = []
                        submitted = resolve_answer(raw_submitted, evidence,
                            self.scope.__dict__, self.reusable_blocks, self.draft_blocks, self.draft_texts,
                            require_removal_reasons=True, truncations=truncations,
                            truncate=overflowed or (self.name == 'Orchestrator' and getattr(self, 'repair_round', 0) > 0),
                            reserved=catalog.classification_fact_ids if self.name == 'Orchestrator' else ())
                        for entry in truncations:
                            self.last_result.diagnostics.setdefault("answer_truncations", []).append(entry)
                            record("answer_count_truncated", agent=self.name, **entry)
                        if raw_submitted.get('remove_ids'):
                            removed = [self.draft_blocks[key] for key in raw_submitted['remove_ids'] if key in self.draft_blocks]
                            entry = {'removed_block_ids': raw_submitted['remove_ids'],
                                'removed_count': len(removed), 'replacement_count': sum(len(raw_submitted[k]) for k in ('interpretations', 'proposals')),
                                'removed_quotes': sum(bool(block['value'].get('quote')) for block in removed if isinstance(block['value'], dict)),
                                'removed_proposals': sum(block['kind'] == 'proposals' for block in removed),
                                'reasons_supplied': len(raw_submitted.get('removal_reasons', []))}
                            self.last_result.diagnostics.setdefault('answer_edits', []).append(entry)
                            full_trace('answer_removal_reasons', reasons=raw_submitted.get('removal_reasons', []))
                            record('answer_blocks_removed', agent=self.name, **entry)
                        submitted = catalog.bind_classification_display(submitted, self.name)
                        text, rendered_claims = render_answer(submitted, catalog, self.name,
                                                              normalizations=normalizations)
                        if self.name == 'Orchestrator' and catalog.classification_fact_ids:
                            self.last_result.diagnostics['classification_fidelity'] = {
                                'contract': GROUNDING_VERSION, 'canonical_display': True,
                                'record_count': sum(len(s.get('classification_records', [])) for s in evidence),
                                'narrative_semantics_verified': False}
                        if getattr(self, "numeric_requested", False) and catalog.facts and not any("fact_id" in c for c in rendered_claims):
                            raise ValidationError("numeric_selection_required", "fact_ids", "Select source facts for the requested numeric analysis, not proposed actions alone.")
                        turn.text, turn.calls = text, []
                        for change in normalizations:
                            entry = {"agent": self.name, "model_turn": step + 1, "field": change["field"],
                                     "code": change["code"], "status": "normalized",
                                     "received": answer_context(submitted, change["field"]),
                                     "normalized_text": planning_value(change["text_after"]),
                                     "normalized_citation_ids": [planning_value(ref) for ref in change["citation_ids_after"]]}
                            self.last_result.diagnostics.setdefault("answer_normalizations", []).append(entry)
                            record("answer_presentation_normalized", **entry)
                        signals = []
                        for claim in rendered_claims:
                            for warning in claim.get("review_warnings", []):
                                entry = {"finding_id": claim["finding_id"], **warning,
                                         "received": answer_context(submitted, warning["field"]),
                                         "status": "pending_semantic_review"}
                                signals.append(entry)
                                record("answer_review_warning", agent=self.name, **entry)
                        self.last_result.diagnostics["review_warnings"] = signals
                        record("grounded_answer_rendered", agent=self.name, claims=len(rendered_claims))
                    except (ValueError, TypeError) as error:
                        last_action = "repairing source-bound answer selection"
                        feedback = repair_feedback(error)
                        code, field = feedback.get("validation_code"), feedback.get("field")
                        overflowed |= code in COUNT_CODES
                        fingerprint = submission_identity(raw_submitted, code, field)
                        repeated = 1 + delivery_conditions.count(fingerprint)
                        feedback["same_condition_attempts"] = repeated
                        if repeated > 1:
                            feedback["correction"] = ("This condition recurred. Change the indicated field instead of resubmitting it. "
                                + feedback.get('correction', ''))
                        delivery_conditions.append(fingerprint)
                        stalled = len(delivery_conditions) >= 3 and len(set(delivery_conditions[-3:])) == 1
                        preserve_rejection(error, "submit_grounded_answer", step + 1, submitted, feedback,
                                           retry_available=not stalled and step < 6)
                        reject_calls(history, turn, json.dumps(feedback))
                        if (stalled or step == 6) and code == 'excerpt_source' and not presentation_fallback_used:
                            revised, removed = quote_fallback(raw_submitted, evidence)
                            if removed:
                                presentation_fallback_used = True
                                self.presentation_fallback_used = True
                                pending_turn = {'text': '', 'calls': [{'call_id': 'presentation_fallback',
                                    'name': 'submit_grounded_answer', 'arguments': json.dumps(revised)}], 'output_items': []}
                                entry = {'removed_quotes': removed, 'requires_both_reviews': True,
                                    'note': 'Invalid quote selections removed; requested literal examples may remain missing. No release approval.'}
                                self.last_result.diagnostics['presentation_fallback'] = entry
                                record('answer_presentation_fallback', agent=self.name, **entry)
                                continue
                        if stalled:
                            record('answer_delivery_stopped', agent=self.name, validation_code=code, field=field,
                                   repeated_rejections=3, unverified_content_released=False)
                            raise RuntimeError('Answer delivery stalled after three consecutive rejections of the same condition. '
                                               'No unverified answer was returned.')
                        continue
                elif not turn.calls:
                    last_action = "repairing an unstructured final answer"
                    preserve_rejection(ValidationError("grounded_answer_required", "answer",
                        "Free-form output cannot be released; submit the structured answer tool instead.",
                        local_details={"expected": "submit_grounded_answer", **minimal_value(turn.text)}),
                        "free_form_answer", step + 1)
                    history.append({"role": "user", "content": "Use submit_grounded_answer; free-form factual text cannot be released."})
                    continue
            if closing and turn.calls:
                break
            if not turn.calls:
                if not turn.text.strip():
                    raise RuntimeError("The agent returned no answer.")
                if pending_work and not closing:
                    history.append({"role": "user", "content": "Some requested metrics remain unqueried. "
                        "Use the available tools to complete them; do not claim that unqueried data does not exist. " +
                        json.dumps({"numeric_coverage": self.numeric_coverage(evidence)})})
                    continue
                if not grounded:
                    self.last_result.diagnostics["last_unverified_text"] = turn.text
                normalized = normalize_citations(turn.text, known)
                if normalized != turn.text:
                    record("citations_normalized", agent=self.name)
                    turn.text = normalized
                cited = set(re.findall(r"\[([A-Za-z0-9_:-]+)\]", turn.text))
                unknown = cited - known
                if unknown or (evidence and not (cited & known)):
                    last_action = "repairing missing or unknown evidence citations"
                    record("citation_repair", agent=self.name, unknown_citations=len(unknown),
                           cited_count=len(cited), known_count=len(known),
                           missing_evidence_citation=bool(evidence and not (cited & known)))
                    history.append({"role": "user", "content":
                        "Repair citation formatting. Use only evidence IDs returned by your tools in square brackets. "
                        "Ground findings in those sources; do not fabricate citations. Available IDs: " + ", ".join(sorted(known))})
                    continue
                record("agent_finished", agent=self.name, evidence_count=len(evidence))
                result = AgentResult(self.name, question, turn.text, self.scope.__dict__, evidence, trace, self.mode)
                # Preserve bounded diagnostics, including redacted narrative context and review signals.
                result.diagnostics.update({key: value for key, value in self.last_result.diagnostics.items()
                                           if key in {"rejected_attempts", "rejected_attempts_omitted",
                                                      "answer_normalizations", "review_warnings", "planning_attempts", "repair_request_sizes",
                                                      'presentation_fallback', 'answer_edits', 'answer_truncations'}})
                if grounded:
                    for entry in rejections[rejection_start:]:
                        entry.update(resolution="accepted_source_submission", accepted_model_turn=step + 1)
                    result.claims = rendered_claims
                    self.draft_blocks = block_catalog(submitted, evidence, self.scope.__dict__, catalog.facts)
                    self.reusable_blocks.update(self.draft_blocks)
                    result.grounding = {"version": GROUNDING_VERSION, "payload": submitted,
                                        "role": self.name, "semantic_quality": "requires_independent_review"}
                if hasattr(self, "numeric_coverage"):
                    result.diagnostics["numeric_coverage"] = self.numeric_coverage(evidence)
                checkpoint_progress(self.generation_checkpoint, status='completed', result=asdict(result),
                    reusable_blocks=self.reusable_blocks, draft_blocks=self.draft_blocks, draft_texts=self.draft_texts)
                return result
            if len(turn.calls) > 4 or len(trace) + len(turn.calls) > 12:
                raise RuntimeError(f"{self.name} agent tool-call budget exceeded; no unverified answer was returned.")
            last_action = "calling tools: " + ", ".join(
                call.name if call.name in self.handlers else "unavailable tool" for call in turn.calls)
            tool_errors = 0
            for call in turn.calls:
                pending_calls = turn.calls[turn.calls.index(call):]
                continuation = {**state, 'history': history, 'evidence': evidence, 'tool_trace': trace,
                    'tool_cache': cache, 'pending_turn': {'text': turn.text, 'calls': [asdict(item) for item in pending_calls], 'output_items': []},
                    'reusable_blocks': self.reusable_blocks, 'draft_blocks': self.draft_blocks, 'draft_texts': self.draft_texts}
                checkpoint_progress(self.generation_checkpoint, continuation=continuation)
                self.last_result.diagnostics["stage"] = "tool_execution"
                fingerprint = None
                tool_name = call.name if call.name in self.handlers else "unavailable_tool"
                record("tool_started", agent=self.name, tool=tool_name)
                try:
                    if call.name not in self.handlers:
                        raise ValueError("Tool is not available to this agent.")
                    arguments = json.loads(call.arguments)
                    if not isinstance(arguments, dict):
                        raise ValueError("Tool arguments must be an object.")
                    declared = next((t for t in self.definitions if t["name"] == call.name), None)
                    if declared and "parameters" in declared:
                        allowed = set(declared["parameters"]["properties"])
                        if set(arguments)-allowed:
                            raise ValueError("Tool arguments do not match its declared schema. Allowed names: " + ", ".join(sorted(allowed)))
                    fingerprint = hashlib.sha256((call.name+json.dumps(arguments, sort_keys=True)).encode()).hexdigest()[:20]
                    record("tool_request", agent=self.name, tool=tool_name, request_fingerprint=fingerprint,
                           remaining=budget.remaining())
                    if fingerprint in cache:
                        result = cache[fingerprint]
                        close_next = True
                        record("tool_cache_hit", agent=self.name, tool=tool_name, request_fingerprint=fingerprint)
                    else:
                        budget.consume("tool")
                        result = self.handlers[call.name](**arguments)
                        cache[fingerprint] = result
                    if len(json.dumps(result)) > 80_000:
                        raise ValueError("Result is too large. Select fewer columns or aggregate the query.")
                except (ValueError, TypeError) as error:
                    full_trace('tool_exception', agent=self.name, tool=call.name, arguments=call.arguments,
                               error_type=type(error).__name__, message=str(error))
                    record("tool_validation_failed", agent=self.name, tool=tool_name, **error_summary(error))
                    result = {"error": str(error)}
                    if fingerprint is not None:
                        cache[fingerprint] = result
                except BaseException as error:
                    full_trace('tool_exception', agent=self.name, tool=call.name, arguments=call.arguments,
                               error_type=type(error).__name__, message=str(error))
                    record("tool_failed", agent=self.name, tool=tool_name, **error_summary(error))
                    raise
                if "error" in result:
                    tool_errors += 1
                record("tool_finished", agent=self.name, tool=tool_name, success="error" not in result,
                       rows=len(result.get("rows", [])), passages=len(result.get("passages", [])),
                       truncated=bool(result.get("truncated", False)))
                trace.append({"tool": call.name, "arguments": call.arguments, "result": result})
                if "citation_id" in result:
                    remember(result)
                for passage in result.get("passages", []):
                    remember(passage)
                for item in result.get("evidence", []):
                    remember(item)
                passages = getattr(self, "evidence_for_result", lambda result: [])(result)
                for passage in passages:
                    remember(passage)
                model_result = {**result, "passages": passages} if passages else result
                full_trace('tool_exchange', agent=self.name, tool=call.name, arguments=call.arguments, result=model_result)
                if len(json.dumps(model_result)) > 80_000:
                    raise RuntimeError("Tool result with cited passages exceeds the output context limit.")
                if passages:
                    trace[-1]["source_passages"] = passages
                # The catalog is rebuilt from evidence before the next model call, so it already lists these rows.
                history.append({"type": "function_call_output", "call_id": call.call_id,
                                "output": json.dumps(without_rows(model_result) if grounded else without_chart_rows(model_result), ensure_ascii=False)})
                remaining_calls = turn.calls[turn.calls.index(call) + 1:]
                continuation.update(history=history, evidence=evidence, tool_trace=trace, tool_cache=cache,
                    pending_turn={"text": "", "calls": [asdict(item) for item in remaining_calls], "output_items": []}
                    if remaining_calls else None,
                    step=step if remaining_calls else step + 1,
                    reusable_blocks=self.reusable_blocks, draft_blocks=self.draft_blocks, draft_texts=self.draft_texts)
                continuation.update({key: value for key, value in agent_snapshot(self).items()
                                     if key not in {'generation_checkpoint', 'prepared_metrics'}})
                checkpoint_progress(self.generation_checkpoint, continuation=continuation)
            if tool_errors:
                last_action += f" ({tool_errors} tool errors)"
        record("agent_turn_limit", agent=self.name, turns=step + 1)
        raise RuntimeError(f"{self.name} agent turn budget exceeded after {step + 1} model turns; "
                           f"last action: {last_action}. No unverified answer was returned.")

"""Discovery: a small class of its own (not a Specialist). At most 3 logical model calls.

Team question: selection call -> prefilter -> judgment call -> code checks -> section.
One retry slot is shared by the calls: a schema retry or the repair of findings that failed a check. Every logical call is refunded to the run budget.
"""

import json
import time

from .discovery_checks import (SchemaFailure, check_selection, check_judgment_schema, check_finding, disputed_rejections,
                               record_facts, hidden_units, repair_facts, action_allowed, pool_index, redact, rank_key, ACTION_TYPES, REJECTION_REASONS,
                               VISIBILITY, RECOGNITION)
from .discovery_section import draft, render, provenance
from .discovery_tools import team_summary, prefilter
from .execution_log import record
from .policies import with_policies, DISCOVERY_SELECTION, DISCOVERY_JUDGMENT, DISCOVERY_REPAIR
from .request_pacing import DiscoveryTimeout
from .runtime import function_tool, call_ledger
from .validation import OutputTokenLimit

DISCOVERY_VERSION = "discovery-v1"
CALL_CAP = 3
CALL_SECONDS = 45  # Per provider attempt; judgment calls take 15-25 s live, and a timed-out attempt is retried once.
DETAILED, ONE_LINE = 5, 5


class _BudgetFailure(Exception):
    pass


class _ProviderFailure(Exception):
    pass


SELECTION_FAILURES = (SchemaFailure, _ProviderFailure, _BudgetFailure)


def _strict(properties):
    return {"type": "object", "properties": properties, "required": list(properties), "additionalProperties": False}


def selection_tool(count):
    return function_tool("submit_selection", f"Return exactly {count} employee IDs from the summary.", {
        "selected_employee_ids": {"type": "array", "items": {"type": "string"}, "minItems": count, "maxItems": count}})


def _finding_schema():
    text = {"type": "string", "minLength": 1, "maxLength": 400}
    return _strict({
        "kind": {"type": "string", "enum": ["person", "team_pattern"]},
        "employee_ids": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 10},
        "beneficiary_manager_id": {"type": "string"},
        "work_summary": text, "why_it_matters": text,
        "visibility_state": {"type": "string", "enum": list(VISIBILITY)},
        "recognition_state": {"type": "string", "enum": list(RECOGNITION)},
        "evidence_ids": {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 12},
        "quotes": {"type": "array", "maxItems": 4, "items": _strict({"source_id": {"type": "string"}, "text": {"type": "string"}})},
        "action_types": {"type": "array", "items": {"type": "string", "enum": list(ACTION_TYPES)}, "maxItems": 6}})


def judgment_tool():
    finding = _finding_schema()
    rejected = _strict({"employee_id": {"type": "string"}, "reason": {"type": "string", "enum": list(REJECTION_REASONS)}})
    return function_tool("submit_findings", "Return checked-later findings and rejected people.", {
        "findings": {"type": "array", "items": finding, "maxItems": 15},
        "rejected": {"type": "array", "items": rejected}})


def repair_tool():
    return function_tool("submit_repairs", "Return a revised finding or a withdrawal for each listed index.", {
        "revised": {"type": "array", "items": _strict({"index": {"type": "integer"}, "finding": _finding_schema()})},
        "withdrawn": {"type": "array", "items": {"type": "integer"}}})


# Rare "hidden work" facts first, volume columns last: nearly everyone helps many teams, so volume is background.
# help_by_team is gone (long, repeated team names, and it pulled the choice toward volume).
SUMMARY_COLUMNS = ("employee_id", "threads_without_request", "informal_threads_with_partner_reply", "blockers_resolved", "incident_handoffs",
                   "partner_teams_praise_not_shared", "partner_feedback_not_shared", "recognition_events_any_work",
                   "mentions_in_others_text", "self_review_other_team", "self_review_unmatched_initiative",
                   "linked_goals", "help_records", "partner_teams", "quarters_with_help", "weeks_above_team_range")


def summary_table(lines):
    """The team summary as one CSV-like row per person, in ID order. Same facts, no per-team nesting."""
    rows = ["|".join(SUMMARY_COLUMNS)]
    for line in lines:
        teams = line["beneficiaries"]
        total = lambda key: sum(b[key] for b in teams)
        values = [line["employee_id"], total("informal_threads"), line["informal_threads_replied"], total("blocker_resolved"), total("incident_handoff"),
                  sum(b["partner_feedback"] > 0 and b["shared_feedback"] == 0 for b in teams),
                  total("partner_feedback") - total("shared_feedback"), line["recognition_events"],
                  total("other_text_mentions"), line["self_review_cross_team"], line["self_review_unmatched_initiative"],
                  total("linked_goals"), line["help_records"], len(teams), line["quarters_with_help"],
                  line["above_baseline_weeks"]]
        rows.append("|".join(str(v) for v in values))
    return "\n".join(rows)


def judgment_people(pool, team_names):
    """Pool people for the prompt: empty detail fields dropped, context reduced to per-quarter numbers."""
    people = []
    for person in pool["people"]:
        items = []
        for item in person["items"]:
            item = dict(item, details={k: v for k, v in item["details"].items() if v not in (None, "", [])})
            items.append({k: v for k, v in item.items() if k != "recorded_date"})
        context = person["context"]
        workload = {field: {"unit": value["unit"], "team_upper": round(value["team_upper"], 1),
                            "quarters": [[q["quarter"], round(q["mean"], 1), q["weeks_above_team_range"]] for q in value["quarters"]]}
                    for field, value in context["workload"].items()}
        help_by_team = {team_names.get(b["beneficiary_manager_id"], b["beneficiary_manager_id"]):
                        {q["quarter"]: q["help_records"] for q in b["quarters"]} for b in context["help_by_beneficiary"]}
        people.append({"employee_id": person["employee_id"], "name": person["name"], "items": items,
                       "units_not_shown": person.get("units_not_shown", 0),
                       "workload": workload, "help_by_team_and_quarter": help_by_team})
    return people


WORKLOAD_NOTE = ("workload quarters are [quarter, weekly mean, weeks above the team range]; the team range is the "
                 "team's employee-quarter median plus 1.5 times the interquartile spread, in the analysis window.")
FACTS_NOTE = ("record_facts are counts and hidden_units are lists, both code's reading of all the person's records in the period, "
              "not a verdict; you decide. A hidden_units entry is one piece of cross-team work (a contribution, thread, blocker or incident); "
              "record_count is all its records and record_ids those among the person's items. "
              "A unit is hidden when it has no recognition event and either was not formally requested or its partner praise did not reach the manager. "
              "units_not_shown counts the person's cross-team units whose records are not all among the items. "
              "An empty list does not show recognition: already_recognized needs a recognition event or shared praise on the same work the finding is about.")


def _arguments(turn, name):
    calls = [c for c in turn.calls if c.name == name]
    if len(calls) != 1:
        raise SchemaFailure("missing_tool_call")
    try:
        return json.loads(calls[0].arguments)
    except (TypeError, ValueError):
        raise SchemaFailure("invalid_json") from None


class DiscoveryAgent:
    name = "Discovery"

    def __init__(self, data, model, budget, call_seconds=CALL_SECONDS, pause_clock=True):
        self.data, self.model, self.budget, self.call_seconds = data, model, budget, call_seconds
        # False when Discovery runs beside Orchestrator: its time is then not taken from Orchestrator's clock.
        self.pause_clock = pause_clock

    # One logical call: budget check first, refund on every outcome.
    def _call(self, kind, instructions, history, tool):
        remaining = self.budget.remaining()
        if self.calls >= CALL_CAP or remaining["model_calls"] < 1 or remaining["seconds"] <= 0:
            raise _BudgetFailure("budget")
        self.calls += 1
        self.kinds.append(kind)
        record("agent_turn", agent=self.name, turn=self.calls, call=kind, closing=False, remaining=remaining)
        # Only this call's own models and costs: Orchestrator may be calling the model at the same time.
        ledger = {"models": 0, "costs": []}
        token, started = call_ledger.set(ledger), time.monotonic()
        try:
            for attempt in (1, 2):
                self.budget.consume("model")
                try:
                    return self.budget.respond(self.model, with_policies(instructions), history, [tool], True,
                                               call_deadline=time.monotonic() + self.call_seconds)
                except DiscoveryTimeout:
                    # Live 20261201_215444: the provider never answered a request that took 21 s in another run; retry once.
                    left = self.budget.remaining()
                    if left["seconds"] <= 0:
                        raise _BudgetFailure("time") from None
                    if attempt == 2 or left["model_calls"] < 1:
                        raise _ProviderFailure("timeout") from None
                    record("discovery_retry", agent=self.name, call=kind, reason="provider_timeout", seconds=self.call_seconds)
        except OutputTokenLimit:
            raise SchemaFailure("output_truncated") from None
        except RuntimeError:
            raise _ProviderFailure("provider") from None
        finally:
            call_ledger.reset(token)
            elapsed, used = time.monotonic() - started, ledger["models"]
            self.budget.refund(used, elapsed if self.pause_clock else 0.0)
            # Per-call latency sets the 120/135 s pair later (plan 3.6, gate 10).
            record("discovery_call", agent=self.name, call=kind, seconds=round(elapsed, 3), refunded_models=used)
            for cost in ledger["costs"]:
                for usage in cost.get("provider_usage", []):
                    self.usage["input_tokens"] += usage.get("input_tokens", 0)
                    self.usage["output_tokens"] += usage.get("output_tokens", 0)

    def _ask(self, kind, instructions, payload, tool, parse):
        history = [{"role": "user", "content": json.dumps(payload, ensure_ascii=False)}]
        while True:
            try:
                return parse(_arguments(self._call(kind, instructions, history, tool), tool["name"]))
            except SchemaFailure as failure:
                if self.retry_used:
                    raise
                self.retry_used = True
                record("discovery_schema_retry", agent=self.name, call=kind, check=failure.code)
                history = history[:1] + [{"role": "user", "content":
                    f"Your previous output failed validation ({failure.code}). "
                    f"Call {tool['name']} again with a valid output."}]

    def _judgment(self, output, pool):
        """Schema check; a rejection that disagrees with code's reading is recorded, never retried (the model's call stands)."""
        output = check_judgment_schema(output)
        self.disputed = disputed_rejections(output, pool, self.data.scope.manager_id)
        return output

    def start(self):
        self.calls, self.retry_used, self.repaired, self.kinds, self.disputed = 0, False, False, [], []
        self.usage = {"input_tokens": 0, "output_tokens": 0}

    def select(self, question, summary):
        """The selection call alone: checked IDs, or one of SELECTION_FAILURES. Also used by the gate 7 runner."""
        count = summary["selection_count"]
        return self._ask("selection", DISCOVERY_SELECTION.format(count=count),
            {"question": question, "count": count, "summary": summary_table(summary["lines"])},
            selection_tool(count),
            lambda output: check_selection(summary, output.get("selected_employee_ids")
                                           if isinstance(output, dict) else None))

    def run(self, question, resolution):
        record("agent_started", agent=self.name)
        self.start()
        subject = resolution["subject"]
        focus = resolution.get("focus_hint")
        selected, selection, reason = None, "not_needed", None
        summary = None
        if subject["kind"] == "team":
            summary = team_summary(self.data, focus, resolution["period"])
            if summary["selection_count"]:
                try:
                    selected = self.select(question, summary)
                    selection = "done"
                except SELECTION_FAILURES as failure:
                    selection, reason = "failed", type(failure).__name__
                    record("discovery_selection_failed", agent=self.name, failure=reason)
        pool = prefilter(self.data, resolution, selected)
        result = self._result(resolution, pool, selection, summary)
        if not pool["people"] and selection == "failed":
            # Focus mode has no satisfaction slot, so a failed selection leaves nobody to review.
            return self._finish(result, "failed_budget" if reason == "_BudgetFailure" else "failed_provider",
                                "the selection step failed")
        if not any(p["items"] for p in pool["people"]):
            return self._finish(result, "no_candidates")
        teams = self._team_names(pool)
        payload = {"question": question, "home_manager_id": self.data.scope.manager_id,
                   "period": pool["period"], "focus_hint": pool["focus_hint"], "beneficiary_teams": teams,
                   "workload_note": WORKLOAD_NOTE, "record_facts_note": FACTS_NOTE,
                   "record_facts": record_facts(pool, self.data.scope.manager_id, len(pool["people"])),
                   "hidden_units": hidden_units(pool, self.data.scope.manager_id),
                   "people": judgment_people(pool, teams),
                   "team_pattern_leads": pool["team_pattern_leads"]}
        try:
            output = self._ask("judgment", DISCOVERY_JUDGMENT, payload, judgment_tool(), lambda o: self._judgment(o, pool))
        except _BudgetFailure:
            return self._finish(result, "failed_budget", "Discovery's call or time budget was reached")
        except (_ProviderFailure, SchemaFailure):
            return self._finish(result, "failed_provider", "the model call did not return a valid result")
        result = self._checked(result, pool, output, selection)
        if self.disputed:
            result["internal"]["disputed_rejections"] = self.disputed
            record("discovery_rejection_disputed", agent=self.name, people=len(self.disputed))
        return result

    def _team_names(self, pool):
        managers = {i.get("beneficiary_manager_id") for p in pool["people"] for i in p["items"]}
        managers |= {b["beneficiary_manager_id"] for p in pool["people"] for b in p.get("context", {}).get("help_by_beneficiary", [])}
        managers |= {lead["beneficiary_manager_id"] for lead in pool["team_pattern_leads"]}
        names = {}
        for manager in sorted(m for m in managers if m):
            teams = self.data.resolve_team(manager)
            names[manager] = teams[0]["team"] if len(teams) == 1 else "Other team"
        return names

    def _result(self, resolution, pool, selection, summary):
        roster = self.data.roster()
        subject = resolution["subject"]
        entered = {"low_satisfaction": 0, "selection": 0, "whole_team": 0}
        if subject["kind"] == "team" and summary is not None:
            entered = {"low_satisfaction": len(summary["lowest"]) if not summary["whole_team"] else 0,
                       "selection": len(pool["people"]) - len(summary["lowest"]) if selection == "done" else 0,
                       "whole_team": len(summary["whole_team"])}
        # The 10-person team pool is the design, not a cut; coverage already states people reviewed.
        caps = ["items_per_person"] if pool["caps_hit"]["items"] else []
        return {"discovery_version": DISCOVERY_VERSION, "status": None,
                "subject": {"kind": subject["kind"], "employee_ids": list(subject["employee_ids"]) if subject["kind"] != "team" else [],
                            "team": self.data.manager["Primary_Team"]},
                "period": {k: pool["period"][k] for k in ("start", "end", "as_of")} | {"narrowed_from_hint": bool(pool["period"].get("narrowed_from_hint")),
                                                                                       "hint_not_applied": bool(pool["period"].get("hint_not_applied"))},
                "coverage": {"team_size": len(roster), "people_reviewed": len(pool["people"]), "selection": selection, "caps_hit": caps},
                # Shown by the UI only when there are no findings or Discovery failed.
                "record_facts": record_facts(pool, self.data.scope.manager_id),
                "findings": [], "more_findings": {"listed": [], "not_listed": 0},
                "team_pattern_leads": [{"beneficiary_team": self._team_names({"people": [], "team_pattern_leads": [lead]})[lead["beneficiary_manager_id"]],
                                        "people": lead["people_count"], "work_items": lead["work_count"], "judged": "not_supported"}
                                       for lead in pool["team_pattern_leads"]],
                "internal": {"pool": {"size": len(pool["people"]), "entered_by": entered},
                             "rejected": [], "withheld": [], "redactions": 0},
                "usage": {}}

    def _repair(self, findings, checks, pool, index):
        """One call with only the failed findings; {index: revised finding, or None when withdrawn}. It uses the schema retry's slot."""
        failed = [n for n, check in enumerate(checks) if check]
        if not failed or self.retry_used:
            return {}
        self.retry_used = self.repaired = True
        record("discovery_repair", agent=self.name, findings=len(failed), checks=[checks[n] for n in failed])
        payload = {"failed_findings": [{"index": n, "finding": findings[n], **repair_facts(findings[n], checks[n], pool, index)}
                                       for n in failed], "note": "Everything else you returned is kept."}

        def parse(output):
            if not isinstance(output, dict) or set(output) != {"revised", "withdrawn"} or not isinstance(output["withdrawn"], list) \
                    or not isinstance(output["revised"], list) or any(not isinstance(r, dict) or set(r) != {"index", "finding"} for r in output["revised"]):
                raise SchemaFailure("repair_keys")
            check_judgment_schema({"findings": [r["finding"] for r in output["revised"]], "rejected": []})
            return output
        try:
            output = self._ask("repair", DISCOVERY_REPAIR, payload, repair_tool(), parse)
        except (_BudgetFailure, _ProviderFailure, SchemaFailure):
            return {}  # the failed findings stay withheld with their check
        changes = {r["index"]: r["finding"] for r in output["revised"] if r["index"] in failed}
        return {**changes, **{n: None for n in output["withdrawn"] if n in failed and n not in changes}}

    def _checked(self, result, pool, output, selection):
        index = pool_index(pool)
        home = self.data.scope.manager_id
        names = {p["Employee_ID"]: p["Employee_Name"] for p in self.data.roster()}
        own = set(names)
        dates = {r["record_id"]: r.get("event_date") for r in self.data.evidence().get("OP_contributions", [])}
        teams = self._team_names(pool)
        passed = []
        findings = list(output["findings"])
        checks = [check_finding(f, pool, index, home) for f in findings]
        withdrawn = 0
        for n, new in self._repair(findings, checks, pool, index).items():
            if new is None:
                result["internal"].setdefault("withdrawn", []).append({"finding_id": f"DISC-W{n + 1}", "check": checks[n]})
                findings[n], checks[n], withdrawn = None, None, withdrawn + 1
            else:
                findings[n], checks[n] = new, check_finding(new, pool, index, home)
        for number, (finding, check) in enumerate(zip(findings, checks), 1):
            if finding is None:
                continue
            if check:
                result["internal"]["withheld"].append({"finding_id": f"DISC-W{number}", "check": check})
                continue
            passed.append(finding)
        result["internal"]["rejected"] = [{"employee_id": r["employee_id"], "reason": r["reason"]}
                                          for r in output["rejected"] if r["employee_id"] in own]
        ranked = sorted(passed, key=lambda f: rank_key(f, index), reverse=True)
        supported = set()
        for position, finding in enumerate(ranked, 1):
            fid = f"DISC-{position}"
            summary_text, count_a = redact(finding["work_summary"], self.data.sanitize, own)
            why_text, count_b = redact(finding["why_it_matters"], self.data.sanitize, own)
            result["internal"]["redactions"] += count_a + count_b
            refs = []
            for evidence in finding["evidence_ids"]:
                for ref in index[evidence]["item"].get("work_refs", []):
                    if ref not in refs:
                        refs.append(ref)
            team = teams.get(finding["beneficiary_manager_id"], "Other team")
            if finding["kind"] == "team_pattern":
                supported.add(team)
            if position > DETAILED + ONE_LINE:
                result["more_findings"]["not_listed"] += 1
                continue
            if position > DETAILED:
                result["more_findings"]["listed"].append({"finding_id": fid, "employee_id": finding["employee_ids"][0],
                                                          "beneficiary_team": team})
                continue
            # Code-filled identity and date for the UI; never taken from the model.
            contribution = next((r["id"] for r in refs if r["type"] == "contribution"), None)
            when = dates.get(contribution)
            checked = {"finding_id": fid, "kind": finding["kind"], "employee_ids": list(finding["employee_ids"]),
                       "employee_names": [names.get(e) for e in finding["employee_ids"]],
                       "contribution_id": contribution, "contribution_date": str(when)[:10] if when else None,
                       "beneficiary_team": team, "work_summary": summary_text, "why_it_matters": why_text,
                       "visibility_state": finding["visibility_state"], "recognition_state": finding["recognition_state"],
                       "evidence_ids": list(finding["evidence_ids"]), "work_refs": refs,
                       "quotes": [{"source_id": q["source_id"], "text": q["text"].strip()} for q in finding["quotes"]],
                       "actions": []}
            recipient = self.data.team_manager(finding["beneficiary_manager_id"]) or {}
            for action_type in dict.fromkeys(finding["action_types"]):
                if not action_allowed(action_type, finding, pool, index):
                    result["internal"]["withheld"].append({"finding_id": fid, "check": "action_trigger_mismatch",
                                                           "action_type": action_type})
                    continue
                person = finding["kind"] == "person"
                checked["actions"].append({
                    "action_id": f"ACT-{fid[5:]}-{len(checked['actions']) + 1}", "action_type": action_type,
                    "subject_kind": "person" if person else "team",
                    "subject_id": finding["employee_ids"][0] if person else home,
                    "beneficiary_team": team, "beneficiary_manager_id": finding["beneficiary_manager_id"], "work_refs": refs,
                    # Allow-list: the partner manager is named only in their own A2/A4 recipient field.
                    "recipient": {"manager_id": recipient.get("manager_id"), "name": recipient.get("manager_name")}
                                 if action_type in ("A2", "A4") and recipient else None,
                    "draft_text": draft(action_type, checked, names, recipient.get("manager_name") or f"{team} manager")})
            result["findings"].append(checked)
        for lead in result["team_pattern_leads"]:
            lead["judged"] = "supported" if lead["beneficiary_team"] in supported else "not_supported"
        withheld = [w for w in result["internal"]["withheld"] if "action_type" not in w]
        if len(findings) == withdrawn:
            status = "no_findings"
        elif not passed:
            status = "all_withheld"
        elif withheld or selection == "failed":
            status = "partial"
        else:
            status = "findings"
        return self._finish(result, status)

    def _finish(self, result, status, reason=None):
        result["status"] = status
        result["internal"]["failure_reason"] = reason
        result["usage"] = {"calls": self.calls, "selection_calls": self.kinds.count("selection"),
                           "schema_retries": int(self.retry_used and not self.repaired),
                           "repair_calls": int(self.repaired), **self.usage}
        names = {p["Employee_ID"]: p["Employee_Name"] for p in self.data.roster()}
        result["section"] = provenance(result, render(result, names, reason))
        record("agent_finished", agent=self.name, status=status, calls=self.calls,
               findings=len(result["section"]["finding_ids"]))
        return result

"""Code checks for Discovery's model outputs. A failing finding is sent back once with its failed check; if it still fails it is withheld."""

import re

ACTION_TYPES = ("A1", "A2", "A3", "A4", "A5", "A6")
REJECTION_REASONS = ("already_recognized", "own_team_help", "no_hidden_work", "insufficient_evidence",
                     "effort_without_impact", "credited_to_someone_else", "workload_only")
VISIBILITY = ("praise_not_shared", "no_feedback", "shared")
RECOGNITION = ("recognized", "not_recognized", "unknown")
TEXT_LIMIT = 400
QUOTE_MIN = 10


class SchemaFailure(ValueError):
    """A model output that does not match its contract; `code` is a fixed enum, never source text."""

    def __init__(self, code):
        super().__init__(code)
        self.code = code


def check_selection(summary, ids):
    """Raise SchemaFailure unless `ids` is exactly the requested set of distinct summary IDs."""
    if not isinstance(ids, list) or any(not isinstance(e, str) for e in ids):
        raise SchemaFailure("selection_not_a_list")
    if len(set(ids)) != len(ids):
        raise SchemaFailure("selection_duplicate")
    if set(ids) & set(summary["lowest"]):
        raise SchemaFailure("selection_satisfaction_slot")
    if not set(ids) <= {line["employee_id"] for line in summary["lines"]}:
        raise SchemaFailure("selection_unknown_id")
    if len(ids) != summary["selection_count"]:
        raise SchemaFailure("selection_wrong_count")
    return list(ids)


def _strings(value, limit=None):
    return isinstance(value, list) and all(isinstance(v, str) and v for v in value) and (limit is None or len(value) <= limit)


def check_judgment_schema(output):
    """Validate the judgment output's shape; strict tool schemas are not trusted to be enforced."""
    if not isinstance(output, dict) or set(output) != {"findings", "rejected"}:
        raise SchemaFailure("judgment_keys")
    if not isinstance(output["findings"], list) or not isinstance(output["rejected"], list):
        raise SchemaFailure("judgment_lists")
    keys = {"kind", "employee_ids", "beneficiary_manager_id", "work_summary", "why_it_matters",
            "visibility_state", "recognition_state", "evidence_ids", "quotes", "action_types"}
    for finding in output["findings"]:
        if not isinstance(finding, dict) or set(finding) != keys:
            raise SchemaFailure("finding_keys")
        if finding["kind"] not in ("person", "team_pattern") or not _strings(finding["employee_ids"], 10) \
                or not finding["employee_ids"] or not _strings(finding["evidence_ids"], 12) or not finding["evidence_ids"]:
            raise SchemaFailure("finding_fields")
        if not all(isinstance(finding[k], str) and finding[k].strip() for k in ("beneficiary_manager_id", "work_summary", "why_it_matters")):
            raise SchemaFailure("finding_text")
        if finding["visibility_state"] not in VISIBILITY or finding["recognition_state"] not in RECOGNITION:
            raise SchemaFailure("finding_states")
        if not isinstance(finding["action_types"], list) or any(a not in ACTION_TYPES for a in finding["action_types"]):
            raise SchemaFailure("finding_actions")
        if not isinstance(finding["quotes"], list) or any(
                not isinstance(q, dict) or set(q) != {"source_id", "text"} or not all(isinstance(q[k], str) for k in q)
                for q in finding["quotes"]):
            raise SchemaFailure("finding_quotes")
    for item in output["rejected"]:
        if not isinstance(item, dict) or set(item) != {"employee_id", "reason"} \
                or not isinstance(item["employee_id"], str) or item["reason"] not in REJECTION_REASONS:
            raise SchemaFailure("rejected_fields")
    return output


def pool_index(pool):
    """record_id -> {'item': visible item, 'people': employees whose bounded items include it}."""
    index = {}
    for person in pool["people"]:
        for item in person["items"]:
            entry = index.setdefault(item["record_id"], {"item": item, "people": set()})
            entry["people"].add(person["employee_id"])
    return index


def unit_list(items, home_manager):
    """Cross-team units of `items`, grouped by work_refs and judged with the same fields.

    One contribution spans its record, feedback and threads. An item with no contribution ref belongs to the
    informal unit of its thread, blocker or incident ref (help with no formal contribution record); items without
    any work_ref (goals, outcomes, work requests) are not help and form no unit. Each unit carries every record
    of `items` (type, id, partner, flags, praise, record ids, first/last date)."""
    groups = {}
    for i in items:
        if i.get("partner_message") or i.get("beneficiary_manager_id") in (None, home_manager):
            continue
        refs = i.get("work_refs") or []
        kinds = {r.get("type") for r in refs}
        for ref in refs:
            if "contribution" in kinds and ref.get("type") != "contribution":
                continue
            c = groups.setdefault((ref.get("type"), ref["id"]), {
                "type": ref.get("type"), "id": ref["id"], "partner": i["beneficiary_manager_id"], "unrecognized": True,
                "formal": False, "unshared": False, "shared": False, "records": [], "dates": [], "partner_records": []})
            c["records"].append(i.get("record_id"))
            c["dates"].append(i.get("event_date") or "")
            c["unrecognized"] &= i.get("closing_context", {}).get("recognition_state") == "no_recognition_event_recorded"
            details = i.get("details", {})
            c["formal"] |= bool(details.get("Work_Request_ID"))
            if i.get("source") == "HR_recognition_feedback":
                c["unshared" if not details.get("shared_as_of") else "shared"] = True
    # Other authors' messages in a thread unit are context only: never records, flags or dates of the person.
    for i in items:
        if i.get("partner_message"):
            for ref in i.get("work_refs") or []:
                if (ref.get("type"), ref["id"]) in groups:
                    groups[(ref["type"], ref["id"])]["partner_records"].append((i.get("event_date") or "", i.get("record_id")))
    units = []
    for c in groups.values():
        dates = sorted(d for d in c.pop("dates") if d)
        c["records"] = list(dict.fromkeys(c["records"]))
        c["partner_records"] = sorted(set(map(tuple, c["partner_records"])))
        c.update(praise="not_shared" if c["unshared"] else "shared" if c["shared"] else "none",
                 first_date=dates[0][:10] if dates else None, last_date=dates[-1][:10] if dates else None)
        units.append(c)
    return units


def unit_pick(unit, limit=4):
    """The records shown for a unit, at most `limit`: the person's own, plus the latest partner messages after
    the person's first record (one slot is kept for them when the thread has any)."""
    partner = [tuple(p) for p in unit.get("partner_records") or []]
    own = unit["records"][:limit - 1 if partner else limit]
    first = unit["first_date"] or ""
    later = sorted(partner, key=lambda p: (p[0][:10] >= first, p[0]), reverse=True)[:limit - len(own)]
    return own + [record for _, record in later]


def _units(person, home_manager):
    """The person's cross-team units over all their period records (`units`, set by the prefilter), else over their items."""
    units = person["units"] if "units" in person else unit_list(person["items"], home_manager)
    return [u for u in units if u["partner"] not in (None, home_manager)]


def _hidden(contribution):
    """Judgment rule: no recognition event, and not assigned by a formal work request unless its partner praise never reached the manager."""
    return contribution["unrecognized"] and (not contribution["formal"] or contribution["unshared"])


def disputed_rejections(output, pool, home_manager):
    """IDs rejected as already_recognized or no_hidden_work although the person has a hidden cross-team unit (contribution or informal help)."""
    people = {p["employee_id"]: p for p in pool["people"]}
    return [r["employee_id"] for r in output["rejected"]
            if r["reason"] in ("already_recognized", "no_hidden_work") and r["employee_id"] in people
            and any(_hidden(u) for u in _units(people[r["employee_id"]], home_manager))]


def hidden_units(pool, home_manager):
    """Per person, the units code counts as hidden, so the model sees which ones (information, not a verdict).

    Counted over all period records; record_ids lists only the records present in the person's items."""
    units = {}
    for p in pool["people"]:
        shown = {i.get("record_id") for i in p["items"]}
        found = [{"unit_id": u["id"], "partner": u["partner"], "record_ids": [r for r in u["records"] if r in shown],
                  "why": "partner praise not shared" if u["formal"] else "no recognition event",
                  "formal": u["formal"], "praise": u["praise"], "record_count": len(u["records"]),
                  "first_date": u["first_date"], "last_date": u["last_date"]}
                 for u in _units(p, home_manager) if _hidden(u)]
        if found:
            units[p["employee_id"]] = found
    return units


def units_not_shown(person, home_manager, per_unit=4):
    """Units whose picked records (`unit_pick`) are not all among the person's items."""
    shown = {i.get("record_id") for i in person["items"]}
    return sum(not set(unit_pick(u, per_unit)) <= shown for u in _units(person, home_manager))


def record_facts(pool, home_manager, limit=5):
    """Per-person counts over all the person's period records (no model text); most hidden cross-team units (contributions and informal help) first."""
    facts = []
    for p in pool["people"]:
        # Distinct units, not items: one contribution appears as its record, its feedback and its threads
        # (live run 2026-11-28: 14 items for Jonah's 8 contributions, the count the answer above shows).
        units = _units(p, home_manager)
        facts.append({"employee_id": p["employee_id"], "name": p["name"],
                      "cross_team_items": sum(u["type"] == "contribution" for u in units),
                      "hidden_items": sum(_hidden(u) for u in units),
                      "help_threads": sum(u["type"] != "contribution" for u in units),
                      "partner_teams": len({u["partner"] for u in units})})
    return sorted(facts, key=lambda f: (-f["hidden_items"], -f["cross_team_items"], -f["help_threads"],
                                        f["employee_id"]))[:limit]


def _load_above_range(person):
    return sum(q["weeks_above_team_range"] for field in person.get("context", {}).get("workload", {}).values()
               for q in field.get("quarters", []))


def check_finding(finding, pool, index, home_manager):
    """Return None when the finding passes, else the first failing check (fixed enum)."""
    people = {p["employee_id"]: p for p in pool["people"]}
    ids = finding["employee_ids"]
    if len(set(ids)) != len(ids) or any(e not in people for e in ids):
        return "person_not_in_pool"
    if (finding["kind"] == "person") != (len(ids) == 1):
        return "kind_mismatch"
    if any(e not in index for e in finding["evidence_ids"]):
        return "unknown_evidence_id"
    cited = [index[e] for e in finding["evidence_ids"]]
    if any(not entry["people"] & set(ids) for entry in cited):
        return "evidence_not_for_subject"
    for quote in finding["quotes"]:
        text = quote["text"].strip()
        if quote["source_id"] not in finding["evidence_ids"] or len(text) < QUOTE_MIN \
                or text not in index[quote["source_id"]]["item"].get("text", ""):
            return "quote_not_in_source"
    beneficiary = finding["beneficiary_manager_id"]
    if beneficiary == home_manager:
        return "own_team_help"
    if beneficiary not in {entry["item"].get("beneficiary_manager_id") for entry in cited}:
        return "beneficiary_not_in_evidence"
    items = [entry["item"] for entry in cited]
    feedback = [i for i in items if i["source"] == "HR_recognition_feedback"]
    visibility = finding["visibility_state"]
    if visibility == "praise_not_shared" and not any(not i.get("details", {}).get("shared_as_of") for i in feedback):
        return "visibility_not_supported"
    if visibility == "shared" and not any(i.get("details", {}).get("shared_as_of") for i in feedback):
        return "visibility_not_supported"
    if visibility == "no_feedback" and feedback:
        return "visibility_not_supported"
    if visibility == "no_feedback":
        # Plan 6.2 "help with no partner feedback": uncited feedback from the beneficiary on the same work counts too.
        work_keys = {(r["type"], r["id"]) for i in items for r in i.get("work_refs") or []}
        if any(i["source"] == "HR_recognition_feedback" and i.get("beneficiary_manager_id") == beneficiary
               and work_keys & {(r["type"], r["id"]) for r in i.get("work_refs") or []}
               for e in ids for i in people[e]["items"]):
            return "visibility_not_supported"
    # Coverage applies to work records; self-review and weekly activity rows carry no work anchor.
    work = [i for i in items if i.get("work_refs")]
    states = [i.get("closing_context", {}) for i in work]
    recognition = finding["recognition_state"]
    if recognition == "recognized" and not any(s.get("recognition_state") == "recorded" for s in states):
        return "recognition_not_supported"
    if recognition == "not_recognized":
        if any(s.get("recognition_state") == "recorded" for s in states):
            return "contradicts_recognition_record"
        if not states or any(s.get("absence_coverage") != "complete" for s in states):
            return "not_recognized_under_unknown_coverage"
    if len(finding["work_summary"]) > TEXT_LIMIT or len(finding["why_it_matters"]) > TEXT_LIMIT:
        return "text_too_long"
    return None


CHECK_MEANING = {
    "person_not_in_pool": "an employee_id is not in the pool",
    "kind_mismatch": "kind person needs exactly one employee_id; team_pattern several",
    "unknown_evidence_id": "an evidence_id is not a record_id in the pool",
    "evidence_not_for_subject": "a cited record does not belong to the subject",
    "quote_not_in_source": "each quote must be an exact substring (10+ characters) of the text of a cited record, and its source_id must be in evidence_ids",
    "own_team_help": "beneficiary_manager_id is the home team",
    "beneficiary_not_in_evidence": "no cited record has this beneficiary_manager_id",
    "visibility_not_supported": "visibility_state must match the cited partner feedback (shared_as_of false = praise_not_shared, true = shared, none on the work = no_feedback)",
    "recognition_not_supported": "recognized needs a cited work record with recognition_state recorded",
    "contradicts_recognition_record": "not_recognized, but a cited work record has recognition_state recorded",
    "not_recognized_under_unknown_coverage": "not_recognized needs every cited work record with no_recognition_event_recorded and absence_coverage complete",
    "text_too_long": "work_summary and why_it_matters are at most 400 characters"}


def repair_facts(finding, check, pool, index):
    """What the failed check turns on, from the pool: the cited records, where each quote is found, feedback on the same work."""
    cited = []
    for e in finding["evidence_ids"]:
        item = index.get(e, {}).get("item")
        cited.append({"record_id": e, "in_pool": False} if item is None else {
            "record_id": e, "source": item["source"], "beneficiary_manager_id": item.get("beneficiary_manager_id"),
            "work_refs": item.get("work_refs"), "shared_as_of": item.get("details", {}).get("shared_as_of"),
            "recognition_state": item.get("closing_context", {}).get("recognition_state"),
            "absence_coverage": item.get("closing_context", {}).get("absence_coverage"), "text": item.get("text")})
    quotes = [{"source_id": q["source_id"], "text": q["text"],
               "found_in_records": [r for r, v in index.items() if q["text"].strip() in v["item"].get("text", "")]}
              for q in finding["quotes"]]
    work = {(r["type"], r["id"]) for c in cited for r in c.get("work_refs") or []}
    people = {p["employee_id"]: p for p in pool["people"]}
    feedback = [{"record_id": i["record_id"], "beneficiary_manager_id": i.get("beneficiary_manager_id"),
                 "shared_as_of": i.get("details", {}).get("shared_as_of"), "cited": i["record_id"] in finding["evidence_ids"]}
                for e in finding["employee_ids"] if e in people for i in people[e]["items"]
                if i["source"] == "HR_recognition_feedback" and work & {(r["type"], r["id"]) for r in i.get("work_refs") or []}]
    return {"failed_check": check, "meaning": CHECK_MEANING.get(check), "cited_records": cited, "quotes": quotes,
            "partner_feedback_on_the_same_work": feedback}


def action_allowed(action_type, finding, pool, index):
    """Whether the action's trigger (plan 6.2) fits the checked finding."""
    person = finding["kind"] == "person"
    if action_type == "A1":
        return person and finding["recognition_state"] != "recognized"
    if action_type == "A2":
        return person and finding["visibility_state"] == "no_feedback"
    if action_type == "A3":
        # Plan 6.2: load above the normal range; a cited weekly row alone does not show that.
        subject = next(p for p in pool["people"] if p["employee_id"] == finding["employee_ids"][0])
        return person and _load_above_range(subject) > 0
    if action_type == "A4":
        return finding["visibility_state"] == "praise_not_shared"
    if action_type == "A5":
        return person
    if action_type == "A6":
        return finding["kind"] == "team_pattern"
    return False


def redact(text, sanitize, own_ids):
    """Replace outside names and IDs; returns (text, replacements). Own-team IDs stay."""
    cleaned = sanitize(text)
    count = int(cleaned != text)
    foreign = [m for m in set(re.findall(r"(?<!\w)E\d{4}(?!\w)", cleaned)) if m not in own_ids]
    for identifier in foreign:
        cleaned = re.sub(r"(?<!\w)" + identifier + r"(?!\w)", "[colleague outside the team]", cleaned)
        count += 1
    return cleaned, count


def rank_key(finding, index):
    """Plan 3.4: independent source types, then a linked goal or blocker, then recency."""
    items = [index[e]["item"] for e in finding["evidence_ids"]]
    linked = any(i["source"] in ("OP_dependency_blockers", "OP_team_goals", "OP_goal_outcomes")
                 or i.get("details", {}).get("Team_Goal_ID") or i.get("details", {}).get("Blocked_Team_Goal_ID")
                 for i in items)
    return (len({i["source"] for i in items}), linked, max((i.get("event_date") or "") for i in items))

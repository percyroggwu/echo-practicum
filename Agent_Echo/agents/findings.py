"""Stable review units: partial release never reconstructs a rejected draft."""

import re


def clarification_question(value):
    """Nullable-tool interoperability: never ask a manager the literal 'None'."""
    if value is None:
        return None
    if not isinstance(value, str) or len(value) > 500:
        raise ValueError("Clarification must be a bounded question or null.")
    value = value.strip()
    if value.casefold() in {"", "none", "null", "n/a", "not applicable"}:
        return None
    # Runs 57/61: "None - all necessary details are supplied." is a null written as text, not a question.
    if "?" not in value and re.match(r"(none|null|n/a|not applicable|no clarification|no missing)\b", value, re.I):
        return None
    return value


def normalize_citations(text, known):
    """Normalize explicit references to known sources, never invent new sources."""
    for source in sorted(known, key=len, reverse=True):
        escaped = re.escape(source)
        text = re.sub(r"`+\s*"+escaped+r"\s*`+", lambda _: "["+source+"]", text)
        text = re.sub(r"【\s*"+escaped+r"\s*】", lambda _: "["+source+"]", text)
    def expand(match):
        ids = [part.strip() for part in match[1].split(",")]
        return " ".join("["+key+"]" for key in ids) if all(key in known for key in ids) else match[0]
    return re.sub(r"\[([^\[\]\n]+,[^\[\]\n]+)\]", expand, text)


def cited_findings(answer):
    """Review substantive blocks, including uncited ones; skip plain formatting."""
    findings = []
    for text in re.split(r"\n\s*\n", answer.strip()):
        if not text.strip():
            continue
        if re.fullmatch(r" {0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})", text.rstrip("\r")):
            continue
        if "\n" not in text and not re.search(r"\d", text) and len(text) < 90 \
                and (re.fullmatch(r"\*\*[^*]+\*\*:?", text) or re.fullmatch(r"#{1,6}\s+[^\n]+", text)):
            continue
        citations = sorted(set(re.findall(r"\[([A-Za-z0-9_:-]+)\]", text)))
        findings.append({"finding_id": f"F{len(findings)+1}", "text": text,
                         "citation_ids": citations})
    if len(findings) > 32:
        raise ValueError("Answer has too many finding blocks; narrow or summarize the answer.")
    return findings


def safe_follow_up(targets, declined=()):
    messages = {"DataBuilder": "The numerical calculation or its population still requires correction.",
                "TextBuilder": "The textual interpretation or its source coverage still requires review.",
                "Visualizer": "The chart needs correction before it can be released.",
                "Orchestrator": "Some conclusions or their presentation still require correction.",
                "clarify": "A necessary part of the request needs clarification."}
    # A declined task was not analyzed; "requires correction" would describe work that never happened.
    declined_messages = {"DataBuilder": "The numeric specialist declined its task, so that part of the request was not analyzed.",
                         "TextBuilder": "The text specialist declined its task, so that part of the request was not analyzed."}
    return [declined_messages[t] if t in declined and t in declined_messages else messages[t]
            for t in sorted(set(targets)) if t in messages]


def unresolved_follow_up(verdict):
    """Publish current reviewed gaps, not a generic diagnosis based on agent name."""
    from .validation import planning_value

    messages = list(getattr(verdict, "deterministic_issues", [])) + list(getattr(verdict, "issues", []))
    # Collapse only explicitly linked same-obligation variants, not semantic guesses.
    for item in getattr(verdict, 'corrections', []):
        variants = {record.get('issue') for record in item.get('provenance_records', [])}
        messages = [item['issue'] if message in variants else message for message in messages]
    if not messages:
        messages = [item.get("reason", "A finding still requires review.") for item in verdict.findings if item.get("status") != "supported"]
    for correction in getattr(verdict, "corrections", []):
        origin = correction.get("origin_candidate_id")
        if not origin:
            continue
        old = correction.get("issue")
        refs = ", ".join(correction.get("citation_ids", []))
        reasons = "; ".join(item["reason"] for item in correction.get("assertion_assessments", []) if item.get("reason"))
        prefix = "Earlier-draft review remains unresolved" if origin != getattr(verdict, "candidate_id", None) else "A reviewed passage requires correction"
        replacement = prefix + (" (sources: " + refs + ")" if refs else "") + (": " + reasons if reasons else ".")
        messages = [replacement if text == old else text for text in messages]
    # The diagnostics redactor also bounds each model-authored review message.
    return list(dict.fromkeys(planning_value(text)["value"] for text in messages
                              if isinstance(text, str) and text.strip()))

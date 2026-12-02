"""Source-bound facts, controlled numeric rendering and claim-level provenance.

This validates reproducibility, not the semantic correctness of arbitrary SQL or
model interpretations. Those still need independent review and human evaluation.
"""

from decimal import Decimal
from datetime import date
import hashlib
import itertools
import json
import math
import re
from collections import Counter

from .validation import ValidationError, minimal_value, numeric_fragment
from .findings import normalize_citations

GROUNDING_VERSION = "source-facts-v7"
NARRATIVE_LIMIT = 12
FACT_ID_LIMIT = 24
GROUNDING_VERSIONS = {"source-facts-v1", "source-facts-v2", "source-facts-v3", "source-facts-v4", "source-facts-v5", "source-facts-v6", GROUNDING_VERSION}


def fail(code, field, message, **details):
    raise ValidationError(code, field, message, **details)


def stable_id(kind, value):
    raw = json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False)
    return kind + hashlib.sha256(raw.encode("utf-8")).hexdigest()[:12]


def number(value):
    return type(value) in (int, float) and math.isfinite(value)


def fmt(value):
    value = Decimal(str(value))
    return format(value, "f").rstrip("0").rstrip(".") if "." in format(value, "f") else str(value)


def cell(value):
    # Preserve literal source strings without breaking table or citation syntax.
    if value is None:
        return "Unavailable"
    return str(value).replace("|", "\\|").replace("\n", " ").replace("[", "&#91;").replace("]", "&#93;")


def citations(ids):
    return " ".join("[" + key + "]" for key in sorted(set(ids)))


class FactCatalog:
    def __init__(self, evidence, scope):
        self.scope = scope
        self.sources = {}
        self.facts = {}
        self.classification_fact_ids = []
        surveys = []
        for source in evidence:
            key = source.get("citation_id")
            if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9_:-]+", key):
                fail("source_identity", "evidence", "Evidence needs a valid source identifier.")
            if key in self.sources and self.sources[key] != source:
                fail("source_collision", "evidence", "One source identifier has conflicting records.")
            self.sources[key] = source
            if "scope" in source and source["scope"] != scope:
                fail("source_scope", "evidence", "Evidence scope differs from the authorized scope.")
            if source.get("truncated"):
                continue
            rows = source.get("rows")
            if not isinstance(rows, list) or not rows or not all(isinstance(r, dict) for r in rows):
                continue
            if source.get("producer") != "DataBuilder" and source.get("kind") != "survey_sentiment":
                continue
            refs = [key]
            semantics = "catalog metric" if source.get("metric_id") else \
                "provisional sentiment aggregation" if source.get("kind") == "survey_sentiment" else \
                "exploratory SQL; metric grain and meaning require independent review"
            columns = list(rows[0])
            if any(list(row) != columns for row in rows):
                fail("table_columns", "evidence.rows", "Table rows need consistent columns.")
            table = "Source rows (" + semantics + ") " + citations(refs) + "\n\n"
            table += "| " + " | ".join(cell(c) for c in columns) + " |\n"
            table += "| " + " | ".join("---" for _ in columns) + " |\n"
            table += "\n".join("| " + " | ".join(cell(row[c]) for c in columns) + " |" for row in rows)
            self.add("table", table, refs, {"rows": rows, "columns": columns}, semantics)
            if source.get('source_facts_version') == 'source-facts-v7':
                records = source.get('classification_records')
                if not isinstance(records, list) or len({r.get('citation_id') for r in records}) != len(records):
                    fail('classification_identity', 'evidence.classification_records', 'Each released comment needs one classification record.')
                text = 'Per-comment classifications (provisional model labels) ' + citations(refs)
                text += '\n\n| Comment source | Classification |\n| --- | --- |\n'
                text += '\n'.join('| ' + cell(r['citation_id']) + ' | ' + cell(r['label']) + ' |' for r in records)
                self.add('table', text, refs, {'type': 'sentiment_classifications', 'records': records,
                    'classification_binding': source['classification_binding']}, semantics)
                self.classification_fact_ids.append(next(reversed(self.facts)))
            dimension = source.get("metric_arguments", {}).get("dimension")
            for index, row in enumerate(rows):
                context = ", ".join(cell(row[k]) for k in ("Team", "Dimension", "Survey_Date", "Week_Start") if row.get(k) is not None)
                if dimension:
                    context = cell(dimension) + (", " + context if context else "")
                for column, value in row.items():
                    if number(value):
                        text = (context + ": " if context else "Source row " + str(index + 1) + ": ")
                        if semantics.startswith("exploratory"):
                            text = "Exploratory SQL output (metric meaning unvalidated): " + text
                        text += cell(column) + " = " + fmt(value) + ". " + citations(refs)
                        unit = "unspecified in exploratory query"
                        if source.get("metric_id") == "survey_trend":
                            unit = {"Responses": "survey responses", "Mean_Score": "recorded score points",
                                    "Favorable_Percent": "percent of responses rated 4 or 5"}.get(column, "source-defined")
                        elif source.get("metric_id") == "cross_team_contributions":
                            unit = ("hours" if column.endswith("_Hours") else
                                    "percent" if column.endswith("_Percent") else
                                    "distinct people" if column == "Unnoticed_People" else
                                    "distinct own-team contributions" if column == "Own_Team_Contributions" else
                                    "distinct cross-team contributions")
                        elif source.get("kind") == "survey_sentiment":
                            unit = "percent of eligible comments" if column.endswith("_percent") else "eligible comments"
                        self.add("observed", text, refs, {"row": index, "column": column, "value": value, "unit": unit}, semantics)
            if source.get("metric_id") == "survey_trend" and dimension:
                for row in rows:
                    if row.get("Team") is not None and row.get("Survey_Date") is not None:
                        surveys.append((dimension, row, key))
        self.survey_comparisons(surveys)
        for source in self.sources.values():
            if source.get('source_facts_version') == 'source-facts-v7':
                self.check_classifications(source)
        if len(self.facts) > 1024:
            fail("fact_catalog_size", "evidence", "Too many facts; narrow or aggregate the requested evidence.")

    def check_classifications(self, source):
        records = source['classification_records']
        expected = hashlib.sha256(json.dumps({'scope': source['scope'],
            'rubric_version': source['rubric_version'], 'records': records}, sort_keys=True).encode()).hexdigest()
        if expected != source['classification_binding']:
            fail('classification_binding', 'evidence.classification_records', 'Classification binding changed.')
        counts = Counter(r['label'] for r in records)
        labels = ('positive', 'negative', 'neutral', 'mixed', 'indeterminate')
        if set(counts) - set(labels) or len(records) != sum(row['Eligible_Comments'] for row in source['rows']) or any(
                counts[label] != sum(row[label + '_count'] for row in source['rows']) for label in labels):
            fail('classification_counts', 'evidence.classification_records', 'Classification records differ from released aggregates.')
        for record in records:
            doc = self.sources.get(record['citation_id'], {})
            text = doc.get('text', doc.get('response_text'))
            if not isinstance(text, str) or hashlib.sha256(text.encode()).hexdigest() != record['source_hash']:
                fail('classification_source', 'evidence.classification_records', 'Classification source identity changed.')

    def bind_classification_display(self, payload, role):
        """Use source records for the classification display, never reconstructed labels."""
        if role == 'Orchestrator' and isinstance(payload.get('fact_ids'), list):
            payload['fact_ids'] = list(dict.fromkeys([*payload['fact_ids'], *self.classification_fact_ids]))
        return payload

    def add(self, kind, text, refs, operation, semantics="catalog metric"):
        fact = {"kind": kind, "text": text, "citation_ids": sorted(set(refs)),
                "operation": operation, "scope": self.scope, "query_semantics": semantics,
                "source_metrics": [{"citation_id": k, "metric_id": self.sources[k].get("metric_id"),
                    "arguments": self.sources[k].get("metric_arguments", {})} for k in sorted(set(refs))]}
        identity = stable_id("FACT_", fact)
        self.facts[identity] = {"fact_id": identity, **fact}

    def survey_comparisons(self, rows):
        groups = {}
        for dimension, row, key in rows:
            group = groups.setdefault((dimension, row["Team"]), {})
            date = row["Survey_Date"]
            if date in group and group[date][0] != row:
                fail("survey_duplicate_date", "evidence.rows", "Conflicting rows for a survey dimension, team and date.")
            group[date] = (row, key)
        for (dimension, team), dates in groups.items():
            ordered = sorted(dates)
            pairs = list(zip(ordered, ordered[1:]))
            if len(ordered) > 2:
                pairs.append((ordered[0], ordered[-1]))
            for start, end in pairs:
                before, a = dates[start]
                after, b = dates[end]
                for column, unit in (("Mean_Score", "score points"), ("Favorable_Percent", "percentage points")):
                    if not number(before.get(column)) or not number(after.get(column)):
                        continue
                    delta = Decimal(str(after[column])) - Decimal(str(before[column]))
                    direction = "increased" if delta > 0 else "decreased" if delta < 0 else "was unchanged"
                    text = f"{cell(dimension)} ({cell(team)}), {start} to {end}: {column} {direction}"
                    if delta:
                        text += f" by {fmt(abs(delta))} {unit}"
                    text += f", from {fmt(before[column])} to {fmt(after[column])}. " + citations([a, b])
                    self.add("calculated", text, [a, b], {"type": "difference", "column": column,
                        "start": start, "end": end, "before": before[column], "after": after[column],
                        "delta": str(delta), "unit": unit})
        for (first, team), (second, other_team) in itertools.combinations(sorted(groups), 2):
            if team != other_team:
                continue
            a_dates, b_dates = groups[first, team], groups[second, team]
            matched = sorted(a_dates.keys() & b_dates.keys())
            all_dates = sorted(a_dates.keys() | b_dates.keys())
            refs = [item[1] for item in [*a_dates.values(), *b_dates.values()]]
            combined_rows = []
            header = ["Survey date"] + [f"{dimension}: {column}" for dimension in (first, second)
                                         for column in ("Responses", "Mean_Score", "Favorable_Percent")]
            for date in all_dates:
                values = [date]
                for dates in (a_dates, b_dates):
                    row = dates[date][0] if date in dates else {}
                    values.extend(row.get(c) for c in ("Responses", "Mean_Score", "Favorable_Percent"))
                combined_rows.append(values)
            table = f"Survey comparison table ({cell(team)}); mean scores use the recorded scale and favorable values are percentages. " + citations(refs)
            table += "\n\n| " + " | ".join(cell(c) for c in header) + " |\n"
            table += "| " + " | ".join("---" for _ in header) + " |\n"
            table += "\n".join("| " + " | ".join(cell(v) for v in row) + " |" for row in combined_rows)
            self.add("table", table, refs, {"type": "survey_comparison_table", "columns": header, "rows": combined_rows})
            for column, unit in (("Mean_Score", "score points"), ("Favorable_Percent", "percentage points")):
                counts, refs = {"higher": 0, "lower": 0, "equal": 0}, []
                for date in matched:
                    a, a_id = a_dates[date]
                    b, b_id = b_dates[date]
                    if not number(a.get(column)) or not number(b.get(column)):
                        continue
                    delta = Decimal(str(a[column])) - Decimal(str(b[column]))
                    direction = "higher" if delta > 0 else "lower" if delta < 0 else "equal"
                    counts[direction] += 1
                    refs.extend([a_id, b_id])
                    relation = direction + (" to" if direction == "equal" else " than")
                    text = f"On {date} ({cell(team)}), {cell(first)} {column} ({fmt(a[column])}) was {relation} "
                    text += f"{cell(second)} ({fmt(b[column])}); difference = {fmt(delta)} {unit}. " + citations([a_id, b_id])
                    self.add("calculated", text, [a_id, b_id], {"type": "comparison", "date": date,
                        "column": column, "first": first, "second": second, "delta": str(delta), "unit": unit})
                if refs:
                    text = f"Across {sum(counts.values())} matched survey dates ({cell(team)}), {cell(first)} {column} "
                    text += f"was higher than {cell(second)} on {counts['higher']} dates, lower on {counts['lower']}, "
                    text += f"and equal on {counts['equal']}. " + citations(refs)
                    self.add("calculated", text, refs, {"type": "comparison_coverage", "column": column,
                        "first": first, "second": second, "counts": counts})

    def public(self):
        return [{k: fact[k] for k in ("fact_id", "kind", "text", "query_semantics")} for fact in self.facts.values()]

    def model_view(self, text_limit=1200):
        """Compact catalog for model prompts: per-cell facts grouped by source row, ids and text unchanged.
        It shows every row of each tabular source, so model history may omit them (runtime.without_rows)."""
        view, groups = [], {}
        grouped = {f["citation_ids"][0] for f in self.facts.values() if f["kind"] == "observed"}
        for fact in self.facts.values():
            if fact["kind"] != "observed":
                # A table without per-cell facts (text-only rows) is the model's only copy of its rows: never cut it.
                whole = fact["kind"] == "table" and not set(fact["citation_ids"]) & grouped
                text = fact["text"] if whole or len(fact["text"]) <= text_limit else fact["text"][:text_limit] + " ... (rendered in full)"
                view.append({"fact_id": fact["fact_id"], "kind": fact["kind"], "text": text, "query_semantics": fact["query_semantics"]})
                continue
            key, op = fact["citation_ids"][0], fact["operation"]
            if key not in groups:
                columns = list(self.sources[key]["rows"][0])
                numeric = [c for c in columns if any(number(r[c]) for r in self.sources[key]["rows"])]
                groups[key] = {"cells": {}, "entry": {"kind": "observed", "citation_id": key, "query_semantics": fact["query_semantics"],
                    "label_columns": [c for c in columns if c not in numeric], "fact_columns": numeric, "rows": []}}
                view.append(groups[key]["entry"])
            groups[key]["cells"][op["row"], op["column"]] = [fact["fact_id"], op["value"]]
        for key, group in groups.items():
            entry = group["entry"]
            for index, row in enumerate(self.sources[key]["rows"]):
                # A cell with no fact (NULL or text in a numeric column) keeps its raw value.
                entry["rows"].append({"row": index + 1, "labels": [row.get(c) for c in entry["label_columns"]],
                                      "facts": [group["cells"].get((index, c), row.get(c)) for c in entry["fact_columns"]]})
        return view


def answer_schema(role):
    narrative = {"type": "array", "maxItems": NARRATIVE_LIMIT, "items": {"type": "object", "properties": {
        "text": {"type": "string", "minLength": 1, "maxLength": 600},
        "citation_ids": {"type": "array", "minItems": 1, "items": {"type": "string"}},
        "quote": {"type": ["string", "null"], "maxLength": 400,
                  "description": "Supply a literal excerpt for an illustrative example. Use null for an interpretation of cited text or rows, regardless of source count. Proposals use null."}},
        "required": ["text", "citation_ids", "quote"], "additionalProperties": False}}
    return {"fact_ids": {"type": "array", "maxItems": 24, "items": {"type": "string"}},
            "interpretations": narrative, "proposals": narrative}


def narrative_number(text, proposal=False):
    """Skip quarter/ISO-date references, not analytic quantities; meaning is reviewed."""
    temporal = []
    for match in re.finditer(r"\b(?:\d{4}-\d{2}-\d{2}|\d{4}-Q[1-4]|Q[1-4](?:\s+\d{4})?)\b", text, re.I):
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", match.group()):
            try:
                date.fromisoformat(match.group())
            except ValueError:
                continue
        temporal.append(match.span())
    pattern = r"\d|\b(?:percent|percentage points)\b" if proposal else \
        r"\d|\b(?:percent|percentage|majority|minority|all employees|everyone|every quarter|always|never)\b"
    return next((match for match in re.finditer(pattern, text, re.I)
                 if not any(start <= match.start() < end for start, end in temporal)), None)


def normalize_narrative(text, refs, sources, path, normalizations):
    """Normalize unambiguous presentation only; never invent a source or change a quote."""
    original_text, original_refs = text, list(refs)
    normalized_refs = []
    for identity in refs:
        if isinstance(identity, str):
            candidate = identity.strip().strip("`")
            if candidate.startswith("[") and candidate.endswith("]"):
                candidate = candidate[1:-1].strip()
            if candidate in sources:
                identity = candidate
        normalized_refs.append(identity)
    text = normalize_citations(text, sources)

    def inline_citation(match):
        identity = match[1]
        if identity in sources:
            if identity not in normalized_refs:
                normalized_refs.append(identity)
            return ""
        if re.fullmatch(r"(?:SQL\d+|SENTIMENT\d+|[A-Za-z_][A-Za-z0-9_]*:[A-Za-z0-9_-]+)", identity):
            fail("narrative_source_unknown", path + ".text", "Replace the unknown inline source ID with an existing cited source.")
        return match[0]

    text = re.sub(r"\[([^\[\]\n]+)\]", inline_citation, text)
    text = " ".join(text.split())
    if text != original_text or normalized_refs != original_refs:
        normalizations.append({"field": path, "code": "narrative_presentation_normalized",
                               "text_before": original_text, "text_after": text,
                               "citation_ids_before": original_refs, "citation_ids_after": normalized_refs})
    return text, normalized_refs


def render_answer(payload, catalog, role, version=GROUNDING_VERSION, normalizations=None):
    if version not in GROUNDING_VERSIONS:
        fail("answer_version", "grounding.version", "Unsupported source-bound answer version.")
    legacy = version == "source-facts-v1"
    review_signals = version in {"source-facts-v3", "source-facts-v4", "source-facts-v5", "source-facts-v6", "source-facts-v7"}
    normalizations = normalizations if normalizations is not None else []
    if role not in {"Orchestrator", "DataBuilder", "TextBuilder"}:
        fail("answer_role", "role", "Only Orchestrator, Data Builder and Text Builder use this answer contract.")
    if not isinstance(payload, dict) or set(payload) != {"fact_ids", "interpretations", "proposals"}:
        required = {"fact_ids", "interpretations", "proposals"}
        fail("answer_fields", "answer", "Return fact_ids, interpretations and proposals only.",
             missing_fields=sorted(required - set(payload)) if isinstance(payload, dict) else sorted(required),
             unexpected_field_count=len(set(payload) - required) if isinstance(payload, dict) else 0)
    chosen = payload["fact_ids"]
    if not isinstance(chosen, list):
        fail("fact_ids_type", "fact_ids", "fact_ids must be a list of existing catalog identifiers.",
             local_details={"expected_type": "list", **minimal_value(chosen)})
    if len(chosen) > FACT_ID_LIMIT:
        # Medium Luna 9: code adds the classification display facts, so "at most 24" was wrong for a list of 24.
        added = len(set(catalog.classification_fact_ids)) if role == "Orchestrator" else 0
        fail("fact_ids_count", "fact_ids", f"Select at most {max(0, FACT_ID_LIMIT - added)} fact IDs" +
             (f"; code adds the {added} classification display facts to reach the limit of {FACT_ID_LIMIT}." if added else "."),
             expected_count=max(0, FACT_ID_LIMIT - added), actual_count=len(chosen) - added, display_fact_count=added)
    for index, key in enumerate(chosen):
        if not isinstance(key, str):
            fail("fact_id_type", "fact_ids", "Each fact ID must be a string.", item_index=index,
                 local_details={"expected_type": "str", **minimal_value(key)})
        if key not in catalog.facts:
            fail("fact_id_unknown", "fact_ids", "The selected identifier is absent from the supplied fact catalog.",
                 item_index=index, local_details={"expected": "existing catalog fact ID", **minimal_value(key)})
    # Suppress only cells already fully displayed by an exact source table. Keep
    # calculated comparisons and all provenance; this makes no analytic selection.
    covered = {source_id for key in chosen if catalog.facts[key]["kind"] == "table"
               for source_id in catalog.facts[key]["citation_ids"]
               if catalog.facts[key]["operation"].get("rows") == catalog.sources[source_id].get("rows")}
    claims = []
    for key in dict.fromkeys(chosen):
        fact = catalog.facts[key]
        sources = [catalog.sources[k] for k in fact["citation_ids"]]
        if role == "DataBuilder" and any(s.get("producer") != "DataBuilder" for s in sources):
            fail("fact_role", "fact_ids", "Data Builder may select only its numeric source facts.")
        if role == "TextBuilder" and any(s.get("producer") == "DataBuilder" for s in sources):
            fail("fact_role", "fact_ids", "Text Builder may select text or sentiment sources, not Data Builder's SQL facts.")
        if not legacy and fact["kind"] == "observed" and set(fact["citation_ids"]).issubset(covered):
            continue
        claims.append({**fact, "validation": "source_reproducible"})
    for kind in ("interpretations", "proposals"):
        items = payload[kind]
        if not isinstance(items, list):
            fail("narrative_type", kind, "Narrative fields must be lists.",
                 local_details={"expected_type": "list", **minimal_value(items)})
        if len(items) > NARRATIVE_LIMIT:
            fail("narrative_count", kind, "A narrative list may contain at most 12 items.",
                  expected_count=NARRATIVE_LIMIT, actual_count=len(items))
        if role == "DataBuilder" and items:
            fail("narrative_role", kind, "Data Builder selects numeric facts only; this narrative list must be empty.",
                 expected_count=0, actual_count=len(items))
        for index, item in enumerate(items):
            path = kind + f"[{index}]"
            if not isinstance(item, dict) or set(item) != {"text", "citation_ids", "quote"}:
                fail("narrative_fields", path, "Each narrative claim requires text, citation_ids and quote.", item_index=index)
            text, refs, quote = item["text"], item["citation_ids"], item["quote"]
            if review_signals and isinstance(text, str) and isinstance(refs, list):
                text, refs = normalize_narrative(text, refs, catalog.sources, path, normalizations)
            if not isinstance(text, str) or not 1 <= len(text.strip()) <= 600 or (not review_signals and "\n" in text):
                expected = "1-600 characters after whitespace normalization" if review_signals else "1-600 characters, no newline"
                fail("narrative_text", path + ".text", "Use a short narrative item (" + expected + ").",
                     item_index=index, local_details={"expected": expected, **minimal_value(text)})
            if not isinstance(refs, list):
                fail("narrative_sources_type", path + ".citation_ids", "Use a list of source IDs, without citation brackets.", item_index=index)
            if not refs:
                fail("narrative_sources_empty", path + ".citation_ids", "Select an existing source ID for this narrative item.", item_index=index)
            for source_index, identity in enumerate(refs):
                if not isinstance(identity, str):
                    fail("narrative_source_type", path + f".citation_ids[{source_index}]", "Each source ID must be a string.", item_index=index, source_index=source_index)
                if identity not in catalog.sources:
                    fail("narrative_source_unknown", path + f".citation_ids[{source_index}]", "Replace this ID with an available source ID, exactly as supplied and without brackets. Fact IDs belong in fact_ids.", item_index=index, source_index=source_index)
            # No source IDs embedded in model prose: code owns citation placement.
            if not review_signals and re.search(r"\[[^\]]+\]", text):
                fail("embedded_citation", path + ".text", "Put source identifiers in citation_ids, not in the text.", item_index=index)
            warnings = []
            match = narrative_number(text, proposal=kind == "proposals")
            if review_signals and match:
                end = match.end()
                if match.group().isdigit():
                    token = re.match(r"\d+(?:[.,]\d+)*(?:\s*%)?", text[match.start():])
                    end = match.start() + token.end()
                warnings.append({"code": "narrative_quantity_or_quantifier", "field": path + ".text",
                    "match_start": match.start(), "match_end": end, "trigger": text[match.start():end],
                    "review_focus": "Check the value, direction, unit, denominator, period and population against cited evidence; distinguish a proposal from an observation."})
            if kind == "interpretations":
                if legacy and len(refs) != 1:
                    fail("interpretation_scope", path + ".citation_ids", "Use one source excerpt per individual interpretation; do not infer a population theme.", item_index=index)
                if match and not review_signals:
                    fail("numeric_interpretation", path + ".text", "A digit or quantifier keyword triggered the interpretation rule; this alone does not prove a false claim. Select numerical comparisons as catalog facts.",
                         item_index=index, local_details=numeric_fragment(text, match))
                texts = [catalog.sources[k].get("text", "") for k in refs]
                if not review_signals and (not any(texts) or (not legacy and not all(isinstance(t, str) and t.strip() for t in texts))):
                    fail("interpretation_source_not_text", path + ".citation_ids", "The selected source has no text for a qualitative interpretation.", item_index=index)
                if review_signals and any(not isinstance(catalog.sources[k].get("text"), str)
                        and not isinstance(catalog.sources[k].get("rows"), list) for k in refs):
                    fail("interpretation_source_no_content", path + ".citation_ids", "Select sources containing text or source rows for interpretation.", item_index=index)
                synthesis = not legacy and len(set(refs)) > 1
                if quote is None and (synthesis or review_signals):
                    excerpt = ""
                elif not isinstance(quote, str):
                    fail("interpretation_quote_type", path + ".quote", "The source excerpt must be a string.",
                         item_index=index, local_details=minimal_value(quote))
                elif not 1 <= len(quote) <= 400:
                    fail("interpretation_quote_length", path + ".quote", "The source excerpt must contain 1-400 characters.",
                         item_index=index, max_characters=400, actual_characters=len(quote))
                elif not any(quote in source for source in texts):
                    fail("interpretation_quote_not_literal", path + ".quote", "The proposed excerpt does not occur literally in the selected source text.",
                         item_index=index, local_details=minimal_value(quote))
                else:
                    excerpt = (' Source excerpt: "' if legacy else ' Excerpt: "') + cell(quote) + '".'
                prefix = "Provisional interpretation for manager review: " if legacy else \
                    ("Provisional interpretation:\n\n" if not any(c["kind"] == "interpretation" for c in claims) else "")
            else:
                if quote is not None:
                    fail("proposal_quote", path + ".quote", "Proposals use quote=null and are not observed outcomes.", item_index=index)
                if match and not review_signals:
                    fail("numeric_proposal", path + ".text", "A digit or percentage keyword triggered the proposal rule; this alone does not establish an invented target. Select numeric facts separately.",
                         item_index=index, local_details=numeric_fragment(text, match))
                prefix = "Proposed action for manager review (not an observed outcome): " if legacy else \
                    ("Proposed actions / questions (for manager review, not observed outcomes):\n\n"
                     if not any(c["kind"] == "proposal" for c in claims) else "")
                excerpt = ""
            # Split model prose into individual review units, retaining its source anchor.
            units = [text.strip()] if review_signals else re.split(r"(?<=[.!?])\s+(?=[A-Z])", text.strip())
            for unit in units:
                prose = unit.replace("[", "&#91;").replace("]", "&#93;") if review_signals else unit
                selected_excerpt = excerpt
                if version == "source-facts-v5" and quote and any(mark + cell(quote) + mark in prose for mark in ('"', "'")):
                    selected_excerpt = ""
                if version in {'source-facts-v6', 'source-facts-v7'} and quote:
                    spans = re.findall(r'"([^"\n]+)"|\x27([^\x27\n]+)\x27|“([^”\n]+)”', prose)
                    if any(cell(quote) in span for parts in spans for span in parts if span):
                        selected_excerpt = ''
                rendered = prefix + prose + selected_excerpt + " " + citations(refs)
                claims.append({"kind": "interpretation" if kind == "interpretations" else "proposal",
                    "text": rendered, "citation_ids": sorted(set(refs)), "scope": catalog.scope,
                    "quote": quote, "validation": "provisional_semantics"})
                if warnings:
                    claims[-1]["review_warnings"] = warnings
                if not legacy:
                    prefix = ""
    if not claims:
        if catalog.facts:
            fail("answer_omitted_facts", "fact_ids", "Source facts are available; select the relevant facts instead of claiming missing evidence.")
        refs = sorted(catalog.sources)
        text = "No source-grounded claims were selected for release; this does not establish that relevant data is absent."
        if refs:
            text += " " + citations(refs)
        claims.append({"kind": "limitation", "text": text, "citation_ids": refs, "scope": catalog.scope,
                       "validation": "application_boundary"})
    elif any(c["kind"] in {"table", "observed", "calculated"} for c in claims):
        refs = sorted({k for c in claims for k in c["citation_ids"]})
        text = ("Results describe the supplied records within the authorized scope."
                if version in {"source-facts-v4", "source-facts-v5", "source-facts-v6", "source-facts-v7"} else
                "These are scoped synthetic records, not causal effects or independently validated employee sentiment.")
        if any(s.get("metric_id") == "survey_trend" for s in catalog.sources.values()):
            text += " Favorable survey ratings are 4 or 5 on the 1-5 scale; percentages use each row's response denominator."
        if any(s.get("kind") == "survey_sentiment" for s in catalog.sources.values()):
            text += " Sentiment labels are provisional and human validation is pending; counts describe comments, not employees."
        if any(s.get("metric_id") == "cross_team_contributions" for s in catalog.sources.values()):
            text += " Missing recognition records do not establish that recognition never occurred."
        if any("sql" in s and not s.get("metric_id") for s in catalog.sources.values()):
            text += " Exploratory query outputs still require review of metric meaning, grain and denominator."
        claims.append({"kind": "limitation", "text": text + " " + citations(refs),
                       "citation_ids": refs, "scope": catalog.scope, "validation": "application_boundary"})
    if len(claims) > 32:
        fail("claim_count", "answer", "Select at most 32 individual claims, including limitations.")
    for index, claim in enumerate(claims, 1):
        claim["finding_id"] = "F" + str(index)
    return "\n\n".join(c["text"] for c in claims), claims


def audit_claims(claims, answer, catalog, grounding=None):
    issues = []
    if not isinstance(claims, list) or not claims or len(claims) > 32 or any(not isinstance(c, dict) for c in claims):
        return ["Grounded answer requires a bounded list of individual claims."]
    if "\n\n".join(c.get("text", "") for c in claims) != answer:
        issues.append("Answer text differs from its source-bound claims.")
    try:
        if not grounding or grounding.get("version") not in GROUNDING_VERSIONS or grounding.get("role") not in {"Orchestrator", "DataBuilder", "TextBuilder"}:
            raise ValueError("Missing grounded answer contract.")
        expected_text, expected_claims = render_answer(grounding["payload"], catalog, grounding["role"], grounding["version"])
        if grounding['version'] == 'source-facts-v7' and grounding['role'] == 'Orchestrator' and not set(catalog.classification_fact_ids).issubset(grounding['payload']['fact_ids']):
            issues.append('Canonical per-comment classification display is missing.')
        if answer != expected_text or claims != expected_claims:
            issues.append("Answer/claims differ from the controlled renderer output.")
    except (ValueError, KeyError, TypeError):
        issues.append("Grounded answer selection cannot be reproduced.")
    for index, claim in enumerate(claims, 1):
        if claim.get("finding_id") != "F" + str(index) or claim.get("scope") != catalog.scope:
            issues.append("Claim identity or scope is invalid.")
        kind = claim.get("kind")
        if not isinstance(kind, str):
            issues.append("Unknown claim type.")
            continue
        if kind in {"table", "observed", "calculated"}:
            key = claim.get("fact_id")
            fact = catalog.facts.get(key) if isinstance(key, str) else None
            if fact is None or any(claim.get(k) != v for k, v in fact.items()):
                issues.append("Numeric claim differs from recomputed source facts.")
        elif kind not in {"interpretation", "proposal", "limitation"}:
            issues.append("Unknown claim type.")
    return list(dict.fromkeys(issues))

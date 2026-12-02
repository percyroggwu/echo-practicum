"""Draw approved SQL rows as local SVG files; no model-generated code or website."""

import csv
from datetime import date
from html import escape
import json
import math
from pathlib import Path
import re
import textwrap

# Whole words only: "pieces", "charter" and "scattered" are not chart requests.
CHART_REQUEST = re.compile(r"\b(chart(?:s|ed|ing)?|graph(?:s|ed|ing)?|plot(?:s|ted|ting)?|visuali[sz]\w*|histograms?|scatter(?:plot)?s?|bubbles?|pies?|heat ?maps?)\b", re.I)
KINDS = {"bar": 18, "line": 24, "histogram": 24, "stacked_bar": 18, "scatter": 48, "bubble": 48, "pie": 8, "heatmap": 36}
HEATMAP_SERIES = 12
HEATMAP_ROWS = 100  # one row per cell; SQLReader returns at most 100 rows
LINE_X = r"\d{4}-\d{2}-\d{2}|\d{4}-\d{2}|\d{4}-Q[1-4]"
MAX_ROWS = 48
MAX_SERIES = 6
COLORS = ("#0072B2", "#D55E00", "#009E73", "#CC79A7", "#A6761D", "#555555", "#E69F00", "#56B4E9")


class ChartError(ValueError):
    def __init__(self, message, owner):
        super().__init__(message)
        self.owner = owner


MAX_PREP = 4
PREP_KEYS = {"where": {"column", "in", "not_in"}, "pivot": {"label", "value", "keep"}, "unpivot": {"columns", "label", "value"},
             "select": {"columns"}, "sort": {"column", "desc", "limit"}}


def source_rows(source):
    """The rows a chart is drawn from: Data Builder's full chart_rows when present, else the shown rows."""
    return source["chart_rows"] if "chart_rows" in source else source.get("rows")


def drawn_rows(chart, evidence):
    """The rows a chart is drawn from after Visualizer's prep, or None when its source is absent or the prep fails."""
    source = next((e for e in evidence or [] if isinstance(e, dict) and e.get("citation_id") == chart.get("source_id")), None)
    if source is None or not isinstance(source_rows(source), list):
        return None
    try:
        return apply_prep(source_rows(source), chart.get("prep"))
    except ChartError:
        return None


def drawn_facts(chart, evidence):
    """One factual line on what the chart draws, computed from its drawn rows (roles, counts, sum); None when unknown."""
    rows = drawn_rows(chart, evidence)
    if rows is None:
        return None
    x, y, series, size = chart.get("x"), chart.get("y"), chart.get("series"), chart.get("size")
    numbers = [float(r[y]) for r in rows if isinstance(r.get(y), (int, float)) and not isinstance(r.get(y), bool)]
    total = f", sum {round(sum(numbers), 2):g}" if numbers else ""
    distinct = lambda column: len({str(r.get(column)) for r in rows})
    if chart.get("kind") == "heatmap":
        rows_role = f"'{series}' ({distinct(series)})" if series else "one row"
        return (f"heatmap: columns = '{x}' ({distinct(x)}), rows = {rows_role}, cell color value = '{y}' "
                f"(labelled '{chart.get('y_label')}'), {len(rows)} cells{total}")
    if chart.get("kind") in ("scatter", "bubble"):
        sized = f", size = '{size}'" if size else ""
        return f"{chart.get('kind')}: {len(rows)} points, x = '{x}', y = '{y}'{sized}"
    groups = f", {distinct(series)} series from '{series}'" if series else ""
    return f"{chart.get('kind')}: {distinct(x)} x values from '{x}'{groups}, plotted value = '{y}', {len(rows)} rows{total}"


def _facts(rows):
    columns = list(dict.fromkeys(key for row in rows for key in row))
    shown = []
    for name in columns:
        values = list(dict.fromkeys(str(row[name]) for row in rows if row.get(name) is not None))
        if values and any(isinstance(row.get(name), str) for row in rows):
            shown.append(f"{name}: {values[:10]}{' +%d more' % (len(values) - 10) if len(values) > 10 else ''}")
    return f"{len(rows)} rows; columns {columns}; text values {{{'; '.join(shown)}}}"


def apply_prep(rows, prep):
    state = {"facts": _facts(rows) if rows else "no rows"}
    try:
        return _apply_prep(rows, prep, state)
    except ChartError as error:  # every failure carries the facts of the last good step so the model can correct the op
        raise ChartError(f"{error} Rows at the last good step: {state['facts']}.", error.owner) from None


def _apply_prep(rows, prep, state):
    """Run the declared prep ops in order on copies of the rows (closed list, no expressions); the result is what gets validated and drawn."""
    if prep is None:
        return rows
    if not rows or not isinstance(prep, list) or len(prep) > MAX_PREP:
        raise ChartError(f"prep must be a list of at most {MAX_PREP} operations or null.", "Visualizer")
    rows = [dict(row) for row in rows]
    for number, op in enumerate(prep):
        if not isinstance(op, dict) or op.get("op") not in PREP_KEYS:
            raise ChartError(f"prep[{number}].op must be one of {', '.join(PREP_KEYS)}.", "Visualizer")
        name = op["op"]
        op = {key: value for key, value in op.items() if value is not None}  # strict schemas send unused keys as null
        extra = set(op) - PREP_KEYS[name] - {"op"}
        if extra:
            raise ChartError(f"prep[{number}] {name} does not take {sorted(extra)}.", "Visualizer")
        have = list(dict.fromkeys(key for row in rows for key in row))
        def need(*keys, listed=()):
            for key in keys:
                values = op.get(key)
                values = values if key in listed else [values]
                if (key in listed and not isinstance(op.get(key), list)) or any(v not in have for v in values):
                    raise ChartError(f"prep[{number}] {name}.{key}={op.get(key)!r} is not a column{'s' if key in listed else ''} of the rows. Available columns: {have}.", "Visualizer")
        if name == "where":
            need("column")
            if ("in" in op) == ("not_in" in op) or not isinstance(op.get("in", op.get("not_in")), list):
                raise ChartError(f"prep[{number}] where needs exactly one list: in or not_in.", "Visualizer")
            listed = {None if v is None else str(v) for v in op.get("in", op.get("not_in"))}
            keep = "in" in op
            rows = [row for row in rows if ((None if row.get(op["column"]) is None else str(row[op["column"]])) in listed) == keep]
        elif name == "pivot":
            need("label", "value")
            keep = op.get("keep", [c for c in have if c not in (op["label"], op["value"])])
            need("keep", listed=("keep",)) if "keep" in op else None
            if op["label"] == op["value"] or {op["label"], op["value"]} & set(keep):
                raise ChartError(f"prep[{number}] pivot label, value and keep must be different columns.", "Visualizer")
            wide, labels = {}, []
            for row in rows:
                label = row.get(op["label"])
                if label is None or not isinstance(label, (str, int, float)):
                    raise ChartError(f"prep[{number}] pivot label column {op['label']!r} has a null or non-scalar value; filter those rows with where first.", "Visualizer")
                label = str(label)
                if label in keep:
                    raise ChartError(f"prep[{number}] pivot label value {label!r} equals a kept column name.", "Visualizer")
                labels.append(label)
                cell = wide.setdefault(tuple(str(row.get(k)) for k in keep), {**{k: row.get(k) for k in keep}})
                if label in cell:
                    raise ChartError(f"prep[{number}] pivot has duplicate rows for key {[row.get(k) for k in keep]} and {op['label']}={label!r}; "
                                     f"keep more columns, or filter with where first.", "Visualizer")
                cell[label] = row.get(op["value"])
            labels = list(dict.fromkeys(labels))
            rows = [{**{k: cell[k] for k in keep}, **{label: cell.get(label) for label in labels}} for cell in wide.values()]
        elif name == "unpivot":
            need("columns", listed=("columns",))
            if not op["columns"] or {op["label"], op["value"]} & (set(have) - set(op["columns"])) or op["label"] == op.get("value"):
                raise ChartError(f"prep[{number}] unpivot needs columns and distinct new label/value names that are not other existing columns.", "Visualizer")
            rest = [c for c in have if c not in op["columns"]]
            rows = [{**{k: row.get(k) for k in rest}, op["label"]: c, op["value"]: row.get(c)} for row in rows for c in op["columns"]]
        elif name == "select":
            need("columns", listed=("columns",))
            rows = [{c: row.get(c) for c in op["columns"]} for row in rows]
        else:
            need("column")
            limit = op.get("limit")
            if limit is not None and (type(limit) is not int or limit < 1):
                raise ChartError(f"prep[{number}] sort.limit must be an integer >= 1.", "Visualizer")
            present = [row for row in rows if row.get(op["column"]) is not None]
            numeric = all(type(row[op["column"]]) in (int, float) for row in present)
            present.sort(key=lambda row: row[op["column"]] if numeric else str(row[op["column"]]), reverse=bool(op.get("desc")))
            rows = (present + [row for row in rows if row.get(op["column"]) is None])[:limit]
        if not rows:
            raise ChartError(f"After prep[{number}] {name} no rows remain; the filter matched nothing.", "Visualizer")
        state["facts"] = _facts(rows)
    return rows


def time_key(value):
    text = str(value)
    try:
        if re.fullmatch(r"\d{4}-Q[1-4]", text):
            return date(int(text[:4]), (int(text[-1]) - 1) * 3 + 1, 1)
        if re.fullmatch(r"\d{4}-\d{2}", text):
            return date(int(text[:4]), int(text[5:]), 1)
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
            return date.fromisoformat(text)
    except ValueError:
        raise ValueError("Invalid calendar date in a line x value; accepted formats YYYY-MM-DD, YYYY-MM, YYYY-Qn.") from None
    raise ValueError("Line x values must be YYYY-MM-DD, YYYY-MM or YYYY-Qn.")


def scale(low, high):
    """Round a value range out to about five tidy ticks; returns (low, high, step)."""
    if low == high:
        high = low + 1
    span = high - low
    high += span * .12
    if low < 0:
        low -= span * .06
    raw_step = (high - low) / 5
    magnitude = 10 ** math.floor(math.log10(raw_step))
    step = next(number * magnitude for number in (1, 2, 5, 10) if number * magnitude >= raw_step)
    return math.floor(low / step) * step, math.ceil(high / step) * step, step


def ramp(t):
    return "#%02x%02x%02x" % tuple(round(a + (b - a) * t) for a, b in zip((247, 251, 255), (8, 81, 156)))


def label_column(chart, rows):
    """The text column naming each scatter/bubble point (prefer Label), or None; the chart spec has no label field."""
    if chart["kind"] not in ("scatter", "bubble"):
        return None
    used = {chart.get(key) for key in ("x", "y", "series", "size", "denominator")}
    free = [key for key in (rows[0] if rows else {}) if key not in used and all(isinstance(r.get(key), str) for r in rows)]
    return next((key for key in free if key.lower() == "label"), free[0] if free else None)


def axis_caption(chart):
    """Y label with its unit, unless the label already says the unit (avoids "Hours · Hours")."""
    unit = chart["unit"]
    return chart["y_label"] if not unit or unit.lower() in chart["y_label"].lower() else f'{chart["y_label"]} · {unit}'


def svg_chart(chart, rows, scope):
    kind, size_col, series = chart["kind"], chart.get("size"), chart["series"]
    if kind not in KINDS:
        raise ValueError(f"Unsupported chart kind {kind!r}; supported: {', '.join(KINDS)}")
    width, height, left, right, top, bottom = 1120, 720, 110, 40, 90, 210
    plot_w, plot_h = width - left - right, height - top - bottom
    x_col, y_col, source = chart["x"], chart["y"], chart["source_id"]
    group_of = lambda row: str(row[series]) if series else "All"
    groups = list(dict.fromkeys(group_of(row) for row in rows))
    fmt = lambda value: f"{value:.2f}".rstrip("0").rstrip(".")
    elements = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" role="img">',
        f'<title>{escape(chart["title"])}</title>',
        f'<desc>{escape(kind)} chart of {escape(y_col)} by {escape(x_col)}. '
        f'Source {escape(source)}; missing values are not zero.</desc>',
        '<rect width="100%" height="100%" fill="#ffffff"/>',
        '<g font-family="Arial, sans-serif" fill="#222222">']
    def text(x, y, value, size=15, anchor="start", extra=""):
        elements.append(f'<text x="{x:.2f}" y="{y:.2f}" font-size="{size}" text-anchor="{anchor}" {extra}>{escape(str(value))}</text>')
    def x_labels(names, band):
        for index, name in enumerate(names):
            for offset, label in enumerate(textwrap.wrap(name, width=max(8, min(24, int(band / 8))))[:4]):
                text(left + band * (index + .5), top + plot_h + 24 + offset * 17, label, 13, "middle")
    text(left, 34, chart["title"], 22)
    text(left, 61, axis_caption(chart), 16)
    if kind == "pie":
        slices = [(str(row[x_col]), row[y_col]) for row in rows]
        total = sum(value for _, value in slices if value is not None)
        cx, cy, radius, angle = left + 220, top + plot_h / 2, 190, -math.pi / 2
        for index, (label, value) in enumerate(slices):
            color, share = COLORS[index], (value / total if value is not None else None)
            if value:
                end = angle + 2 * math.pi * share
                tooltip = "<title>" + escape(f"{label}; {y_col}={value}; {share:.1%}; [{source}]") + "</title>"
                if share > .9999:
                    elements.append(f'<circle cx="{cx}" cy="{cy}" r="{radius}" fill="{color}">{tooltip}</circle>')
                else:
                    x1, y1, x2, y2 = cx + radius * math.cos(angle), cy + radius * math.sin(angle), cx + radius * math.cos(end), cy + radius * math.sin(end)
                    elements.append(f'<path d="M{cx} {cy} L{x1:.2f} {y1:.2f} A{radius} {radius} 0 {int(share > .5)} 1 {x2:.2f} {y2:.2f} Z" fill="{color}" stroke="#ffffff">{tooltip}</path>')
                if share >= .05:
                    mid = (angle + end) / 2
                    text(cx + .65 * radius * math.cos(mid), cy + .65 * radius * math.sin(mid) + 5, f"{share:.1%}", 14, "middle", 'stroke="#ffffff" stroke-width="3" paint-order="stroke"')
                angle = end
            ly = top + 24 + index * 30
            elements.append(f'<rect x="{cx + radius + 50}" y="{ly-13}" width="14" height="14" fill="{color}"/>')
            text(cx + radius + 72, ly, f"{label[:38]} · " + ("N/A" if value is None else f"{value:g} ({share:.1%})"), 14)
    elif kind == "heatmap":
        names = list(dict.fromkeys(str(row[x_col]) for row in rows))
        cells = {(str(row[x_col]), group_of(row)): row[y_col] for row in rows}
        known = [value for value in cells.values() if value is not None]
        low, high = min(known), max(known)
        cw, ch = plot_w / len(names), plot_h / len(groups)
        for yi, group in enumerate(groups):
            text(left - 10, top + ch * (yi + .5) + 5, group[:16], 13, "end")
            for xi, name in enumerate(names):
                value, cx, cy = cells.get((name, group)), left + cw * xi, top + ch * yi
                if value is None:
                    elements.append(f'<rect x="{cx:.2f}" y="{cy:.2f}" width="{cw:.2f}" height="{ch:.2f}" fill="#ffffff" stroke="#cccccc"/>')
                    text(cx + cw / 2, cy + ch / 2 + 4, "N/A", 12, "middle", 'fill="#777777"')
                    continue
                t = (value - low) / (high - low) if high > low else .5
                tooltip = escape(f'{name}; {group}; {y_col}={value}; [{source}]')
                elements.append(f'<rect x="{cx:.2f}" y="{cy:.2f}" width="{cw:.2f}" height="{ch:.2f}" fill="{ramp(t)}" stroke="#ffffff"><title>{tooltip}</title></rect>')
                text(cx + cw / 2, cy + ch / 2 + 4, f"{value:g}", 12, "middle", 'fill="#ffffff"' if t > .55 else 'fill="#111111"')
        x_labels(names, cw)
        elements.append(f'<defs><linearGradient id="ramp"><stop offset="0" stop-color="{ramp(0)}"/><stop offset="1" stop-color="{ramp(1)}"/></linearGradient></defs>'
                        f'<rect x="{left}" y="{height-114}" width="200" height="12" fill="url(#ramp)" stroke="#cccccc"/>')
        text(left + 212, height - 103, f"{low:g} to {high:g}", 13)
        text(left + plot_w / 2, height - 132, chart["x_label"], 16, "middle")
    else:
        xy = kind in ("scatter", "bubble")
        if xy:
            name_col = label_column(chart, rows)
            points = [(row[x_col], row[y_col], row[size_col] if size_col else None, group_of(row), row[name_col] if name_col else None) for row in rows
                      if row[x_col] is not None and row[y_col] is not None and (not size_col or row[size_col] is not None)]
            xlow, xhigh, xstep = scale(min(p[0] for p in points), max(p[0] for p in points))
            low, high, step = scale(min(p[1] for p in points), max(p[1] for p in points))
            categories = []
        else:
            categories = sorted({str(row[x_col]) for row in rows}, key=time_key) if kind == "line" else list(dict.fromkeys(str(row[x_col]) for row in rows))
            values = [row[y_col] for row in rows if row[y_col] is not None]
            if kind == "stacked_bar":
                totals = dict.fromkeys(categories, 0)
                for row in rows:
                    totals[str(row[x_col])] += row[y_col] or 0
                values = list(totals.values())
            low, high, step = scale(min(0, min(values)), max(0, max(values)))
        y_pos = lambda value: top + plot_h * (high - value) / (high - low)
        band = plot_w / max(1, len(categories))
        x_pos = lambda index: left + band * (index + .5)
        if kind == "line":
            times = [time_key(value).toordinal() for value in categories]
            interval = times[-1] - times[0]
            x_pos = lambda index: left + band/2 + ((times[index] - times[0]) / interval * (plot_w - band) if interval else 0)
        for tick in range(round((high - low) / step) + 1):
            value = low + step * tick
            py = y_pos(value)
            elements.append(f'<line x1="{left}" x2="{width-right}" y1="{py:.2f}" y2="{py:.2f}" stroke="#dddddd"/>')
            text(left - 12, py + 5, fmt(value), anchor="end")
        baseline = y_pos(min(max(0, low), high))
        elements.append(f'<line x1="{left}" x2="{width-right}" y1="{baseline:.2f}" y2="{baseline:.2f}" stroke="#555555"/>')
        if xy:
            xs_pos = lambda value: left + plot_w * (value - xlow) / (xhigh - xlow)
            for tick in range(round((xhigh - xlow) / xstep) + 1):
                value = xlow + xstep * tick
                elements.append(f'<line x1="{xs_pos(value):.2f}" x2="{xs_pos(value):.2f}" y1="{top}" y2="{top+plot_h}" stroke="#eeeeee"/>')
                text(xs_pos(value), top + plot_h + 24, fmt(value), 13, "middle")
            biggest = max((p[2] for p in points if size_col), default=0)
            for value_x, value_y, size, group, name in points:
                color = COLORS[groups.index(group)]
                extra = f"; {size_col}={size}" if size_col else ""
                tooltip = escape(f'{name + "; " if name else ""}{group}; {x_col}={value_x}; {y_col}={value_y}{extra}; [{source}]')
                if kind == "bubble":
                    elements.append(f'<circle cx="{xs_pos(value_x):.2f}" cy="{y_pos(value_y):.2f}" r="{34 * math.sqrt(size / biggest) if biggest else 0:.2f}" fill="{color}" fill-opacity=".6" stroke="{color}"><title>{tooltip}</title></circle>')
                else:
                    elements.append(f'<circle cx="{xs_pos(value_x):.2f}" cy="{y_pos(value_y):.2f}" r="5" fill="{color}"><title>{tooltip}</title></circle>')
        else:
            if kind == "line":
                for index, category in enumerate(categories):
                    px = x_pos(index)
                    text(px, top + plot_h + 25, category, 13, "end", f'transform="rotate(-35 {px:.2f} {top+plot_h+25})"')
            else:
                x_labels(categories, band)
            lookup = {(str(row[x_col]), group_of(row)): row for row in rows}
            stacked = dict.fromkeys(categories, 0)
            for group_index, group in enumerate(groups):
                color, points = COLORS[group_index], []
                for category_index, category in enumerate(categories):
                    row = lookup.get((category, group))
                    value = row[y_col] if row else None
                    px = x_pos(category_index)
                    if value is None:
                        if points:
                            elements.append(f'<polyline points="{" ".join(points)}" fill="none" stroke="{color}" stroke-width="2"/>')
                            points = []
                        missing_x = px - band*.36 + (group_index+.5)*band*.72/len(groups) if kind == "bar" else px
                        text(missing_x, top + plot_h - 6 - (group_index * 13 if kind == "stacked_bar" else 0), "N/A", 12, "middle")
                        continue
                    py = y_pos(value)
                    denominator = f'; {chart["denominator"]}={row[chart["denominator"]]}' if chart["denominator"] else ""
                    tooltip = escape(f'{category}; {group}; {y_col}={value}{denominator}; [{source}]')
                    if kind == "bar":
                        bar_w = band * .72 / len(groups)
                        bx = px - band * .36 + group_index * bar_w
                        elements.append(f'<rect x="{bx:.2f}" y="{min(py,baseline):.2f}" width="{max(1,bar_w-2):.2f}" height="{abs(baseline-py):.2f}" fill="{color}"><title>{tooltip}</title></rect>')
                        text(bx + bar_w/2, py - 7 if value >= 0 else py + 17, f"{value:g}", 12, "middle")
                    elif kind == "histogram":
                        elements.append(f'<rect x="{px-band/2:.2f}" y="{min(py,baseline):.2f}" width="{band:.2f}" height="{abs(baseline-py):.2f}" fill="{color}" stroke="#ffffff" stroke-width="1"><title>{tooltip}</title></rect>')
                        text(px, py - 7 if value >= 0 else py + 17, f"{value:g}", 12, "middle")
                    elif kind == "stacked_bar":
                        top_y, bottom_y = y_pos(stacked[category] + value), y_pos(stacked[category])
                        stacked[category] += value
                        elements.append(f'<rect x="{px-band*.36:.2f}" y="{top_y:.2f}" width="{band*.72:.2f}" height="{bottom_y-top_y:.2f}" fill="{color}" stroke="#ffffff"><title>{tooltip}</title></rect>')
                        if bottom_y - top_y >= 14:
                            text(px, (top_y + bottom_y) / 2 + 4, f"{value:g}", 12, "middle", 'fill="#ffffff" stroke="#000000" stroke-width=".4"')
                    else:
                        points.append(f"{px:.2f},{py:.2f}")
                        elements.append(f'<circle cx="{px:.2f}" cy="{py:.2f}" r="4" fill="{color}"><title>{tooltip}</title></circle>')
                if kind == "line" and points:
                    elements.append(f'<polyline points="{" ".join(points)}" fill="none" stroke="{color}" stroke-width="2"/>')
        if series:
            for group_index, group in enumerate(groups):
                lx, ly = left + (group_index % 3) * 310, height - 102 + (group_index // 3) * 23
                elements.append(f'<rect x="{lx}" y="{ly-12}" width="12" height="12" fill="{COLORS[group_index]}"/>')
                text(lx + 21, ly, group[:38], 13)
        text(left + plot_w/2, height - 132, chart["x_label"], 16, "middle")
    text(left, height - 38, f'Synthetic data · Source [{source}] · Manager {scope.manager_id} · {scope.start_date} to {scope.end_date}', 13)
    text(left, height - 16, f'Denominator: {chart["denominator"] or "not a rate"} · Exact rows and missing values are preserved in the companion CSV.', 12)
    elements.append('</g></svg>')
    return "\n".join(elements)


def export_charts(charts, evidence, scope, output_dir):
    if not charts:
        return []
    output_dir = Path(output_dir).resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    sources = {item["citation_id"]: item for item in evidence}
    files = []
    for number, chart in enumerate(charts, 1):
        source = sources[chart["source_id"]]
        rows = apply_prep(source_rows(source), chart.get("prep"))
        stem = output_dir / f"chart_{number:02d}"
        svg_path, csv_path, meta_path = stem.with_suffix(".svg"), stem.with_suffix(".csv"), stem.with_suffix(".json")
        svg_path.write_text(svg_chart(chart, rows, scope), encoding="utf-8")
        columns = list(dict.fromkeys(chart[key] for key in ("x", "y", "series", "denominator", "size") if chart.get(key) is not None))
        columns += [name for name in [label_column(chart, rows)] if name and name not in columns]  # point names stay in the data export
        with csv_path.open("w", encoding="utf-8-sig", newline="") as handle:
            writer = csv.DictWriter(handle, columns)
            writer.writeheader()
            writer.writerows({key: row[key] for key in columns} for row in rows)
        meta_path.write_text(json.dumps({"chart": chart, "scope": scope.__dict__,
            "source_agent": source["producer"], "source_sql": source["sql"], "row_count": len(rows), "truncated": False}, indent=2), encoding="utf-8")
        files.append({"source_id": chart["source_id"], "svg": str(svg_path), "csv": str(csv_path), "metadata": str(meta_path)})
    return files

import clsx from "clsx";
import { ArrowLeft, ArrowRight, ExternalLink, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Venue } from "./actionTypes";
import { OFFICE } from "./venues";
import { createVenueMap, createVenuePeek, type VenueMapEngine, type VenuePeek } from "./venueScene3d";
import { KIND_LOOK, iconFor, kindFor } from "./venueToys";

/**
 * Choose a venue on a tilted 3D map of the streets around the office. Every checked restaurant is a toy shop at its
 * real address; hover (or focus) one to peek inside at a table set for the team, click to choose it. The same places
 * are listed neatly on the side, sorted by walk, and the list and map highlight each other. Without WebGL, `fallback`
 * (the flat OpenStreetMap view) is shown instead.
 */
export default function VenueMap3D({
  all,
  venues,
  selectedId,
  onSelect,
  seats,
  meal,
  budget,
  onContinue,
  fallback,
}: {
  /** Every checked venue: the map is built once from these. */
  all: Venue[];
  /** The venues that pass the filters: only these show. */
  venues: Venue[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  seats: number;
  meal: string;
  budget: number;
  /** Goes on to the Review step. */
  onContinue: () => void;
  fallback: React.ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const peekCanvas = useRef<HTMLCanvasElement>(null);
  const peekBox = useRef<HTMLDivElement>(null);
  const pins = useRef<Record<string, HTMLButtonElement | null>>({});
  const marks = useRef<Record<string, HTMLDivElement | null>>({});
  const engine = useRef<VenueMapEngine | null>(null);
  const peek = useRef<VenuePeek | null>(null);
  const [failed, setFailed] = useState(false);
  const [flat, setFlat] = useState(false);
  const gesture = useRef({ pts: new Map<number, { x: number; y: number }>(), moved: 0, turn: false, pinch: 0 });
  const [hover, setHover] = useState<string | null>(null);
  const hoverRef = useRef<string | null>(null);
  const shownRef = useRef<string[]>([]);
  const reduced = typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const sorted = useMemo(() => [...venues].sort((a, b) => a.walk - b.walk || a.name.localeCompare(b.name)), [venues]);
  const shownIds = useMemo(() => venues.map((v) => v.id), [venues]);
  useEffect(() => {
    hoverRef.current = hover;
    shownRef.current = shownIds;
  });

  useEffect(() => {
    const c = canvas.current, w = wrap.current;
    if (!c || !w) return;
    let e: VenueMapEngine;
    try {
      e = createVenueMap(c, all, OFFICE, { reducedMotion: reduced });
    } catch {
      setFailed(true);
      return;
    }
    engine.current = e;
    e.setShown(shownRef.current);
    const size = () => {
      e.resize(w.clientWidth, w.clientHeight);
      e.setInset(window.matchMedia("(min-width: 1024px)").matches ? 412 : 0);
    };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(w);
    e.onFrame(() => {
      const ww = w.clientWidth, wh = w.clientHeight;
      for (const [id, el] of Object.entries(pins.current)) {
        if (!el) continue;
        const a = e.anchor(id);
        const inside = !!a && a.x > -40 && a.x < ww + 40 && a.y > 8 && a.y < wh + 40;
        el.style.visibility = inside ? "visible" : "hidden";
        if (a) el.style.transform = `translate(${a.x}px, ${a.y}px) translate(-50%, -100%)`;
      }
      for (const m of e.landmarks()) {
        const el = marks.current[m.key];
        if (!el) continue;
        el.style.visibility = m.behind || m.y < 8 || m.y > wh || m.x < 0 || m.x > ww ? "hidden" : "visible";
        el.style.transform = `translate(${m.x}px, ${m.y}px) translate(-50%, -100%)`;
      }
      const card = peekBox.current, hv = hoverRef.current;
      if (card && hv) {
        const a = e.anchor(hv);
        if (a) {
          const cw = card.offsetWidth, ch = card.offsetHeight, right = a.x < ww / 2;
          card.style.left = `${Math.min(ww - cw - 10, Math.max(10, right ? a.x + 70 : a.x - 70 - cw))}px`;
          card.style.top = `${Math.min(wh - ch - 10, Math.max(10, a.y - ch * 0.35))}px`;
          card.style.transformOrigin = right ? "0 40%" : "100% 40%";
        }
      }
    });
    try {
      if (peekCanvas.current) {
        peek.current = createVenuePeek(peekCanvas.current, { reducedMotion: reduced });
        peek.current.resize(peekCanvas.current.clientWidth || 300, peekCanvas.current.clientHeight || 180);
      }
    } catch {
      peek.current = null;
    }
    return () => {
      ro.disconnect();
      e.dispose();
      peek.current?.dispose();
      engine.current = null;
      peek.current = null;
    };
  }, [all, reduced]);

  useEffect(() => { engine.current?.setShown(shownIds); }, [shownIds]);
  useEffect(() => { engine.current?.setFlat(flat); }, [flat]);
  // scroll to zoom where the pointer is; the page does not scroll while the pointer is over the map
  useEffect(() => {
    const w = wrap.current;
    if (!w) return;
    const onWheel = (ev: WheelEvent) => {
      if (!engine.current || (ev.target as HTMLElement).closest(".vm-side")) return;
      ev.preventDefault();
      const r = w.getBoundingClientRect();
      const delta = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
      engine.current.zoomAt(Math.exp(Math.max(-60, Math.min(60, delta)) * 0.0022), ev.clientX - r.left, ev.clientY - r.top);
    };
    w.addEventListener("wheel", onWheel, { passive: false });
    return () => w.removeEventListener("wheel", onWheel);
  }, [failed]);
  const [routeText, setRouteText] = useState("");
  useEffect(() => {
    const id = selectedId && shownIds.includes(selectedId) ? selectedId : null;
    engine.current?.setSelected(id);
    engine.current?.focus(id);
    setRouteText(id ? (engine.current?.routeText(id) ?? "") : "");
  }, [selectedId, shownIds]);
  useEffect(() => {
    engine.current?.setHover(hover);
    const v = all.find((x) => x.id === hover);
    peek.current?.show(v ? kindFor(v.cuisine) : null, seats);
  }, [hover, all, seats]);

  if (failed) return <>{fallback}</>;

  const hv = venues.find((v) => v.id === hover) ?? null;
  const chosen = venues.find((v) => v.id === selectedId) ?? null;
  const spread = (pts: Map<number, { x: number; y: number }>) => {
    const [a, b] = [...pts.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const pickAt = (ev: React.PointerEvent | React.MouseEvent) => {
    const r = wrap.current!.getBoundingClientRect();
    return engine.current?.pick(ev.clientX - r.left, ev.clientY - r.top) ?? null;
  };
  const listHover = (id: string | null) => {
    setHover(id);
    if (!selectedId) engine.current?.focus(id);
  };
  return (
    <div className="vm-wrap">
      <div
        ref={wrap}
        className="vm-stage"
        onPointerDown={(ev) => {
          if ((ev.target as HTMLElement).closest(".vm-pin, .vm-ctl")) return;
          const g = gesture.current;
          g.pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
          if (g.pts.size === 1) { g.moved = 0; g.turn = ev.button === 2 || ev.shiftKey; }
          if (g.pts.size === 2) g.pinch = spread(g.pts);
          wrap.current!.setPointerCapture(ev.pointerId);
        }}
        onPointerMove={(ev) => {
          const g = gesture.current;
          const prev = g.pts.get(ev.pointerId);
          if (prev && engine.current) {
            const dx = ev.clientX - prev.x, dy = ev.clientY - prev.y;
            g.pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
            g.moved += Math.abs(dx) + Math.abs(dy);
            if (g.pts.size >= 2) {
              const d = spread(g.pts);
              if (g.pinch > 0 && d > 0) engine.current.zoomBy(g.pinch / d);
              g.pinch = d;
              engine.current.panBy(dx / 2, dy / 2);
            } else if (g.moved > 4) {
              if (g.turn) engine.current.rotateBy(-dx * 0.006);
              else engine.current.panBy(dx, dy);
              if (hover) setHover(null);
              wrap.current!.style.cursor = "grabbing";
            }
            return;
          }
          if (ev.pointerType !== "mouse" || (ev.target as HTMLElement).closest(".vm-pin, .vm-peek, .vm-ctl")) return;
          const id = pickAt(ev);
          if (id !== hover) setHover(id);
          wrap.current!.style.cursor = id ? "pointer" : "grab";
        }}
        onPointerUp={(ev) => {
          const g = gesture.current;
          g.pts.delete(ev.pointerId);
          if (g.pts.size < 2) g.pinch = 0;
          wrap.current!.style.cursor = "grab";
        }}
        onPointerCancel={(ev) => { gesture.current.pts.delete(ev.pointerId); gesture.current.pinch = 0; }}
        onPointerLeave={() => { if (!gesture.current.pts.size) setHover(null); }}
        onContextMenu={(ev) => ev.preventDefault()}
        onClick={(ev) => {
          if (gesture.current.moved > 4 || (ev.target as HTMLElement).closest(".vm-pin, .vm-ctl")) return;
          const id = pickAt(ev);
          if (id) onSelect(id);
        }}
      >
        <canvas ref={canvas} className="vm-canvas" aria-hidden="true" />
        {(["office", "metro", "circle"] as const).map((key) => (
          <div key={key} ref={(el) => { marks.current[key] = el; }} className={`vm-mark vm-mark-${key}`} aria-hidden="true">
            <span>
              {key === "office" ? "🏢 Your office" : key === "metro" ? <><b>M</b>Foggy Bottom–GWU</> : "Washington Circle"}
            </span>
          </div>
        ))}
        {venues.map((v) => (
          <button
            key={v.id}
            type="button"
            ref={(el) => { pins.current[v.id] = el; }}
            className={clsx("vm-pin", v.id === selectedId && "vm-pin-on", v.id === hover && "vm-pin-hover", selectedId && v.id !== selectedId && v.id !== hover && "vm-pin-quiet")}
            aria-label={`${v.name}, ${v.cuisine}, ${v.walk} minute walk`}
            aria-pressed={v.id === selectedId}
            onPointerEnter={() => setHover(v.id)}
            onFocus={() => setHover(v.id)}
            onBlur={() => setHover(null)}
            onClick={() => onSelect(v.id)}
          >
            <span className="vm-pin-lab">
              <span className="vm-pin-ico">{iconFor(v.cuisine)}</span>
              <span className="vm-pin-name">{v.name} ·</span>
              <span className="vm-pin-min">{v.walk} min</span>
            </span>
            <span className="vm-pin-stem" />
          </button>
        ))}
        <div ref={peekBox} className={clsx("vm-peek", hv && "vm-peek-on")} role="tooltip" aria-hidden={!hv}>
          <div className="vm-peek-view">
            <canvas ref={peekCanvas} />
            <span className="vm-peek-badge">Inside · table for {seats}</span>
          </div>
          {hv && (
            <div className="vm-peek-body">
              <div className="rf-eyebrow">{hv.address}</div>
              <h4>{hv.name}</h4>
              <div className="rf-tags">
                <span>🚶 {hv.walk} min walk</span>
                <span>
                  {iconFor(hv.cuisine)} {hv.cuisine}
                </span>
                {hv.meals?.map((m) => <span key={m}>{m}</span>)}
              </div>
              <div className="rf-hint rf-hint-ok">{hv.note ?? `Table for ${seats} · check prices, hours and group size with the restaurant`}</div>
              <div className="rf-cta">{hv.id === selectedId ? "Chosen · see the card on the right" : "Click it to pick this place →"}</div>
            </div>
          )}
        </div>
        <div className="rf-legend" aria-hidden="true">
          <span>🏢 Your office</span>
          <span>Real streets around GW · Foggy Bottom</span>
          <span className="rf-legend-tip">Drag to move · scroll to zoom · right-drag to turn · click a place to pick it</span>
        </div>
        <div className="vm-ctl">
          <button type="button" aria-label="Zoom in" onClick={() => engine.current?.zoomBy(0.8)}>+</button>
          <button type="button" aria-label="Zoom out" onClick={() => engine.current?.zoomBy(1.25)}>−</button>
          <button type="button" aria-label="Reset the view, north up" title="Reset: north up" className="vm-ctl-n" onClick={() => { setFlat(false); engine.current?.resetView(); }}>N</button>
          <button type="button" aria-pressed={!flat} aria-label={flat ? "Show the map in 3D" : "Show the map flat"} className={clsx(!flat && "vm-ctl-on")} onClick={() => setFlat(!flat)}>3D</button>
        </div>
      </div>

      <div className="vm-side">
        {chosen ? (
          <div className="vm-pick">
            <button type="button" onClick={() => onSelect(null)} className="vm-back">
              <ArrowLeft className="size-4" /> All places
            </button>
            <div className="mt-2 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="rf-eyebrow">{chosen.address}</div>
                <h3 className="rf-book-title">{chosen.name}</h3>
              </div>
              <button type="button" aria-label="Clear the choice" onClick={() => onSelect(null)} className="mt-1 text-slate-400 hover:text-slate-600">
                <X className="size-5" />
              </button>
            </div>
            <div className="rf-tags mt-2">
              <span>🚶 {chosen.walk} min walk</span>
              <span>
                {iconFor(chosen.cuisine)} {chosen.cuisine}
              </span>
              {chosen.meals && <span>{chosen.meals.join(" · ")}</span>}
            </div>
            <div className="rf-fit mt-3">
              Walk: {routeText ? `${routeText[0].toLowerCase()}${routeText.slice(1)}` : "follow the dotted path"} · about {chosen.walk} min
            </div>
            <div className="vm-note mt-2">
              {meal} for {seats} · up to ${budget} each{chosen.note ? ` · ${chosen.note}` : " · check prices, hours and group size with the restaurant."}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-slate-500">
              <a href={chosen.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-[#4A6128] hover:underline">
                Menu and hours <ExternalLink className="size-3" />
              </a>
              <span>·</span>
              <span>
                Source:{" "}
                <a href={chosen.source.url} target="_blank" rel="noreferrer" className="hover:underline">
                  {chosen.source.label}
                </a>
              </span>
            </div>
            <button type="button" onClick={onContinue} className="rec-send mt-4 w-full justify-center" style={{ "--c": "#63703C" } as React.CSSProperties}>
              Continue to review <ArrowRight className="size-[18px]" />
            </button>
            <div className="mt-2 text-center text-xs text-slate-400">Nothing is booked until you confirm</div>
          </div>
        ) : null}
        <div className={clsx(chosen && "vm-side-dim")}>
          <div className="vm-side-head">
            <b>{venues.length} {venues.length === 1 ? "place" : "places"}</b> within the walk you picked
            <small>Sorted by walk · hover to find it on the map</small>
          </div>
          {sorted.length ? (
            <ul className="vm-rows">
              {sorted.map((v) => (
                <li key={v.id}>
                  <button
                    type="button"
                    className={clsx("vm-row", v.id === selectedId ? "vm-row-sel" : v.id === hover && "vm-row-on")}
                    onPointerEnter={() => listHover(v.id)}
                    onPointerLeave={() => listHover(null)}
                    onFocus={() => listHover(v.id)}
                    onBlur={() => listHover(null)}
                    onClick={() => onSelect(v.id)}
                  >
                    <span className="vm-row-ico" style={{ background: KIND_LOOK[kindFor(v.cuisine)].body }}>
                      {iconFor(v.cuisine)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <b>{v.name}</b>
                      <small>{v.cuisine}</small>
                    </span>
                    <span className="vm-row-walk">🚶 {v.walk} min</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="rounded-[22px] border border-dashed border-[#D5D9C8] p-8 text-center text-sm text-slate-500 dark:border-slate-700">
              No checked restaurants match. Allow a longer walk or another kind of food.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

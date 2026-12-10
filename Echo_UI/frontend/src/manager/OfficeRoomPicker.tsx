import { useEffect, useMemo, useRef, useState } from "react";
import type { MeetingRoom } from "./actionTypes";
import {
  createRoomOffice,
  createRoomPeek,
  toyFor,
  type RoomLook,
  type RoomOfficeEngine,
  type RoomPeek,
} from "./roomOffice3d";

export type RoomStatus = {
  look: RoomLook;
  /** Short word on the pin: Free, Booked, Too small, Selected … */
  word: string;
  /** One line for the hover card, e.g. "Free 2–3 pm · fits your 6 people". */
  hint: string;
};

const short = (room: MeetingRoom) => room.name.replace(/\s+Room\s+[A-Z]$/, "");
const letter = (room: MeetingRoom) =>
  room.name.match(/\b([A-Z])$/)?.[1] ?? room.name[0];
const DOT: Record<RoomLook, string> = {
  free: "#3F9A5A",
  busy: "#C8892B",
  off: "#9AA290",
  selected: "#B98A2E",
};

/**
 * The office in 3D: every room as a toy room on its floor. Hover (or focus) a room to peek inside; click it to choose it.
 * The pins are real buttons, so the finder works by keyboard and screen reader too. Without WebGL, `fallback` is shown.
 */
export default function OfficeRoomPicker({
  rooms,
  status,
  onSelect,
  fallback,
}: {
  rooms: MeetingRoom[];
  status: Record<string, RoomStatus>;
  onSelect: (id: string) => void;
  fallback: React.ReactNode;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const peekCanvas = useRef<HTMLCanvasElement>(null);
  const peekBox = useRef<HTMLDivElement>(null);
  const pins = useRef<Record<string, HTMLButtonElement | null>>({});
  const floorTags = useRef<Record<string, HTMLDivElement | null>>({});
  const engine = useRef<RoomOfficeEngine | null>(null);
  const peek = useRef<RoomPeek | null>(null);
  const [failed, setFailed] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const hoverRef = useRef<string | null>(null);
  const statusRef = useRef(status);
  useEffect(() => {
    hoverRef.current = hover;
    statusRef.current = status;
  });
  const reduced =
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const inputs = useMemo(
    () => rooms.map((r) => ({ id: r.id, floor: r.floor, toy: toyFor(r) })),
    [rooms],
  );
  const floors = useMemo(() => [...new Set(rooms.map((r) => r.floor))], [rooms]);

  useEffect(() => {
    const c = canvas.current,
      w = wrap.current;
    if (!c || !w) return;
    let e: RoomOfficeEngine;
    try {
      e = createRoomOffice(c, inputs, { reducedMotion: reduced });
    } catch {
      setFailed(true);
      return;
    }
    engine.current = e;
    e.setLooks(Object.fromEntries(Object.entries(statusRef.current).map(([k, v]) => [k, v.look])));
    const size = () => e.resize(w.clientWidth, w.clientHeight);
    size();
    const ro = new ResizeObserver(size);
    ro.observe(w);
    e.onFrame(() => {
      for (const [id, el] of Object.entries(pins.current)) {
        const a = el && e.anchor(id, "top");
        if (el && a) el.style.transform = `translate(${a.x}px, ${a.y}px) translate(-50%, -100%)`;
      }
      for (const f of e.floorAnchors()) {
        const el = floorTags.current[f.floor];
        if (el) el.style.transform = `translate(${f.x}px, ${f.y}px) translate(-50%, -50%)`;
      }
      const card = peekBox.current,
        hv = hoverRef.current;
      if (card && hv) {
        const a = e.anchor(hv, "mid");
        if (a) {
          const ww = w.clientWidth,
            wh = w.clientHeight,
            cw = card.offsetWidth,
            ch = card.offsetHeight;
          const right = a.x < ww / 2;
          const x = Math.min(ww - cw - 10, Math.max(10, right ? a.x + 110 : a.x - 110 - cw));
          const y = Math.min(wh - ch - 10, Math.max(10, a.y - ch * 0.55));
          card.style.left = `${x}px`;
          card.style.top = `${y}px`;
          card.style.transformOrigin = right ? "0 60%" : "100% 60%";
        }
      }
    });
    try {
      if (peekCanvas.current) {
        peek.current = createRoomPeek(peekCanvas.current, { reducedMotion: reduced });
        peek.current.resize(peekCanvas.current.clientWidth || 340, peekCanvas.current.clientHeight || 200);
      }
    } catch {
      peek.current = null; // the card still shows the words
    }
    return () => {
      ro.disconnect();
      e.dispose();
      peek.current?.dispose();
      engine.current = null;
      peek.current = null;
    };
  }, [inputs, reduced]);

  useEffect(() => {
    engine.current?.setLooks(Object.fromEntries(Object.entries(status).map(([k, v]) => [k, v.look])));
  }, [status]);

  useEffect(() => {
    engine.current?.setHover(hover);
    const room = rooms.find((r) => r.id === hover);
    peek.current?.show(room ? toyFor(room) : null);
  }, [hover, rooms]);

  if (failed) return <>{fallback}</>;

  const hv = rooms.find((r) => r.id === hover);
  const hs = hv ? status[hv.id] : null;
  const ok = hs && (hs.look === "free" || hs.look === "selected");
  return (
    <div
      ref={wrap}
      className="rf-stage"
      onPointerMove={(ev) => {
        if (ev.pointerType !== "mouse" || !engine.current) return;
        if ((ev.target as HTMLElement).closest(".rf-pin, .rf-peek")) return;
        const r = wrap.current!.getBoundingClientRect();
        const id = engine.current.pick(ev.clientX - r.left, ev.clientY - r.top);
        if (id !== hover) setHover(id);
        wrap.current!.style.cursor = id ? "pointer" : "";
      }}
      onPointerLeave={() => setHover(null)}
      onClick={(ev) => {
        if (!engine.current || (ev.target as HTMLElement).closest(".rf-pin")) return;
        const r = wrap.current!.getBoundingClientRect();
        const id = engine.current.pick(ev.clientX - r.left, ev.clientY - r.top);
        if (id) onSelect(id);
      }}
    >
      <canvas ref={canvas} className="rf-canvas" aria-hidden="true" />
      {floors.map((f) => (
        <div key={f} ref={(el) => { floorTags.current[f] = el; }} className="rf-floor">
          {f}
        </div>
      ))}
      {rooms.map((room) => {
        const s = status[room.id];
        const look = s?.look ?? "free";
        return (
          <button
            key={room.id}
            type="button"
            ref={(el) => { pins.current[room.id] = el; }}
            className={`rf-pin rf-pin-${look}${hover === room.id ? " rf-pin-hover" : ""}`}
            aria-label={`${room.name}, ${room.capacity} people, ${s?.word ?? ""}. ${s?.hint ?? ""}`}
            aria-pressed={look === "selected"}
            onPointerEnter={() => setHover(room.id)}
            onFocus={() => setHover(room.id)}
            onBlur={() => setHover(null)}
            onClick={() => onSelect(room.id)}
          >
            <span className="rf-pin-lab">
              <i>{letter(room)}</i>
              <span className="rf-pin-name">{short(room)}</span>
              <span className="rf-pin-st" style={{ color: look === "selected" ? undefined : DOT[look] }}>
                · {room.capacity} · {s?.word}
              </span>
            </span>
            <span className="rf-pin-stem" />
          </button>
        );
      })}
      <div
        ref={peekBox}
        className={`rf-peek${hv ? " rf-peek-on" : ""}`}
        aria-hidden={!hv}
        role="tooltip"
      >
        <div className="rf-peek-view">
          <canvas ref={peekCanvas} />
          {hs && (
            <span className="rf-peek-badge" style={{ background: ok ? "#3F9A5A" : hs.look === "busy" ? "#D19A3A" : "#8C9483" }}>
              {hs.word}
            </span>
          )}
        </div>
        {hv && hs && (
          <div className="rf-peek-body">
            <div className="rf-eyebrow">{hv.floor}</div>
            <h4>{hv.name}</h4>
            <div className="rf-tags">
              <span>👥 {hv.capacity} people</span>
              {hv.amenities.map((a) => (
                <span key={a}>{a}</span>
              ))}
            </div>
            <div className={`rf-hint ${ok ? "rf-hint-ok" : "rf-hint-no"}`}>
              {ok ? "✓ " : "⏳ "}
              {hs.hint}
            </div>
            <div className="rf-cta" style={{ color: ok ? undefined : "#9AA290" }}>
              {hs.look === "selected"
                ? "Chosen · see the card to book"
                : ok
                  ? "Click the room to choose it →"
                  : "Try another time or room"}
            </div>
          </div>
        )}
      </div>
      <div className="rf-legend" aria-hidden="true">
        <span><i style={{ background: DOT.free }} />Free</span>
        <span><i style={{ background: DOT.busy }} />Booked</span>
        <span><i style={{ background: "#2F3A1C" }} />Chosen</span>
        <span className="rf-legend-tip">Hover to peek · click to choose</span>
      </div>
    </div>
  );
}

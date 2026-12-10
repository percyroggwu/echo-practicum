import clsx from "clsx";
import { Check, Users } from "lucide-react";
import { useMemo, useState, type CSSProperties } from "react";
import { inputClass } from "../components/ui";
import { ROOMS } from "./mockActionData";
import OfficeFloorMap from "./OfficeFloorMap";
import OfficeRoomPicker, { type RoomStatus } from "./OfficeRoomPicker";
import {
  WORK_END,
  WORK_START,
  formatDate,
  formatTime,
  fromMinutes,
  isRoomFree,
  nextWorkday,
  toMinutes,
} from "./schedulingUtils";
import type { EchoAction, MeetingRoom, TimeSlot } from "./actionTypes";

const EQUIPMENT = ["Video", "Display", "Whiteboard", "Projector", "Accessible"];
const ICON: Record<string, string> = {
  Video: "🎥",
  Display: "🖥",
  Whiteboard: "✎",
  Projector: "📽",
  Accessible: "♿",
};

/**
 * Find and book a room: the office in 3D (hover a room to peek inside, click to choose it), a booking card for the
 * chosen room, and the same rooms as a plain list underneath for keyboards, screen readers and small screens.
 */
export default function OfficeSpaceFinder({
  actions,
  slot: suppliedSlot,
  participantCount: suppliedCount,
  selectedRoomId,
  onChoose,
  standalone = false,
  onSaveStandalone,
}: {
  actions: EchoAction[];
  slot?: TimeSlot | null;
  participantCount?: number;
  selectedRoomId?: string | null;
  onChoose?: (room: MeetingRoom) => void;
  standalone?: boolean;
  onSaveStandalone?: (
    room: MeetingRoom,
    slot: TimeSlot,
    capacity: number,
  ) => void;
}) {
  const [date, setDate] = useState(() => nextWorkday());
  const [time, setTime] = useState("10:00");
  const [duration, setDuration] = useState(30);
  const [capacity, setCapacity] = useState(suppliedCount ?? 4);
  const [equipment, setEquipment] = useState("Any");
  const [floor, setFloor] = useState("Any");
  const [selected, setSelected] = useState<string | null>(
    selectedRoomId ?? null,
  );
  const slot = suppliedSlot ?? {
    date,
    start: time,
    end: fromMinutes(toMinutes(time) + duration),
  };
  const length = toMinutes(slot.end) - toMinutes(slot.start);
  const count = suppliedCount ?? capacity;
  const floors = [...new Set(ROOMS.map((room) => room.floor))];
  const when = `${formatTime(slot.start)}–${formatTime(slot.end)}`;

  const freeAt = (room: MeetingRoom, start: number) =>
    isRoomFree(
      room.id,
      { date: slot.date, start: fromMinutes(start), end: fromMinutes(start + length) },
      actions,
    );
  const compatibility = new Set(
    ROOMS.filter(
      (room) => room.capacity >= count && isRoomFree(room.id, slot, actions),
    ).map((room) => room.id),
  );
  const matches = (room: MeetingRoom) =>
    (equipment === "Any" || room.amenities.includes(equipment)) &&
    (floor === "Any" || room.floor === floor);

  const status: Record<string, RoomStatus> = useMemo(() => {
    const out: Record<string, RoomStatus> = {};
    for (const room of ROOMS) {
      const free = isRoomFree(room.id, slot, actions);
      const fits = room.capacity >= count;
      if (selected === room.id && free && fits) {
        out[room.id] = { look: "selected", word: "Chosen", hint: `Yours for ${when} · ${room.capacity - count} seats spare` };
      } else if (!matches(room)) {
        out[room.id] = { look: "off", word: "Filtered out", hint: "Doesn't match the filters you picked" };
      } else if (!fits) {
        out[room.id] = { look: "off", word: "Too small", hint: `Seats ${room.capacity} · you need ${count}` };
      } else if (!free) {
        let next: number | null = null;
        for (let t = toMinutes(slot.start) + 30; t + length <= WORK_END; t += 30) {
          if (freeAt(room, t)) { next = t; break; }
        }
        out[room.id] = {
          look: "busy",
          word: "Booked",
          hint: `Booked at ${formatTime(slot.start)} · ${next === null ? "no free time left that day" : `next free at ${formatTime(fromMinutes(next))}`}`,
        };
      } else {
        out[room.id] = {
          look: "free",
          word: "Free",
          hint: `Free ${when} · fits your ${count} ${count === 1 ? "person" : "people"}`,
        };
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actions, slot.date, slot.start, slot.end, count, selected, equipment, floor]);

  const choose = (id: string) => {
    const room = ROOMS.find((item) => item.id === id);
    if (!room || !compatibility.has(id) || !matches(room)) return;
    setSelected(id);
    onChoose?.(room);
  };
  const chosen = ROOMS.find((room) => room.id === selected && compatibility.has(room.id));
  // Times around the chosen one, so a booked room's next opening is one click away.
  const around = [-60, -30, 0, 30, 60]
    .map((d) => toMinutes(slot.start) + d)
    .filter((t) => t >= WORK_START && t + length <= WORK_END);

  const chip = (on: boolean) => clsx("rf-chip", on && "rf-chip-on");
  return (
    <section className="space-y-4">
      {standalone && (
        <div className="ac-card grid gap-3 p-5 sm:grid-cols-4">
          <label className="text-xs font-medium text-slate-500 dark:text-slate-300">
            Date
            <input
              className={`${inputClass} mt-1`}
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label className="text-xs font-medium text-slate-500 dark:text-slate-300">
            Start time
            <input
              className={`${inputClass} mt-1`}
              type="time"
              min="09:00"
              max="16:30"
              step="1800"
              value={time}
              onChange={(e) => setTime(e.target.value)}
            />
          </label>
          <label className="text-xs font-medium text-slate-500 dark:text-slate-300">
            Duration
            <select
              className={`${inputClass} mt-1`}
              value={duration}
              onChange={(e) => setDuration(Number(e.target.value))}
            >
              {[30, 45, 60, 90].map((value) => (
                <option key={value} value={value}>
                  {value} minutes
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-medium text-slate-500 dark:text-slate-300">
            People
            <input
              className={`${inputClass} mt-1`}
              type="number"
              min={1}
              max={20}
              value={capacity}
              onChange={(e) => setCapacity(Number(e.target.value))}
            />
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <span className="rf-when">
          <strong>{formatDate(slot.date)}</strong> · {when} · {count}{" "}
          {count === 1 ? "person" : "people"}
        </span>
        <span className="mx-1 hidden h-6 w-px bg-[#E4E7DA] sm:block dark:bg-slate-700" />
        <button type="button" className={chip(floor === "Any")} onClick={() => setFloor("Any")}>
          All floors
        </button>
        {floors.map((f) => (
          <button key={f} type="button" className={chip(floor === f)} onClick={() => setFloor(floor === f ? "Any" : f)}>
            {f}
          </button>
        ))}
        {EQUIPMENT.map((item) => (
          <button
            key={item}
            type="button"
            className={chip(equipment === item)}
            aria-pressed={equipment === item}
            onClick={() => setEquipment(equipment === item ? "Any" : item)}
          >
            {ICON[item]} {item}
          </button>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <OfficeRoomPicker
          rooms={ROOMS}
          status={status}
          onSelect={choose}
          fallback={
            <OfficeFloorMap
              rooms={ROOMS}
              selectedId={selected}
              availableIds={new Set(ROOMS.filter((r) => compatibility.has(r.id) && matches(r)).map((r) => r.id))}
              onSelect={choose}
            />
          }
        />

        <div className="space-y-3">
          {chosen ? (
            <div className="ac-card rf-book p-5">
              <div className="rf-eyebrow">{chosen.floor}</div>
              <h3 className="rf-book-title">{chosen.name}</h3>
              <div className="rf-tags mt-2">
                <span>👥 {chosen.capacity} people</span>
                {chosen.amenities.map((a) => (
                  <span key={a}>
                    {ICON[a] ?? ""} {a}
                  </span>
                ))}
              </div>
              <div className="rf-eyebrow mt-4">{formatDate(slot.date)}</div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {around.map((t) => {
                  const on = t === toMinutes(slot.start);
                  const free = freeAt(chosen, t);
                  const label = on ? when : formatTime(fromMinutes(t));
                  return (
                    <button
                      key={t}
                      type="button"
                      disabled={!free || on || !!suppliedSlot}
                      onClick={() => setTime(fromMinutes(t))}
                      className={clsx("rf-slot", on && "rf-slot-on", !free && !on && "rf-slot-no")}
                      title={free ? (suppliedSlot ? "Change the time in the Availability step" : "Move to this time") : "Booked"}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
              <div className="rf-fit mt-3">
                Fits your {count} · {chosen.capacity - count} {chosen.capacity - count === 1 ? "seat" : "seats"} spare
                {chosen.amenities.includes("Video") ? " · has video for remote guests" : ""}
              </div>
              {standalone ? (
                <button
                  type="button"
                  className="rec-send mt-4 w-full justify-center"
                  style={{ "--c": "#63703C" } as CSSProperties}
                  onClick={() => onSaveStandalone?.(chosen, slot, count)}
                >
                  <Check className="size-[18px]" /> Book {chosen.name} · {formatTime(slot.start)}
                </button>
              ) : (
                <div className="rf-picked mt-4">
                  <Check className="size-4" /> Chosen for this meeting · continue to the agenda
                </div>
              )}
            </div>
          ) : (
            <div className="ac-card p-5">
              <div className="rf-eyebrow">Your room</div>
              <h3 className="rf-book-title">Pick a room in the office</h3>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                Hover a room to peek inside. Green rooms are free for {when}; click one to choose it.
              </p>
            </div>
          )}

          <div className="ac-card p-3" aria-label="Room list">
            <div className="rf-eyebrow px-2 pb-2 pt-1">All rooms</div>
            <ul className="space-y-1">
              {ROOMS.map((room) => {
                const s = status[room.id];
                const can = compatibility.has(room.id) && matches(room);
                return (
                  <li key={room.id}>
                    <button
                      type="button"
                      disabled={!can}
                      onClick={() => choose(room.id)}
                      className={clsx("rf-row", s.look === "selected" && "rf-row-on")}
                    >
                      <span className="rf-row-dot" data-look={s.look} />
                      <span className="min-w-0 flex-1 truncate font-medium">{room.name}</span>
                      <span className="flex items-center gap-1 text-xs text-slate-500">
                        <Users className="size-3.5" /> {room.capacity}
                      </span>
                      <span className="rf-row-word" data-look={s.look}>
                        {s.word}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

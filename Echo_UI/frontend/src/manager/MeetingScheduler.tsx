import clsx from "clsx";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarCheck,
  Check,
  CircleCheckBig,
  Clock,
  DoorOpen,
  FileText,
  Monitor,
  Plus,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { inputClass } from "../components/ui";
import { ACTION_TIME_ZONE, ROOMS } from "./mockActionData";
import OfficeSpaceFinder from "./OfficeSpaceFinder";
import {
  addDays,
  formatDate,
  formatTime,
  nextMonday,
  suggestedSlots,
  weekDates,
} from "./schedulingUtils";
import type {
  EchoAction,
  MeetingPurpose,
  MeetingRecord,
  Participant,
  SchedulerPrefill,
  TimeSlot,
} from "./actionTypes";
import WeeklyCalendar from "./WeeklyCalendar";
import { BookingSteps, demoRef, shiftTime, useBookingSequence } from "./booking";

const PURPOSES: MeetingPurpose[] = [
  "Recognition discussion",
  "Workload check-in",
  "Cross-team coordination",
  "Team engagement",
  "General team meeting",
];
/** The agenda as a numbered list: one editable line per item, with add and remove. Stored as "1. …\n2. …". */
function AgendaList({ agenda, onChange }: { agenda: string; onChange: (next: string) => void }) {
  const items = agenda.split("\n").map((line) => line.replace(/^\s*\d+\.\s?/, ""));
  const save = (next: string[]) => onChange(next.map((item, i) => `${i + 1}. ${item}`).join("\n"));
  return (
    <div className="mt-4 space-y-2">
      {items.map((item, i) => (
        <div key={i} className="group flex items-start gap-2.5">
          <span className="mt-2 grid size-6 shrink-0 place-items-center rounded-full bg-[#FAF0DF] text-xs font-semibold text-[#8A5A14] dark:bg-amber-500/15 dark:text-amber-200">
            {i + 1}
          </span>
          <textarea
            value={item}
            rows={Math.max(1, Math.ceil(item.length / 48))}
            onChange={(e) => save(items.map((value, j) => (j === i ? e.target.value.replace(/\n/g, " ") : value)))}
            aria-label={`Agenda item ${i + 1}`}
            className="min-w-0 flex-1 resize-none rounded-lg border border-transparent bg-slate-50 px-3 py-2 text-sm leading-6 outline-none transition hover:border-slate-200 focus:border-indigo-400 focus:bg-white dark:bg-slate-800/60 dark:hover:border-slate-700 dark:focus:bg-slate-950"
          />
          <button
            type="button"
            onClick={() => save(items.filter((_, j) => j !== i))}
            aria-label={`Remove agenda item ${i + 1}`}
            className="mt-2 grid size-6 shrink-0 place-items-center rounded-md text-slate-400 opacity-0 transition hover:bg-rose-50 hover:text-rose-600 focus-visible:opacity-100 group-hover:opacity-100 dark:hover:bg-rose-500/10"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => save([...items, ""])}
        className="ml-8 inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 dark:text-indigo-300 dark:hover:bg-indigo-500/10"
      >
        <Plus className="size-3.5" /> Add item
      </button>
    </div>
  );
}

/** The reason for the meeting, from its description: the first sentence or two, without the "From Echo's answer" line. */
function reasonFrom(description: string) {
  const text = description.split(/\n\s*\nFrom Echo's answer/)[0].replace(/\s+/g, " ").trim();
  const sentences = text.match(/[^.!?]+[.!?]?/g) ?? [];
  let reason = "";
  for (const sentence of sentences) {
    if (reason && (reason + sentence).length > 170) break;
    reason += sentence;
  }
  // Read as the manager's words: drop Echo's tags, lower-case the opening, and turn self-review "my" into "their".
  return reason
    .replace(/\s*In no goal, no record\.?/i, "")
    .trim()
    .replace(/[.!?]$/, "")
    .replace(/^Helped ([^:]+): (.)/, (_, team: string, c: string) => `helping ${team}, where ${c.toLowerCase()}`)
    .replace(/^(.)/, (c) => c.toLowerCase())
    .replace(/\bmy\b/g, "their")
    .replace(/\bI\b/g, "they");
}

/** A short agenda written for this meeting: its purpose, the reason it was set up, and who it is with. */
export function agendaFor(purpose: MeetingPurpose, title: string, description: string, person?: string) {
  const why = reasonFrom(description);
  const who = person ?? "them";
  const lines: Record<MeetingPurpose, string[]> = {
    "Recognition discussion": [
      why ? `Thank ${who} for ${why.startsWith("helping") ? why : `the work: ${why}`}` : `Thank ${who} for the work, naming what it achieved`,
      "Ask what it took, and who else helped",
      "Agree how to recognize it: a note, a mention to the team, or in their review",
      "Decide whether this kind of work belongs in next year's goals",
    ],
    "Workload check-in": [
      why ? `Why we're talking: ${why}` : `Go through what ${who === "them" ? "they have" : `${who} has`} on right now`,
      "Which requests from other teams take the most time?",
      "Agree one thing to drop, delay or hand off",
      "Pick a date to check in again",
    ],
    "Cross-team coordination": [
      `Why we're meeting: ${why || title}`,
      "What each team needs from the other",
      "How requests and feedback reach the right manager from now on",
      "Agree owners and dates",
    ],
    "Team engagement": [
      `Why we're meeting: ${why || title}`,
      "Open floor: what's working, and what's getting in the way",
      "Agree one change to try",
      "Pick when we'll check whether it helped",
    ],
    "General team meeting": [`Purpose: ${why || title}`, "Updates", "Decisions needed", "Owners and next steps"],
  };
  return lines[purpose].map((line, i) => `${i + 1}. ${line}.`).join("\n");
}
const STEPS = ["Details", "Availability", "Location", "Agenda", "Confirm", "Booked"];
/** Soft avatar colours, the same pastels as the rest of the app. */
const FACE: [string, string][] = [["#F4DDE3", "#8A3A50"], ["#E3EAF4", "#3E5478"], ["#F5E9D7", "#7A5420"], ["#E6EED9", "#4A6128"], ["#EEEBF8", "#5B4E9A"], ["#E3F0F1", "#2F6A73"]];

export default function MeetingScheduler({
  managerId,
  participants,
  actions,
  prefill,
  onSave,
  onBack,
}: {
  managerId: string;
  participants: Participant[];
  actions: EchoAction[];
  prefill?: SchedulerPrefill | null;
  onSave: (meeting: Omit<MeetingRecord, "id" | "createdAt">) => void;
  onBack: () => void;
}) {
  const initialPurpose = prefill?.purpose ?? "Recognition discussion";
  const [step, setStep] = useState(0);
  const [title, setTitle] = useState(prefill?.title ?? "Recognition follow-up");
  const [purpose, setPurpose] = useState<MeetingPurpose>(initialPurpose);
  const [description, setDescription] = useState(prefill?.description ?? "");
  const [participantIds, setParticipantIds] = useState<string[]>(
    prefill?.participantIds?.length
      ? prefill.participantIds
      : participants.slice(0, 2).map((person) => person.id),
  );
  const [duration, setDuration] = useState(30);
  const [week, setWeek] = useState(() => nextMonday());
  const [slot, setSlot] = useState<TimeSlot | null>(null);
  const [locationType, setLocationType] = useState<"room" | "virtual" | "none">(
    "room",
  );
  const [roomId, setRoomId] = useState<string | null>(null);
  const dates = useMemo(() => weekDates(week), [week]);
  const suggestions = useMemo(
    () => suggestedSlots(participantIds, dates, duration, actions),
    [participantIds, dates, duration, actions],
  );
  const selectedPeople = participants.filter((person) =>
    participantIds.includes(person.id),
  );
  // A team can be large: show the people picked first, then the best matches for what was typed (a dozen at most).
  const [find, setFind] = useState("");
  const shownPeople = useMemo(() => {
    const q = find.trim().toLowerCase();
    const pool = q ? participants.filter((p) => `${p.name} ${p.role}`.toLowerCase().includes(q)) : participants;
    const chosen = pool.filter((p) => participantIds.includes(p.id));
    const rest = pool.filter((p) => !participantIds.includes(p.id));
    return [...chosen, ...rest].slice(0, Math.max(12, chosen.length));
  }, [participants, participantIds, find]);
  const selectedRoom = ROOMS.find((room) => room.id === roomId);
  // The agenda follows the details until the manager edits it; after that it is theirs.
  const draftAgenda = (p: MeetingPurpose) =>
    agendaFor(p, title, description, selectedPeople.length === 1 || p === "Recognition discussion" ? selectedPeople[0]?.name.split(" ")[0] : undefined);
  const [agenda, setAgenda] = useState(() => draftAgenda(initialPurpose));
  const [agendaEdited, setAgendaEdited] = useState(false);
  useEffect(() => {
    if (step === 3 && !agendaEdited) setAgenda(draftAgenda(purpose));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  function changePurpose(next: MeetingPurpose) {
    setPurpose(next);
    setAgenda(draftAgenda(next));
    setAgendaEdited(false);
    if (!title.trim() || PURPOSES.some((value) => title === value))
      setTitle(next);
  }
  const valid = [
    title.trim() && participantIds.length > 0,
    !!slot,
    locationType !== "room" || !!roomId,
    agenda.trim(),
    true,
  ];
  const location =
    locationType === "room"
      ? {
          type: "room" as const,
          roomId: roomId!,
          label: selectedRoom?.name ?? "Room",
        }
      : locationType === "virtual"
        ? {
            type: "virtual" as const,
            label: "Video call",
          }
        : { type: "none" as const, label: "No room needed" };
  const next = () => valid[step] && setStep((value) => Math.min(value + 1, 4));
  // Booking: a reference and a short simulated check, like a room system confirming. Nothing outside Echo is touched.
  const [bookingRef, setBookingRef] = useState<string | null>(null);
  const bookingSteps =
    locationType === "room" && selectedRoom && slot
      ? [`Checking ${selectedRoom.name} is free ${formatDate(slot.date)}, ${formatTime(slot.start)}`, `Reserving ${selectedRoom.name}`, `Preparing invitations for ${selectedPeople.length} ${selectedPeople.length === 1 ? "person" : "people"}`]
      : [`Checking everyone is free ${slot ? `${formatDate(slot.date)}, ${formatTime(slot.start)}` : ""}`, "Adding it to the plan", `Preparing invitations for ${selectedPeople.length} ${selectedPeople.length === 1 ? "person" : "people"}`];
  const booking = useBookingSequence(bookingSteps);
  function book() {
    setBookingRef((ref) => ref ?? demoRef(locationType === "room" ? "RM" : "MT"));
    setStep(5);
    booking.start();
  }

  return (
    <section className="space-y-7">
      <div>
        <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-indigo-600">
          <ArrowLeft className="size-4" /> Action Center <span className="mx-1 text-slate-300">/</span>
          <span className="text-slate-800 dark:text-slate-200">Smart Meeting Scheduler</span>
        </button>
        <div className="ac-hero rec-hero">
          <div className="ac-hero-glow" aria-hidden />
          <div className="rec-hero-body">
            <div className="ac-hero-eyebrow">Action Center · Smart Meeting Scheduler</div>
            <h2 className="rec-hero-title">
              Find a time. <i className="ac-hero-accent">Book the room.</i>
            </h2>
            <p className="ac-hero-sub">A time that works for everyone, a room, and an agenda to share. Nothing is booked until you confirm.</p>
          </div>
          <div className="ms-hero-side">
            <div className="ms-hero-faces" aria-label={`${selectedPeople.length} selected`}>
              {selectedPeople.slice(0, 4).map((person, i) => (
                <span key={person.id} style={{ background: FACE[i % FACE.length][0], color: FACE[i % FACE.length][1] }}>
                  {person.initials}
                </span>
              ))}
              {selectedPeople.length > 4 && <span className="ms-hero-more">+{selectedPeople.length - 4}</span>}
            </div>
            <div className="ms-hero-meta">
              <b>{title || "New meeting"}</b>
              <span>
                {selectedPeople.length} {selectedPeople.length === 1 ? "person" : "people"} · {duration} min
              </span>
            </div>
          </div>
        </div>
      </div>
      <ol className="ms-steps" aria-label="Scheduling steps">
        {STEPS.map((label, index) => (
          <li key={label} className={clsx("ms-step", index === step && "ms-step-on", index < step && "ms-step-done")}>
            <button
              type="button"
              onClick={() => index < step && step < 5 && setStep(index)}
              disabled={index > step}
              aria-current={index === step ? "step" : undefined}
            >
              <span className="ms-dot">{index < step ? <Check className="size-3.5" strokeWidth={3} /> : index + 1}</span>
              <span className="ms-label">{label}</span>
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
          <div className="space-y-4 ac-card p-6">
            <h3 className="ms-h"><span>01</span>Meeting details</h3>
            <label className="block text-sm font-medium">
              Meeting title
              <input
                className={`${inputClass} mt-1.5`}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label className="block text-sm font-medium">
              Purpose
              <select
                className={`${inputClass} mt-1.5`}
                value={purpose}
                onChange={(e) =>
                  changePurpose(e.target.value as MeetingPurpose)
                }
              >
                {PURPOSES.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-medium">
              Duration
              <select
                className={`${inputClass} mt-1.5`}
                value={duration}
                onChange={(e) => {
                  setDuration(Number(e.target.value));
                  setSlot(null);
                  setRoomId(null);
                }}
              >
                {[15, 30, 45, 60].map((value) => (
                  <option key={value} value={value}>
                    {value} minutes
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm font-medium">
              Description{" "}
              <span className="font-normal text-slate-400">(optional)</span>
              <textarea
                className={`${inputClass} mt-1.5 min-h-24`}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Context the participants should have before the conversation"
              />
            </label>
          </div>
          <div className="ac-card p-6">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="ms-h"><span>02</span>Who's coming</h3>
                <p className="text-xs text-slate-500">
                  Your team. Survey respondents are never shown.
                </p>
              </div>
              <span className="ms-count">{participantIds.length} selected</span>
            </div>
            {participants.length > 12 && (
              <input
                type="search"
                value={find}
                onChange={(e) => setFind(e.target.value)}
                placeholder="Search your team"
                aria-label="Search your team"
                className="mt-4 w-full rounded-2xl border border-[#E4E7DA] bg-[#FCFCFA] px-4 py-2.5 text-sm outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950"
              />
            )}
            <div className="mt-4 grid gap-2 sm:grid-cols-2">
              {shownPeople.map((person, i) => (
                <label
                  key={person.id}
                  className={clsx(
                    "ms-person flex cursor-pointer items-center gap-3 rounded-2xl p-3 transition",
                    participantIds.includes(person.id) && "ms-person-on",
                  )}
                >
                  <input
                    type="checkbox"
                    className="ms-check"
                    checked={participantIds.includes(person.id)}
                    onChange={() => {
                      setParticipantIds((ids) =>
                        ids.includes(person.id)
                          ? ids.filter((id) => id !== person.id)
                          : [...ids, person.id],
                      );
                      setSlot(null);
                      setRoomId(null);
                    }}
                  />
                  <span className="grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold" style={{ background: FACE[i % FACE.length][0], color: FACE[i % FACE.length][1] }}>
                    {person.initials}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">
                      {person.name}
                    </span>
                    <span className="block truncate text-xs text-slate-500">
                      {person.role}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            {shownPeople.length === 0 && <p className="mt-3 text-sm text-slate-500">No one on your team matches that.</p>}
            {!participantIds.length && (
              <p className="mt-3 text-sm text-rose-600" role="alert">
                Select at least one participant.
              </p>
            )}
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <WeeklyCalendar
            week={week}
            dates={dates}
            participants={participants}
            participantIds={participantIds}
            duration={duration}
            actions={actions}
            selected={slot}
            onSelect={setSlot}
            onPrevious={() => {
              setWeek(addDays(week, -7));
              setSlot(null);
            }}
            onNext={() => {
              setWeek(addDays(week, 7));
              setSlot(null);
            }}
          />
          <div className="ac-card p-6">
            <h3 className="ms-h">Suggested common times</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              When everyone is free.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {suggestions.length ? (
                suggestions.map((item) => (
                  <button
                    type="button"
                    key={`${item.date}-${item.start}`}
                    onClick={() => setSlot(item)}
                    className={clsx(
                      "ms-slot rounded-2xl px-4 py-2.5 text-left text-sm transition",
                      slot?.date === item.date && slot.start === item.start && "ms-slot-on",
                    )}
                  >
                    <span className="block font-medium">
                      {formatDate(item.date)}
                    </span>
                    <span className="text-xs opacity-75">
                      {formatTime(item.start)}–{formatTime(item.end)}
                    </span>
                  </button>
                ))
              ) : (
                <p className="text-sm text-slate-500">
                  No common availability this week. Navigate to another week or
                  adjust participants and duration.
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {step === 2 && slot && (
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            {(
              [
                {
                  id: "room",
                  label: "Company room",
                  icon: Building2,
                  note: "Pick a free room on the floor plan",
                },
                {
                  id: "virtual",
                  label: "Virtual meeting",
                  icon: Monitor,
                  note: "A video link for everyone",
                },
                {
                  id: "none",
                  label: "No room",
                  icon: Users,
                  note: "Walking meeting or other arrangement",
                },
              ] as const
            ).map((option) => (
              <button
                type="button"
                key={option.id}
                onClick={() => {
                  setLocationType(option.id);
                  if (option.id !== "room") setRoomId(null);
                }}
                className={clsx(
                  "ms-loc rounded-[22px] p-5 text-left transition",
                  locationType === option.id && "ms-loc-on",
                )}
              >
                <span className="ms-loc-icon"><option.icon className="size-5" /></span>
                <div className="mt-3 font-display text-lg font-semibold">{option.label}</div>
                <div className="text-xs text-slate-500">{option.note}</div>
              </button>
            ))}
          </div>
          {locationType === "room" && (
            <OfficeSpaceFinder
              actions={actions}
              slot={slot}
              participantCount={participantIds.length}
              selectedRoomId={roomId}
              onChoose={(room) => setRoomId(room.id)}
            />
          )}
        </div>
      )}

      {step === 3 && (
        <div className="grid gap-5 lg:grid-cols-[1fr_.8fr]">
          <div className="ac-card p-6">
            <div className="flex items-center gap-2">
              <FileText className="size-5 text-[#C58E45]" />
              <h3 className="ms-h">Agenda</h3>
              {agendaEdited && (
                <button
                  type="button"
                  onClick={() => {
                    setAgenda(draftAgenda(purpose));
                    setAgendaEdited(false);
                  }}
                  className="ml-auto text-xs text-slate-500 hover:text-indigo-600"
                >
                  Reset
                </button>
              )}
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Written from this meeting's details. Change anything.
            </p>
            <AgendaList
              agenda={agenda}
              onChange={(next) => {
                setAgenda(next);
                setAgendaEdited(true);
              }}
            />
          </div>
          <Summary
            title={title}
            purpose={purpose}
            people={selectedPeople}
            duration={duration}
            slot={slot}
            location={location.label}
            description={description}
          />
        </div>
      )}

      {step === 4 && (
        <div className="ac-card mx-auto max-w-3xl overflow-hidden">
          <div className="ac-hero !min-h-0 !rounded-none !shadow-none p-7 text-white">
            <CalendarCheck className="size-8" />
            <h3 className="mt-3 font-display text-3xl font-semibold tracking-tight">
              Ready for manager approval
            </h3>
            <p className="mt-1 text-sm text-[#DDE3CB]">
              Check the details, then book.
            </p>
          </div>
          <div className="p-6">
            <Summary
              title={title}
              purpose={purpose}
              people={selectedPeople}
              duration={duration}
              slot={slot}
              location={location.label}
              description={description}
            />
            <div className="mt-5 rounded-xl bg-slate-50 p-4 dark:bg-slate-800/60">
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Agenda
              </div>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-6">
                {agenda}
              </p>
            </div>
          </div>
        </div>
      )}

      {step === 5 && slot && bookingRef && (
        <div className="ac-card mx-auto max-w-2xl overflow-hidden">
          {!booking.finished ? (
            <div className="p-6">
              <h3 className="text-lg font-semibold">{locationType === "room" ? "Booking your room" : "Scheduling your meeting"}</h3>
              <BookingSteps steps={bookingSteps} done={booking.done} />
            </div>
          ) : (
            <>
              <div className="flex items-center gap-4 bg-emerald-50 p-6 dark:bg-emerald-500/10">
                <CircleCheckBig className="size-12 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                    {locationType === "room" ? "Room booked" : "Meeting scheduled"}
                  </div>
                  <h3 className="mt-0.5 text-2xl font-semibold tracking-tight">{title}</h3>
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {formatDate(slot.date, { weekday: "long", month: "long", day: "numeric" })} · {formatTime(slot.start)}–{formatTime(slot.end)}
                  </p>
                </div>
                <div className="ml-auto hidden text-right sm:block">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Reference</div>
                  <div className="font-mono text-sm font-semibold">{bookingRef}</div>
                </div>
              </div>
              <div className="grid gap-5 p-6 sm:grid-cols-2">
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <DoorOpen className="size-4" /> {locationType === "room" ? "Room" : "Where"}
                  </div>
                  {locationType === "room" && selectedRoom ? (
                    <div className="mt-2 text-sm">
                      <div className="font-semibold">{selectedRoom.name}</div>
                      <div className="text-slate-500">{selectedRoom.floor} · seats {selectedRoom.capacity}</div>
                      <div className="mt-1 text-slate-500">{selectedRoom.amenities.join(" · ")}</div>
                      <div className="mt-3 rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                        Check in at the room panel from {formatTime(shiftTime(slot.start, -10))}. If nobody checks in by {formatTime(shiftTime(slot.start, 10))}, the room is released.
                      </div>
                    </div>
                  ) : (
                    <div className="mt-2 text-sm">{location.label}</div>
                  )}
                </div>
                <div>
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <Users className="size-4" /> Attendees
                  </div>
                  <ul className="mt-2 space-y-1.5 text-sm">
                    {selectedPeople.map((person) => (
                      <li key={person.id} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate">{person.name}</span>
                        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500 dark:bg-slate-800">Invite ready</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      <div className="flex items-center justify-between border-t border-[#E4E7DA] pt-5 dark:border-slate-800">
        <button type="button" onClick={() => (step ? setStep(step === 5 ? 4 : step - 1) : onBack())} className="ac-ghost">
          <ArrowLeft className="size-4" /> {step === 5 ? "Change details" : step ? "Back" : "Cancel"}
        </button>
        {step === 5 ? (
          <button type="button" disabled={!booking.finished} onClick={() => save(bookingRef)} className="rec-send ms-next">
            <Check className="size-[18px]" /> Done
          </button>
        ) : step < 4 ? (
          <button type="button" disabled={!valid[step]} onClick={next} className="rec-send ms-next">
            Continue to {STEPS[step + 1].toLowerCase()} <ArrowRight className="size-[18px]" />
          </button>
        ) : (
          <button type="button" onClick={book} className="rec-send ms-next">
            <CalendarCheck className="size-[18px]" /> {locationType === "room" && selectedRoom ? `Book ${selectedRoom.name}` : "Schedule meeting"}
          </button>
        )}
      </div>
    </section>
  );

  function save(ref: string | null) {
    onSave({
                kind: "meeting",
                managerId,
                title,
                purpose,
                description,
                participantIds,
                slot: slot!,
                duration,
                location,
                agenda,
                ...(ref ? { bookingRef: ref } : {}),
                status: "Confirmed in prototype",
                origin: prefill?.origin ?? {
                  kind: "manager-created",
                  label: "Created in Action Center",
                },
    });
  }
}

function Summary({
  title,
  purpose,
  people,
  duration,
  slot,
  location,
  description,
}: {
  title: string;
  purpose: MeetingPurpose;
  people: Participant[];
  duration: number;
  slot: TimeSlot | null;
  location: string;
  description: string;
}) {
  return (
    <div className="ac-card p-6">
      <div className="text-[11.5px] font-semibold uppercase tracking-[0.14em] text-slate-500">Summary</div>
      <h3 className="mt-1 font-display text-2xl font-semibold tracking-tight">{title}</h3>
      <p className="mt-1 text-sm text-slate-500">{purpose}</p>
      <dl className="mt-4 space-y-3 text-sm">
        <div className="flex gap-3">
          <Users className="mt-0.5 size-4 shrink-0 text-indigo-500" />
          <div>
            <dt className="text-xs text-slate-500">Participants</dt>
            <dd>{people.map((person) => person.name).join(", ")}</dd>
          </div>
        </div>
        <div className="flex gap-3">
          <Clock className="mt-0.5 size-4 shrink-0 text-indigo-500" />
          <div>
            <dt className="text-xs text-slate-500">Time</dt>
            <dd>
              {slot
                ? `${formatDate(slot.date)} · ${formatTime(slot.start)}–${formatTime(slot.end)} · ${ACTION_TIME_ZONE.replace("_", " ")}`
                : "Not selected"}{" "}
              ({duration} min)
            </dd>
          </div>
        </div>
        <div className="flex gap-3">
          <Building2 className="mt-0.5 size-4 shrink-0 text-indigo-500" />
          <div>
            <dt className="text-xs text-slate-500">Location</dt>
            <dd>{location}</dd>
          </div>
        </div>
        {description && (
          <div>
            <dt className="text-xs text-slate-500">Description</dt>
            <dd>{description}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

import clsx from "clsx";
import {
  ArrowLeft,
  ArrowRight,
  CalendarCheck,
  Check,
  CircleCheckBig,
  Copy,
  ExternalLink,
  MapPin,
  Sparkles,
  Utensils,
  Users,
  Moon,
  Sun,
} from "lucide-react";
import type React from "react";
import { useMemo, useState } from "react";
import { inputClass } from "../components/ui";
import { WayDrawing } from "./actionLook";
import { ACTION_TIME_ZONE, VENUES } from "./mockActionData";
import RestaurantMap, { VenueCard } from "./RestaurantMap";
import {
  formatDate,
  formatTime,
  fromMinutes,
  isParticipantSlotFree,
  nextWorkday,
  toMinutes,
} from "./schedulingUtils";
import type { ActionOrigin, EchoAction, Participant, TeamEventRecord } from "./actionTypes";
import { BookingSteps, demoRef, simulatedTables, useBookingSequence } from "./booking";

const STEPS = ["Event details", "Choose venue", "Review", "Booked"];

const SEATING = ["Indoor table", "Private or semi-private area", "Outdoor, if weather allows"] as const;
// Kinds of food for the filter: the first word of each cuisine, e.g. "American" from "American, made from scratch".
const CUISINES = [...new Set(VENUES.map((v) => v.cuisine.split(",")[0].trim()))].filter((c) => c !== "Restaurant").sort();

export default function TeamEventPlanner({
  managerId,
  teamName,
  participants,
  actions,
  onSave,
  onBack,
  prefill,
  partners = [],
}: {
  /** From an answer's action: the event's title, invitation and where it came from. */
  prefill?: { title?: string; invitation?: string; partnerTeam?: string; origin?: ActionOrigin } | null;
  /** Teams the manager's people have helped, to invite along. */
  partners?: string[];
  managerId: string;
  teamName: string;
  participants: Participant[];
  actions: EchoAction[];
  onSave: (event: Omit<TeamEventRecord, "id" | "createdAt">) => void;
  onBack: () => void;
}) {
  const [step, setStep] = useState(0);
  const [eventType, setEventType] = useState<"Lunch" | "Dinner">("Lunch");
  // Another team to bring along, so a thank-you can bring both teams together.
  const [partner, setPartner] = useState(prefill?.partnerTeam ?? "");
  const partnerOptions = partner && !partners.includes(partner) ? [partner, ...partners] : partners;
  const defaultTitle = (type: string, team: string) => (team ? `Team ${type.toLowerCase()} with ${team}` : `${teamName} optional team ${type.toLowerCase()}`);
  const defaultInvite = (type: string, team: string) =>
    `You're invited to an optional ${team ? `${teamName} and ${team}` : teamName} ${type.toLowerCase()}. Please join if your schedule allows—there is no expectation to attend. Reply with any dietary or accessibility needs.`;
  const [title, setTitle] = useState(prefill?.title ?? defaultTitle("Lunch", prefill?.partnerTeam ?? ""));
  // The team list can still be loading when the planner opens, so start at eight and never exceed who is actually there.
  const [teamSize, setTeamSize] = useState(8);
  const teamCap = Math.max(participants.length, 2);
  const [date, setDate] = useState(() => nextWorkday());
  const [time, setTime] = useState("12:00");
  const [budget, setBudget] = useState(35);
  const [maxWalk, setMaxWalk] = useState(10);
  const [food, setFood] = useState("Any");
  const [requirements, setRequirements] = useState(
    "Optional to attend. Check the menu for vegetarian and other dietary needs, and step-free access.",
  );
  const [venueId, setVenueId] = useState<string | null>(null);
  // Set once the manager books the table in the demo; the restaurant itself is never contacted.
  const [bookingRef, setBookingRef] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [seating, setSeating] = useState<(typeof SEATING)[number]>(SEATING[0]);
  const [requests, setRequests] = useState("Some guests may be vegetarian; please note any step-free access.");
  const [invitation, setInvitation] = useState(prefill?.invitation ?? defaultInvite("Lunch", prefill?.partnerTeam ?? ""));
  function changePartner(next: string) {
    const oldTitle = defaultTitle(eventType, partner);
    const oldInvite = defaultInvite(eventType, partner);
    setPartner(next);
    if (title === oldTitle) setTitle(defaultTitle(eventType, next));
    if (invitation === oldInvite) setInvitation(defaultInvite(eventType, next));
  }
  const duration = eventType === "Lunch" ? 90 : 120;
  const slot = {
    date,
    start: time,
    end: fromMinutes(toMinutes(time) + duration),
  };
  const participantIds = participants
    .slice(0, Math.min(teamSize, teamCap))
    .map((person) => person.id);
  const calendarFree = isParticipantSlotFree(participantIds, slot, actions);
  const venues = useMemo(
    () =>
      // Every checked place is shown; lunch/dinner is a tag on the card where a source gave it, not a filter.
      VENUES.filter(
        (venue) =>
          venue.walk <= maxWalk &&
          (food === "Any" || venue.cuisine.includes(food)),
      ),
    [maxWalk, food],
  );
  const venue = VENUES.find((item) => item.id === venueId) ?? null;
  const tableSteps = venue
    ? [`Checking tables for ${teamSize} at ${venue.name}, ${formatDate(date)} ${formatTime(time)}`, `Holding a table: ${seating.toLowerCase()}`, "Confirming the reservation"]
    : [];
  const tableBooking = useBookingSequence(tableSteps, 700);
  // The manager's own spending limit, not a quote: Echo has no menu prices for real restaurants.
  const estimatedTotal = budget * teamSize;
  const valid = [
    title.trim() && teamSize > 0 && calendarFree,
    !!venue && venues.some((item) => item.id === venue.id),
    invitation.trim(),
  ];
  return (
    <section className="space-y-7">
      <div>
        <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-indigo-600">
          <ArrowLeft className="size-4" /> Action Center <span className="mx-1 text-slate-300">/</span>
          <span className="text-slate-800 dark:text-slate-200">Team Dinner & Event Planner</span>
        </button>
        <div className="ac-hero rec-hero">
          <div className="ac-hero-glow" aria-hidden />
          <div className="rec-hero-body">
            <div className="ac-hero-eyebrow">Action Center · Team Dinner & Event Planner</div>
            <h2 className="rec-hero-title">
              Bring the team together. <i className="ac-hero-accent">Over a good meal.</i>
            </h2>
            <p className="ac-hero-sub">Restaurants near the office. Pick a place, book a table, and invite the team. Nothing is booked until you confirm.</p>
          </div>
          <div className="ms-hero-side">
            <span className="ev-hero-icon">{eventType === "Dinner" ? <Moon className="size-7" /> : <Sun className="size-7" />}</span>
            <div className="ms-hero-meta">
              <b>{eventType}{partner ? ` with ${partner}` : ""}</b>
              <span>
                {teamSize} people · up to ${budget} each
              </span>
            </div>
          </div>
        </div>
      </div>
      <ol className="ms-steps ev-steps" aria-label="Planning steps">
        {STEPS.map((label, index) => (
          <li key={label} className={clsx("ms-step", index === step && "ms-step-on", index < step && "ms-step-done")}>
            <button type="button" disabled={index > step} onClick={() => index < step && step < 3 && setStep(index)} aria-current={index === step ? "step" : undefined}>
              <span className="ms-dot">{index < step ? <Check className="size-3.5" strokeWidth={3} /> : index + 1}</span>
              <span className="ms-label">{label}</span>
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="grid gap-5 lg:grid-cols-[1fr_.8fr]">
          <div className="ac-card grid gap-4 p-6 sm:grid-cols-2">
            <h3 className="ms-h sm:col-span-2"><span>01</span>Event details</h3>
            <div className="sm:col-span-2">
              <span className="text-sm font-medium">Event type</span>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {(["Lunch", "Dinner"] as const).map((value) => (
                  <button
                    type="button"
                    key={value}
                    onClick={() => {
                      const oldInvite = defaultInvite(eventType, partner);
                      setEventType(value);
                      setTitle(defaultTitle(value, partner));
                      if (invitation === oldInvite) setInvitation(defaultInvite(value, partner));
                      setVenueId(null);
                      setTime(value === "Lunch" ? "12:00" : "18:00");
                    }}
                    className={clsx("ms-loc ev-type flex items-center gap-3 rounded-[20px] p-4 text-left transition", eventType === value && "ms-loc-on")}
                  >
                    <span className="ms-loc-icon">{value === "Lunch" ? <Sun className="size-5" /> : <Moon className="size-5" />}</span>
                    <span>
                      <span className="block font-display text-lg font-semibold">{value}</span>
                      <span className="block text-xs font-normal text-slate-500">{value === "Lunch" ? "Midday, around 12:00" : "Evening, around 18:00"}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
            <label className="text-sm font-medium sm:col-span-2">
              Event title
              <input
                className={`${inputClass} mt-1.5`}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            {partnerOptions.length > 0 && (
              <label className="text-sm font-medium sm:col-span-2">
                Invite another team <span className="font-normal text-slate-500">(optional)</span>
                <select className={`${inputClass} mt-1.5`} value={partner} onChange={(e) => changePartner(e.target.value)}>
                  <option value="">Just {teamName}</option>
                  {partnerOptions.map((team) => (
                    <option key={team} value={team}>
                      {team}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="text-sm font-medium">
              Team size
              <input
                className={`${inputClass} mt-1.5`}
                type="number"
                min={2}
                max={teamCap}
                value={teamSize}
                onChange={(e) => {
                  setTeamSize(Number(e.target.value));
                  setVenueId(null);
                }}
              />
            </label>
            <label className="text-sm font-medium">
              Your budget per person
              <input
                className={`${inputClass} mt-1.5`}
                type="number"
                min={15}
                max={100}
                value={budget}
                onChange={(e) => {
                  setBudget(Number(e.target.value));
                  setVenueId(null);
                }}
              />
            </label>
            <label className="text-sm font-medium">
              Preferred date
              <input
                className={`${inputClass} mt-1.5`}
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label className="text-sm font-medium">
              Time
              <input
                className={`${inputClass} mt-1.5`}
                type="time"
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
            </label>
            <label className="text-sm font-medium sm:col-span-2">
              Dietary and accessibility notes
              <textarea
                className={`${inputClass} mt-1.5 min-h-24`}
                value={requirements}
                onChange={(e) => setRequirements(e.target.value)}
              />
            </label>
            {!calendarFree && (
              <p
                className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-200"
                role="alert"
              >
                This time overlaps an existing calendar entry for at
                least one participant. Choose another time before
                continuing.
              </p>
            )}
          </div>
          <div className="ac-card ac-wash flex flex-col self-start overflow-hidden" style={{ "--c": "#C58E45" } as React.CSSProperties}>
            <div className="ac-way-art grid h-[190px] place-items-center">
              <WayDrawing kind="celebrate" color="#C58E45" />
            </div>
            <div className="flex flex-1 flex-col p-6">
              <div className="flex items-center gap-2 text-[11.5px] font-semibold uppercase tracking-[0.14em] text-[#A8741C]">
                <Sparkles className="size-4" /> Suggested intervention
              </div>
              <h3 className="mt-2 font-display text-[26px] font-semibold leading-tight tracking-tight">A shared meal, if the team wants one</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">Optional and nice to have, not a fix for morale.</p>
              <div className="mt-5 rounded-2xl border border-[#EBD9B0] bg-[#FFF8EA] p-4 text-sm leading-relaxed text-[#6B4A14] dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-100">
                <strong>Human review:</strong> Check budget, workload, accessibility, and whether employees actually want this format. Attendance must remain voluntary.
              </div>
            </div>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <div className="ac-card flex flex-wrap items-center gap-3 !rounded-full px-5 py-3">
            <label className="text-xs font-medium text-slate-500">
              Walk from the office
              <select
                className="ml-2 rounded-full border border-[#E4E7DA] bg-[#FCFCFA] px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                value={maxWalk}
                onChange={(e) => setMaxWalk(Number(e.target.value))}
              >
                {[5, 10, 15].map((minutes) => (
                  <option key={minutes} value={minutes}>
                    Up to {minutes} min
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs font-medium text-slate-500">
              Food
              <select
                className="ml-2 rounded-full border border-[#E4E7DA] bg-[#FCFCFA] px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-900"
                value={food}
                onChange={(e) => setFood(e.target.value)}
              >
                <option>Any</option>
                {CUISINES.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <span className="ml-auto self-center text-xs text-slate-500">
              {venues.length} places · {teamSize} people · your budget ${budget}/person. Check prices, hours and group size with the restaurant.
            </span>
          </div>
          <div className="grid gap-4 lg:grid-cols-[1.15fr_.85fr]">
            <RestaurantMap
              venues={venues}
              selectedId={venueId}
              onSelect={setVenueId}
            />
            <div className="max-h-[520px] space-y-2 overflow-y-auto pr-1">
              {venues.length ? (
                venues.map((item) => (
                  <VenueCard
                    key={item.id}
                    venue={item}
                    selected={venueId === item.id}
                    onSelect={() => setVenueId(item.id)}
                  />
                ))
              ) : (
                <div className="rounded-[22px] border border-dashed border-[#D5D9C8] p-8 text-center text-sm text-slate-500 dark:border-slate-700">
                  No checked restaurants match. Allow a longer walk or another kind of food.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {step === 2 && venue && (
        <div className="ac-card mx-auto max-w-3xl overflow-hidden">
          <div className="ac-hero !min-h-0 !rounded-none !shadow-none p-7 text-white">
            <Utensils className="size-8 text-[#F0D9A2]" />
            <h3 className="mt-3 font-display text-3xl font-semibold tracking-tight">
              Review your plan
            </h3>
            <p className="mt-1 text-sm text-[#DDE3CB]">
              Check the details, then book the table.
            </p>
          </div>
          <div className="space-y-5 p-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <ReviewItem
                icon={Users}
                label="Event"
                value={`${title} · ${teamSize} people`}
              />
              <ReviewItem
                icon={CalendarCheck}
                label="Date and time"
                value={`${formatDate(date)} · ${formatTime(time)} · ${ACTION_TIME_ZONE.replace("_", " ")}`}
              />
              <ReviewItem
                icon={MapPin}
                label="Restaurant"
                value={`${venue.name} · ${venue.address}`}
              />
              <ReviewItem
                icon={Utensils}
                label="Budget"
                value={`Up to $${estimatedTotal} (${teamSize} × $${budget}). Your limit, not a quote from the restaurant.`}
              />
            </div>
            <div className="rounded-[22px] border border-[#E4E7DA] p-5 dark:border-slate-700">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="font-display text-xl font-semibold">Reservation</div>
                <div className="text-xs text-slate-500">Available times for {formatDate(date)}</div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Table time">
                {simulatedTables(venue.id, date, time).map((t) => (
                  <button
                    key={t.time}
                    type="button"
                    role="radio"
                    aria-checked={t.time === time}
                    disabled={!t.open}
                    onClick={() => setTime(t.time)}
                    className={clsx(
                      "ms-slot rounded-full px-4 py-1.5 text-sm font-medium tabular-nums transition",
                      t.time === time && "ms-slot-on",
                      !t.open && "cursor-not-allowed !border-slate-100 text-slate-300 line-through dark:!border-slate-800 dark:text-slate-600",
                    )}
                  >
                    {formatTime(t.time)}
                  </button>
                ))}
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="block text-sm font-medium">
                  Seating
                  <select className={`${inputClass} mt-1.5`} value={seating} onChange={(e) => setSeating(e.target.value as (typeof SEATING)[number])}>
                    {SEATING.map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                </label>
                <div className="text-sm">
                  <div className="font-medium">Reservation under</div>
                  <div className="mt-1.5 rounded-2xl bg-[#F3F7EC] px-4 py-2.5 font-medium text-[#4A6128] dark:bg-slate-800/60 dark:text-slate-200">{teamName} · party of {teamSize}</div>
                </div>
              </div>
              <label className="mt-3 block text-sm font-medium">
                Special requests
                <textarea className={`${inputClass} mt-1.5 min-h-16`} value={requests} onChange={(e) => setRequests(e.target.value)} />
              </label>
            </div>
            <label className="block text-sm font-medium">
              Invitation message
              <textarea
                className={`${inputClass} mt-1.5 min-h-32`}
                value={invitation}
                onChange={(e) => setInvitation(e.target.value)}
              />
            </label>
            <div className="rounded-2xl border border-[#EBD9B0] bg-[#FFF8EA] p-4 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
              <div className="font-semibold text-[#8A5A14] dark:text-amber-200">
                To check with the restaurant yourself
              </div>
              <p className="mt-1 text-slate-600 dark:text-slate-300">
                {requirements || "None entered."}
              </p>
            </div>
          </div>
        </div>
      )}

      {step === 3 && venue && bookingRef && !tableBooking.finished && (
        <div className="ac-card mx-auto max-w-2xl p-6">
          <h3 className="font-display text-2xl font-semibold">Booking your table</h3>
          <BookingSteps steps={tableSteps} done={tableBooking.done} />
        </div>
      )}

      {step === 3 && venue && bookingRef && tableBooking.finished && (
        <div className="ac-card mx-auto max-w-2xl overflow-hidden">
          <div className="flex items-center gap-4 bg-emerald-50 p-6 dark:bg-emerald-500/10">
            <CircleCheckBig className="size-12 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">Table booked</div>
              <h3 className="mt-0.5 font-display text-3xl font-semibold tracking-tight">{venue.name}</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300">{venue.address}</p>
            </div>
          </div>
          <div className="space-y-5 p-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <ReviewItem icon={CalendarCheck} label="When" value={`${formatDate(date)} · ${formatTime(time)}`} />
              <ReviewItem icon={Users} label="Party" value={`${teamSize} people · ${partner ? `${teamName} and ${partner}` : `under ${teamName}`}`} />
              <ReviewItem icon={Utensils} label="Budget" value={`Up to $${estimatedTotal} (your limit)`} />
              <ReviewItem icon={Check} label="Reference" value={bookingRef} />
              <ReviewItem icon={MapPin} label="Seating" value={seating} />
              <ReviewItem icon={Sparkles} label="Requests" value={requests.trim() || "None"} />
            </div>
            <div className="rounded-2xl bg-[#FAFAF6] p-4 dark:bg-slate-800/60">
              <div className="flex items-center gap-2 text-sm font-semibold">
                Invitation for the team
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(invitation).catch(() => undefined);
                    setCopied(true);
                  }}
                  className="ac-ghost ml-auto !px-3 !py-1 !text-xs"
                >
                  {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />} {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <p className="mt-1.5 whitespace-pre-line text-sm text-slate-600 dark:text-slate-300">{invitation}</p>
            </div>
            <a href={venue.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-700 hover:underline dark:text-indigo-300">
              {venue.name}: menu and hours <ExternalLink className="size-3.5" />
            </a>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between border-t border-[#E4E7DA] pt-5 dark:border-slate-800">
        <button type="button" onClick={() => (step ? setStep(step - 1) : onBack())} className="ac-ghost">
          <ArrowLeft className="size-4" /> {step ? "Back" : "Cancel"}
        </button>
        {step < 2 ? (
          <button type="button" disabled={!valid[step]} onClick={() => setStep(step + 1)} className="rec-send ms-next">
            Continue to {STEPS[step + 1].toLowerCase()} <ArrowRight className="size-[18px]" />
          </button>
        ) : step === 2 ? (
          <div className="flex flex-wrap items-center justify-end gap-3">
            <button type="button" disabled={!valid[2] || !venue} onClick={() => save(null)} className="ac-ghost disabled:opacity-40">
              Just save the plan
            </button>
            <button
              type="button"
              disabled={!valid[2] || !venue}
              onClick={() => {
                setBookingRef((ref) => ref ?? demoRef("TB"));
                setStep(3);
                tableBooking.start();
              }}
              className="rec-send ms-next ev-book"
            >
              <Utensils className="size-[18px]" /> Book table
            </button>
          </div>
        ) : (
          <button type="button" disabled={!tableBooking.finished} onClick={() => save(bookingRef)} className="rec-send ms-next">
            <Check className="size-[18px]" /> Done
          </button>
        )}
      </div>
    </section>
  );

  function save(ref: string | null) {
    if (!venue) return;
    onSave({
                kind: "event",
                managerId,
                eventType,
                title,
                teamSize,
                participantIds,
                slot,
                budgetPerPerson: budget,
                area: `${venue.walk} min walk`,
                requirements: [requirements, ref ? `Seating: ${seating}. Requests: ${requests.trim() || "none"}.` : ""].filter(Boolean).join(" "),
                venueId: venue.id,
                estimatedTotal,
                invitation,
                ...(partner ? { partnerTeam: partner } : {}),
                ...(ref ? { bookingRef: ref } : {}),
                status: ref ? "Confirmed in prototype" : "Planned",
                origin: prefill?.origin ?? {
                  kind: "synthetic-scenario",
                  label: "Team lunch",
                  insightId: "team-connection",
                },
    });
  }
}

function ReviewItem({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Users;
  label: string;
  value: string;
}) {
  return (
    <div className="flex gap-3">
      <Icon className="mt-0.5 size-5 shrink-0 text-[#C58E45]" />
      <div>
        <div className="text-xs font-medium uppercase tracking-wide text-slate-400">
          {label}
        </div>
        <div className="mt-1 text-sm">{value}</div>
      </div>
    </div>
  );
}

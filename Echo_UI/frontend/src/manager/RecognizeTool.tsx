import clsx from "clsx";
import type React from "react";
import { ArrowLeft, Check, CheckCircle2, CreditCard, FileText, Gift, PenLine, Send, Star, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { Button } from "../components/ui";
import type { Participant, RecognitionRecord } from "./actionTypes";
import { todayISO } from "./schedulingUtils";
import { BookingSteps, demoRef, useBookingSequence } from "./booking";
import { OWN_WORDS_MIN, withOwnWords } from "./Brief";

/** What the manager can send. Everything is a demo: no card is bought and nothing is sent. */
const GIFTS = [
  { id: "note", label: "Note only", amount: 0, title: "Note only", line: "Just the words", stamp: "Note" },
  { id: "25", label: "$25 gift card", amount: 25, title: "$25", line: "Gift card", stamp: "$25" },
  { id: "50", label: "$50 gift card", amount: 50, title: "$50", line: "Gift card", stamp: "$50" },
  { id: "100", label: "$100 gift card", amount: 100, title: "$100", line: "Gift card", stamp: "$100" },
  { id: "wish", label: "From their wish list", amount: 0, title: "Wish list", line: "From their list", stamp: "Gift" },
] as const;
const GIFT_LOOK: Record<(typeof GIFTS)[number]["id"], { icon: LucideIcon; color: string }> = {
  note: { icon: FileText, color: "#7B934B" },
  "25": { icon: CreditCard, color: "#C76F82" },
  "50": { icon: CreditCard, color: "#C76F82" },
  "100": { icon: CreditCard, color: "#C76F82" },
  wish: { icon: Star, color: "#C58E45" },
};
const ROSE = "#C76F82";
const initialsOf = (n: string) => n.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase() || "?";
const KINDS = ["Digital gift card (any store)", "Coffee card", "Meal voucher"] as const;

const STEPS = [
  "Checking the recognition budget",
  "Creating the gift card",
  "Adding your note",
  "Scheduling delivery",
];
const WISH_STEPS = [
  "Checking the recognition budget",
  "Picking from their wish list",
  "Adding your note",
  "Scheduling delivery",
];

function draft(name: string, giftLabel: string | null) {
  const first = name.trim().split(/\s+/)[0] || "there";
  return `Hi ${first},\n\nI wanted to say thank you for the work you did for another team this quarter. It made a real difference, and I want to make sure it is seen.${giftLabel ? ` A small ${giftLabel.toLowerCase()} is on its way as a thank-you.` : ""}\n\nThank you.`;
}

/** Recognize someone: a note, optionally with a gift card. A demo booking: nothing is bought or sent. */
export default function RecognizeTool({
  managerId,
  participants,
  initialName,
  onBack,
  onSave,
  onDone,
}: {
  managerId: string;
  participants: Participant[];
  /** Someone to start with, for example the person Echo just found. */
  initialName?: string;
  onBack: () => void;
  /** Called when the note is sent, so it lands in My actions. */
  onSave: (record: Omit<RecognitionRecord, "id" | "createdAt">) => void;
  onDone: (message: string) => void;
}) {
  // People Discovery found below the surface come first, so the person in the story is one click away.
  const [found, setFound] = useState<string[]>([]);
  const [name, setName] = useState(initialName ?? "");
  useEffect(() => {
    let live = true;
    api
      .teamDiscovery(managerId)
      .then((r) => {
        if (!live) return;
        const names = [...new Set((r.discovery?.findings ?? []).flatMap((f) => f.employee_names))];
        setFound(names);
        setName((current) => current || names[0] || "");
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [managerId]);
  const suggestions = [...new Set([...found, ...participants.map((p) => p.name)])];
  const [giftId, setGiftId] = useState<(typeof GIFTS)[number]["id"]>("50");
  const [kind, setKind] = useState<(typeof KINDS)[number]>(KINDS[0]);
  const [own, setOwn] = useState("");
  const [ref, setRef] = useState<string | null>(null);
  const gift = GIFTS.find((g) => g.id === giftId)!;
  const isWish = gift.id === "wish";
  const hasGift = gift.amount > 0 || isWish;
  const giftLabel = isWish ? "wish-list gift" : gift.amount ? `$${gift.amount} ${kind.split(" (")[0].toLowerCase()}` : null;
  const text = useMemo(() => withOwnWords(draft(name, giftLabel), own), [name, giftLabel, own]);
  const ready = own.trim().length >= OWN_WORDS_MIN && name.trim().length > 1;
  const steps = isWish ? WISH_STEPS : gift.amount ? STEPS : ["Adding your note", "Scheduling delivery"];
  const sequence = useBookingSequence(steps);

  function send() {
    const reference = demoRef(isWish ? "WL" : gift.amount ? "GC" : "NT");
    setRef(reference);
    onSave({
      kind: "recognition",
      managerId,
      title: hasGift ? `${giftLabel} for ${name}` : `Note for ${name}`,
      personName: name,
      gift: giftLabel,
      note: text,
      participantIds: [],
      slot: { date: todayISO(), start: "09:00", end: "09:00" },
      bookingRef: reference,
      status: "Confirmed in prototype",
      origin: { kind: "manager-created", label: "Recognition note" },
    });
    sequence.start();
  }

  const ownBox = useRef<HTMLTextAreaElement>(null);
  const nameBox = useRef<HTMLInputElement>(null);
  const [nudge, setNudge] = useState(false);
  // The button always looks ready. If something is missing, it takes the manager to it instead of sending.
  function trySend() {
    if (name.trim().length <= 1) return nameBox.current?.focus();
    if (own.trim().length < OWN_WORDS_MIN) {
      setNudge(true);
      ownBox.current?.focus();
      ownBox.current?.scrollIntoView({ block: "center", behavior: "smooth" });
      return;
    }
    send();
  }
  const first = name.trim().split(/\s+/)[0] || "them";
  // The drafted note in three parts, so the manager's own line can sit inside the postcard.
  const parts = draft(name, giftLabel).split(/\n\s*\n/);
  const signOff = parts.at(-1) ?? "";
  const lines = parts.slice(0, -1);
  const label = hasGift ? `Send note and ${giftLabel}` : "Send note";

  return (
    <section className="space-y-7">
      <div>
        <button type="button" onClick={onBack} className="mb-3 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-indigo-600">
          <ArrowLeft className="size-4" /> Action Center <span className="mx-1 text-slate-300">/</span>
          <span className="text-slate-800 dark:text-slate-200">Recognize someone</span>
        </button>
        <div className="ac-hero rec-hero">
          <div className="ac-hero-glow" aria-hidden />
          <div className="rec-hero-body">
            <div className="ac-hero-eyebrow">Action Center · Recognize someone</div>
            <h2 className="rec-hero-title">
              {name.trim() ? `Thank ${first}.` : "Thank someone."} <i className="ac-hero-accent">In your own words.</i>
            </h2>
            <p className="ac-hero-sub">A short note, with a gift if you like. Nothing is sent until you press send.</p>
          </div>
          {name.trim() && (
            <div className="rec-hero-person">
              <div className="rec-hero-who">
                <div className="rec-hero-name">{name}</div>
                {found.includes(name) && <span className="rec-hero-tag">Found by Discovery</span>}
              </div>
              <div className="rec-hero-badge">{initialsOf(name)}</div>
            </div>
          )}
        </div>
      </div>

      {ref ? (
        <div className="ac-card mx-auto max-w-2xl p-6">
          <BookingSteps steps={steps} done={sequence.done} />
          {sequence.finished && (
            <div className="mt-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-900 dark:border-emerald-500/20 dark:bg-emerald-500/10 dark:text-emerald-200" role="status">
              <div className="flex items-center gap-2 font-display text-lg font-semibold">
                <CheckCircle2 className="size-5" />
                {hasGift ? `${giftLabel} for ${name}` : `Note for ${name}`}
              </div>
              <p className="mt-1">
                Reference <span className="font-mono">{ref}</span>
              </p>
              <div className="mt-4 flex gap-2">
                <Button variant="primary" onClick={() => onDone(`Recognition for ${name} sent. Reference ${ref}.`)}>
                  Done
                </Button>
                <Button variant="ghost" onClick={() => { setRef(null); setOwn(""); setNudge(false); }}>
                  Recognize someone else
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-7 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)]">
          <div className="ac-card space-y-7 p-6 sm:p-7">
            <div>
              <h3 className="flex items-baseline gap-3 font-display text-2xl font-semibold tracking-tight">
                <span className="font-normal italic text-[#A9B08F]">01</span>Who
              </h3>
              <label className="mt-3 flex items-center gap-3 rounded-2xl border border-[#E4E7DA] bg-[#FCFCFA] p-3 focus-within:border-indigo-400 dark:border-slate-700 dark:bg-slate-950">
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[#E6F1F2] text-sm font-semibold text-[#2F6A73]">{initialsOf(name)}</span>
                <input
                  ref={nameBox}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  list="recognize-people"
                  placeholder="Type or pick a name"
                  aria-label="Who"
                  className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold outline-none placeholder:font-normal placeholder:text-slate-400"
                />
              </label>
              <datalist id="recognize-people">
                {suggestions.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
              {found.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {found.map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setName(n)}
                      className={clsx(
                        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 transition",
                        n === name ? "bg-[#E6F1F2] text-[#2F6A73] ring-[#7FC0CA]" : "text-slate-600 ring-slate-200 hover:bg-slate-50 dark:text-slate-300 dark:ring-slate-700",
                      )}
                    >
                      <span className="size-2 rounded-full bg-[#4F9AA6]" />
                      {n} · found by Discovery
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h3 className="flex items-baseline gap-3 font-display text-2xl font-semibold tracking-tight">
                <span className="font-normal italic text-[#A9B08F]">02</span>Add a gift
              </h3>
              <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {GIFTS.map((g) => {
                  const look = GIFT_LOOK[g.id];
                  const on = g.id === giftId;
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => setGiftId(g.id)}
                      aria-pressed={on}
                      className={clsx("rec-gift relative rounded-2xl p-3.5 text-left transition", on && "rec-gift-on")}
                      style={{ "--c": look.color } as React.CSSProperties}
                    >
                      {on && (
                        <span className="absolute right-2.5 top-2.5 grid size-5 place-items-center rounded-full text-white" style={{ background: look.color }}>
                          <Check className="size-3" strokeWidth={3} />
                        </span>
                      )}
                      <span className="grid size-9 place-items-center rounded-xl" style={{ background: `color-mix(in srgb, ${look.color} 14%, transparent)`, color: look.color }}>
                        <look.icon className="size-[18px]" />
                      </span>
                      <span className={clsx("mt-2.5 block font-display font-semibold", g.amount ? "text-[22px]" : "text-[17px]")}>{g.title}</span>
                      <span className="block text-xs text-slate-500">{g.line}</span>
                    </button>
                  );
                })}
              </div>
              {gift.amount > 0 && (
                <label className="mt-5 block">
                  <span className="text-[11.5px] font-semibold uppercase tracking-[0.12em] text-slate-500">Type</span>
                  <select
                    value={kind}
                    onChange={(e) => setKind(e.target.value as (typeof KINDS)[number])}
                    className="mt-2 w-full rounded-2xl border border-[#E4E7DA] bg-white px-4 py-3 text-[15px] font-medium dark:border-slate-700 dark:bg-slate-950"
                  >
                    {KINDS.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </div>

          <div>
            <div className="ac-card overflow-hidden">
              <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#ECEEE4] px-6 py-4 dark:border-slate-800">
                <h3 className="flex items-baseline gap-3 font-display text-2xl font-semibold tracking-tight">
                  <span className="font-normal italic text-[#A9B08F]">03</span>The note
                </h3>
                <span className="text-[13px] text-slate-500">Echo wrote the start · you finish it</span>
              </div>
              <div className="rec-postcard grid sm:grid-cols-[minmax(0,1fr)_190px]">
                <div className="rec-postcard-text px-6 py-6 sm:px-8">
                  {lines.map((l, i) => (
                    <p key={i} className="mb-4 font-display text-[18px] italic leading-relaxed text-slate-700 dark:text-slate-200">
                      {l}
                    </p>
                  ))}
                  <div className={clsx("rec-own", nudge && own.trim().length < OWN_WORDS_MIN && "rec-own-nudge")}>
                    <label htmlFor="recognize-own-words" className="flex items-center gap-1.5 text-[13px] font-semibold text-[#8A5A14] dark:text-amber-200">
                      <PenLine className="size-3.5" /> Your line · required
                    </label>
                    <textarea
                      ref={ownBox}
                      id="recognize-own-words"
                      value={own}
                      onChange={(e) => setOwn(e.target.value)}
                      rows={2}
                      placeholder="e.g. Your checklist saved us a week of back-and-forth before the release."
                      className="mt-1.5 w-full resize-y bg-transparent font-display text-[17px] italic leading-relaxed text-slate-800 outline-none placeholder:text-[#B4A27E] dark:text-slate-100"
                    />
                    <p className="text-[12.5px] text-[#9A7A44] dark:text-amber-200/70">
                      {nudge && own.trim().length < OWN_WORDS_MIN ? "Add a few words here, then press send." : "Thanks only means something when it's yours: what this help meant to you or the team."}
                    </p>
                  </div>
                  <p className="mt-4 font-display text-[18px] italic text-slate-700 dark:text-slate-200">{signOff}</p>
                </div>
                <div className="hidden flex-col items-center px-5 py-6 sm:flex">
                  <div className="rec-stamp" style={{ "--c": GIFT_LOOK[giftId].color } as React.CSSProperties}>
                    <svg width="44" height="50" viewBox="-23 -26 46 52" aria-hidden>
                      <polygon points="0,-22 19,-11 19,11 0,22 -19,11 -19,-11" fill={GIFT_LOOK[giftId].color} />
                      <polygon points="0,-10 8.7,-5 8.7,5 0,10 -8.7,5 -8.7,-5" fill="#fff" opacity=".7" />
                    </svg>
                    <span className="mt-0.5 font-display text-lg font-semibold" style={{ color: GIFT_LOOK[giftId].color }}>{gift.stamp}</span>
                  </div>
                  <svg width="140" height="40" viewBox="0 0 140 40" className="mt-3" aria-hidden>
                    <path d="M0 10 q17 -8 35 0 t35 0 t35 0 t35 0 M0 22 q17 -8 35 0 t35 0 t35 0 t35 0 M0 34 q17 -8 35 0 t35 0 t35 0 t35 0" stroke={GIFT_LOOK[giftId].color} strokeOpacity=".3" fill="none" strokeWidth="1.5" />
                  </svg>
                  <dl className="mt-auto w-full space-y-1 border-t border-[#EBD3DA] pt-3 text-[13px] dark:border-slate-700">
                    <div className="flex justify-between gap-2"><dt className="text-slate-400">To</dt><dd className="truncate font-semibold">{name || "—"}</dd></div>
                    <div className="flex justify-between gap-2"><dt className="text-slate-400">Gift</dt><dd className="truncate font-semibold" style={{ color: GIFT_LOOK[giftId].color }}>{hasGift ? (isWish ? "Wish list" : `$${gift.amount}`) : "Note only"}</dd></div>
                  </dl>
                </div>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap items-center gap-4">
              <button type="button" onClick={trySend} className="rec-send" style={{ "--c": hasGift ? GIFT_LOOK[giftId].color : ROSE } as React.CSSProperties}>
                {hasGift ? <Gift className="size-[18px]" /> : <Send className="size-[18px]" />}
                {label}
              </button>
              {!ready && (
                <span className="text-sm font-medium text-[#A8741C]">{name.trim().length <= 1 ? "Pick who to thank first" : "Add your line, then send"}</span>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

import { CalendarCheck, Check, CheckCircle2, DoorOpen, Mail, PenLine, Sparkles, Utensils } from 'lucide-react'
import type React from 'react'
import { useMemo, useState } from 'react'
import type { AnswerAction, Example } from '../lib/api'
import type { ActionOrigin, EchoAction, MeetingPurpose, MeetingRecord, Participant, SchedulerPrefill, TimeSlot } from './actionTypes'
import { DiscoveryDecision } from './DiscoverySection'
import { DraftNoteDialog, OWN_WORDS_MIN, OwnWords, SendButtons, withOwnWords } from './Brief'
import { agendaFor } from './MeetingScheduler'
import { ROOMS } from './mockActionData'
import { formatDate, formatTime, isRoomFree, overlaps, suggestedSlots, weekDates } from './schedulingUtils'
import { mailtoUrl } from './PartnerActions'
import { ACTION_META, type AnswerPlan } from './visual'
import { ActionHero, DoneDots, HeroButton, SectionTitle, colorVar, teamPalette } from './actionLook'
import { useEscape } from './motion'

const PURPOSE: Record<AnswerAction['kind'], MeetingPurpose> = {
  recognize: 'Recognition discussion',
  one_to_one: 'Recognition discussion',
  partner: 'Cross-team coordination',
  handoff: 'Cross-team coordination',
  plan: 'Workload check-in',
  goal: 'General team meeting',
  team_event: 'Team engagement',
  room: 'Team engagement',
  email: 'Team engagement',
}

export type EventPrefill = { title?: string; invitation?: string; partnerTeam?: string; origin: ActionOrigin }
export type RoomPrefill = { title: string; agenda: string; description: string; origin: ActionOrigin }

const originFor = (plan: AnswerPlan, action: AnswerAction, index: number): ActionOrigin => ({
  kind: 'existing-evidence',
  label: `From your question · ${ACTION_META[action.kind].label}`,
  insightId: `${plan.runId}:${index}`,
})

/** An editable email draft. Echo never sends it: the manager's email app opens with it. */
function EmailDialog({ subject, body, to, onClose, onSent }: { subject: string; body: string; to?: string; onClose: () => void; onSent: () => void }) {
  const [text, setText] = useState(body)
  const [own, setOwn] = useState('')
  useEscape(onClose)
  return (
    <div className="fixed inset-0 z-50 grid place-items-center p-4">
      <div className="absolute inset-0 bg-slate-950/40" onClick={onClose} />
      <div className="slide-in relative max-h-[calc(100%-2rem)] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl dark:bg-slate-900">
        <div className="flex items-center gap-2 text-base font-semibold">
          <Mail className="size-4 text-indigo-500" /> {subject}
        </div>
        <p className="mt-1 text-xs text-slate-500">Edit anything, then send it from your own email. Echo never sends anything.</p>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} className="mt-3 w-full resize-y rounded-xl border border-slate-200 bg-white p-3 text-sm leading-relaxed outline-none focus:border-indigo-400 dark:border-slate-700 dark:bg-slate-950" />
        <OwnWords id="own-words-email" value={own} onChange={setOwn} />
        <div className="mt-3 flex flex-wrap justify-end gap-2">
          <button onClick={onClose} className="rounded-xl px-3.5 py-2 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800">
            Close
          </button>
          <SendButtons ready={own.trim().length >= OWN_WORDS_MIN} text={withOwnWords(text, own)} to={to ?? ''} subject={subject} onSent={onSent} />
        </div>
      </div>
    </div>
  )
}

const initials = (name: string) =>
  name
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)

/** Participant ids for real people. The trailing -pN borrows one of the prototype calendars, so they have realistic busy times. */
export const personId = (managerId: string, employeeId: string) => `${managerId.toLowerCase()}-${employeeId.toLowerCase()}-p${(Number(employeeId.replace(/\D/g, '')) % 12) + 1}`
const partnerId = (managerId: string, team: string) => `${managerId.toLowerCase()}-partner-${team.toLowerCase().replace(/\W+/g, '-')}`

/** The people an answer names (team members and partner-team managers), as scheduler participants. */
export function planParticipants(plan: AnswerPlan, managerId: string, teamName: string): Participant[] {
  const people = new Map<string, Participant>()
  for (const action of plan.actions) {
    if (action.person)
      people.set(personId(managerId, action.person.id), {
        id: personId(managerId, action.person.id),
        name: action.person.name,
        role: 'Your team',
        team: teamName,
        initials: initials(action.person.name),
      })
    const team = action.partner?.team ?? (action.kind === 'partner' || action.kind === 'handoff' ? action.partner_team : undefined)
    if (team) {
      const name = action.partner?.name ?? `${team} manager`
      people.set(partnerId(managerId, team), { id: partnerId(managerId, team), name, role: `Manager · ${team}`, team, initials: initials(name) })
    }
  }
  return [...people.values()]
}

function prefillFor(plan: AnswerPlan, action: AnswerAction, index: number, managerId: string): SchedulerPrefill {
  const ids: string[] = []
  if (action.person) ids.push(personId(managerId, action.person.id))
  const team = action.partner?.team ?? (action.kind === 'partner' || action.kind === 'handoff' ? action.partner_team : undefined)
  if (team) ids.push(partnerId(managerId, team))
  if (action.kind === 'goal') for (const a of plan.actions) if (a.person) ids.push(personId(managerId, a.person.id))
  return {
    title: action.title,
    purpose: PURPOSE[action.kind],
    description: `${action.why}\n\nFrom Echo's answer to: "${plan.question}"`,
    participantIds: [...new Set(ids)],
    origin: originFor(plan, action, index),
  }
}

/** A meeting Echo lined up but hasn't saved: the manager confirms the whole set, or picks each one by hand. */
export type ProposedMeeting = Omit<MeetingRecord, 'id' | 'createdAt'> & { person: string }

// The week the demo calendars cover (the scheduler opens on the same week).
const PLAN_WEEK = '2026-11-16'

/** Lines up each open 1:1 from the answer at the first time everyone is free, in the smallest free room that fits. */
function proposeMeetings(plan: AnswerPlan, managerId: string, actions: EchoAction[], isDone: (index: number) => boolean): ProposedMeeting[] {
  const taken: EchoAction[] = [...actions]
  const out: ProposedMeeting[] = []
  plan.actions.forEach((action, index) => {
    if (!action.person || isDone(index) || !(action.kind === 'recognize' || action.kind === 'one_to_one')) return
    const prefill = prefillFor(plan, action, index, managerId)
    const people = prefill.participantIds ?? []
    for (const slot of suggestedSlots(people, weekDates(PLAN_WEEK), 30, taken, 80)) {
      // The manager is in every one of these meetings, so none may overlap another meeting of theirs.
      if (taken.some((a) => a.status !== 'Cancelled' && overlaps(a.slot, slot))) continue
      const room = ROOMS.filter((r) => r.capacity >= people.length + 1 && isRoomFree(r.id, slot, taken)).sort((a, b) => a.capacity - b.capacity)[0]
      if (!room) continue
      const first = action.person.name.split(' ')[0]
      const purpose = prefill.purpose ?? 'Recognition discussion'
      const meeting: ProposedMeeting = {
        kind: 'meeting',
        managerId,
        person: action.person.name,
        title: action.title,
        purpose,
        description: prefill.description ?? action.why,
        participantIds: people,
        slot,
        duration: 30,
        location: { type: 'room', roomId: room.id, label: room.name },
        agenda: agendaFor(purpose, action.title, prefill.description ?? action.why, first),
        status: 'Planned',
        origin: prefill.origin!,
      }
      out.push(meeting)
      // Later proposals must not land on the same time or room.
      taken.push({ ...meeting, id: `proposal-${index}`, createdAt: '' })
      break
    }
  })
  return out
}

const when = (slot: TimeSlot) => `${formatDate(slot.date)}, ${formatTime(slot.start)}`

/** "Do it for me": the list Echo lined up, saved only when the manager agrees. Opened from the hero button. */
function DoItForMe({ proposals, onConfirm, onClose }: { proposals: ProposedMeeting[]; onConfirm: (meetings: ProposedMeeting[]) => void; onClose: () => void }) {
  return (
    <div className="ac-card slide-in mt-5 p-5 sm:p-6">
      <h3 className="flex items-center gap-2 font-display text-xl font-semibold">
        <Sparkles className="size-5 text-[#C58E45]" /> Here's what Echo lined up. Agree?
      </h3>
      <ul className="mt-4 divide-y divide-[#ECEEE4] rounded-2xl border border-[#ECEEE4] dark:divide-slate-800 dark:border-slate-800">
        {proposals.map((m) => (
          <li key={m.origin.insightId} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-3 text-sm">
            <CalendarCheck className="size-4 shrink-0 text-indigo-600 dark:text-indigo-300" />
            <span className="min-w-0 flex-1 font-medium">1:1 with {m.person}</span>
            <span className="text-slate-600 dark:text-slate-300">{when(m.slot)}</span>
            <span className="text-xs text-slate-500">{m.location.label}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-slate-500">Each one gets a room and an agenda written from the answer.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <button onClick={() => onConfirm(proposals)} className="ac-btn">
          <Check className="size-4" /> Yes, save {proposals.length === 1 ? 'it' : 'all'}
        </button>
        <button onClick={onClose} className="ac-ghost">
          No, I'll pick each one
        </button>
      </div>
    </div>
  )
}

const KIND_COLOR: Partial<Record<AnswerAction['kind'], string>> = {
  partner: '#6E5FB0',
  handoff: '#6E5FB0',
  plan: '#3E7F8A',
  goal: '#3E7F8A',
  team_event: '#C58E45',
  room: '#7B934B',
  email: '#6A84AA',
}

/** "Helped Talent Development: the briefing…" → the team and what they did. */
function helpedFrom(why: string): { team?: string; what: string } {
  const m = why.match(/^Helped ([^:]{2,60}):\s*(.+)$/s)
  return m ? { team: m[1].trim(), what: m[2].trim() } : { what: why }
}

/** The first count in a sentence ("Praise for 21 pieces…", "2,002 hours went…"), shown large on the card. */
function statFrom(why: string): { value: string; label: string; count: number } | null {
  const m = why.match(/(\d[\d,]*)\s+(hours?|pieces?|people|weeks?|teams?)\b/i)
  if (!m) return null
  const count = Number(m[1].replace(/,/g, ''))
  const unit = m[2].toLowerCase()
  return unit.startsWith('hour') ? { value: `${m[1]} h`, label: 'hours', count } : { value: m[1], label: unit, count }
}

const firstName = (name: string) => name.split(' ')[0]

/** A ring of small dotted circles, one per missed piece of praise (up to 40). */
function MissedRing({ count, color }: { count: number; color: string }) {
  const n = Math.min(count, 40)
  return (
    <svg width="190" height="190" viewBox="-95 -95 190 190" aria-hidden>
      {Array.from({ length: n }, (_, j) => {
        const a = (j / n) * Math.PI * 2 - Math.PI / 2
        return (
          <g key={j}>
            <path d={`M0 0 L${Math.cos(a) * 70} ${Math.sin(a) * 70}`} stroke={color} strokeOpacity=".15" />
            <circle cx={Math.cos(a) * 76} cy={Math.sin(a) * 76} r={n > 28 ? 4 : 5.5} className="fill-white dark:fill-slate-900" stroke={color} strokeWidth="2" strokeDasharray="3 2.4" />
          </g>
        )
      })}
      <circle r="42" className="fill-white dark:fill-slate-900" stroke={color} strokeOpacity=".25" />
      <text y="12" textAnchor="middle" fontFamily="Fraunces, serif" fontWeight="600" fontSize="36" fill="#C0532F">
        {count}
      </text>
    </svg>
  )
}

/** The Action Center's plan for one answer: a hero, the people to thank as postcards, and the other steps as wide cards. */
export default function AnswerPlanSection({
  plan,
  managerId,
  teamName,
  actions,
  onSchedule,
  onEvent,
  onRoom,
  onConfirmAll,
}: {
  plan: AnswerPlan
  managerId: string
  /** The manager's own team, in the middle of the hero map. */
  teamName: string
  actions: EchoAction[]
  onSchedule: (prefill: SchedulerPrefill) => void
  onEvent: (prefill: EventPrefill) => void
  onRoom: (prefill: RoomPrefill) => void
  /** Saves the meetings Echo lined up, once the manager agrees. */
  onConfirmAll: (meetings: ProposedMeeting[]) => void
}) {
  const [draft, setDraft] = useState<Example | null>(null)
  const [mail, setMail] = useState<number | null>(null)
  const [lineUp, setLineUp] = useState(false)
  // Emails opened are remembered in this browser, since nothing is saved for them in the Action Center.
  const mailedKey = `echo-mailed-${plan.runId}`
  const [mailed, setMailed] = useState<number[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(mailedKey) ?? '[]')
    } catch {
      return []
    }
  })
  const markMailed = (index: number) => {
    const next = [...new Set([...mailed, index])]
    setMailed(next)
    try {
      localStorage.setItem(mailedKey, JSON.stringify(next))
    } catch {
      /* storage unavailable: the tick lasts for this visit */
    }
  }
  const scheduled = (index: number) => actions.find((a) => a.origin.insightId === `${plan.runId}:${index}` && a.status !== 'Cancelled')
  const done = plan.actions.filter((_, i) => scheduled(i) || mailed.includes(i)).length
  const mailAction = mail !== null ? plan.actions[mail] : null
  const proposals = useMemo(
    () => proposeMeetings(plan, managerId, actions, (i) => !!scheduled(i)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [plan, managerId, actions],
  )

  // Each action with the team it touches and what was done, so cards and the hero map agree on colours.
  const rows = plan.actions.map((action, index) => {
    const example = action.example_id ? plan.examples.find((e) => e.contribution_id === action.example_id) : undefined
    const helped = helpedFrom(action.why)
    const team = example?.team_helped ?? helped.team ?? action.partner?.team ?? action.partner_team ?? undefined
    return { action, index, example, team, what: example?.outcome ?? helped.what }
  })
  const color = teamPalette(rows.map((r) => r.team))
  const teams = [...new Set(rows.map((r) => r.team).filter((t): t is string => !!t && t !== teamName))]
  const people = rows.filter((r) => r.action.person && (r.action.kind === 'recognize' || r.action.kind === 'one_to_one'))
  const others = rows.filter((r) => !people.includes(r))
  const recognizing = people.some((r) => r.action.kind === 'recognize')

  const primary = ({ action, index }: (typeof rows)[number], c?: string) => {
    const style = c ? colorVar(c) : undefined
    const btn = c ? ({ '--btn': c } as React.CSSProperties) : undefined
    const saved = scheduled(index)
    if (saved)
      return (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3.5 py-2 text-[13px] font-semibold text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200">
          <CheckCircle2 className="size-4" /> Planned for {saved.slot.date} · {saved.slot.start}
        </span>
      )
    if (action.kind === 'email')
      return (
        <button onClick={() => setMail(index)} className="ac-btn" style={{ ...style, ...btn }}>
          {mailed.includes(index) ? <CheckCircle2 className="size-4" /> : <Mail className="size-4" />} {mailed.includes(index) ? 'Opened in email · draft again' : 'Draft email'}
        </button>
      )
    if (action.kind === 'team_event')
      return (
        <button onClick={() => onEvent({ title: action.event?.title, invitation: action.event?.invitation, origin: originFor(plan, action, index) })} className="ac-btn" style={btn}>
          <Utensils className="size-4" /> Plan the lunch
        </button>
      )
    if (action.kind === 'room')
      return (
        <button
          onClick={() =>
            onRoom({
              title: action.room?.title ?? action.title,
              agenda: action.room?.agenda ?? action.why,
              description: `${action.why}\n\nFrom Echo's answer to: "${plan.question}"`,
              origin: originFor(plan, action, index),
            })
          }
          className="ac-btn"
          style={btn}
        >
          <DoorOpen className="size-4" /> Find a room
        </button>
      )
    return (
      <button onClick={() => onSchedule(prefillFor(plan, action, index, managerId))} className="ac-btn" style={btn}>
        <CalendarCheck className="size-4" />{' '}
        {action.kind === 'recognize' || action.kind === 'one_to_one' ? 'Schedule 1:1' : action.kind === 'plan' || action.kind === 'goal' ? 'Schedule session' : 'Schedule meeting'}
      </button>
    )
  }
  const extras = ({ action, example }: (typeof rows)[number]) => (
    <>
      {example && (
        <button onClick={() => setDraft(example)} className="ac-ghost">
          <PenLine className="size-4" /> Draft note
        </button>
      )}
      {action.partner?.email && (
        <a href={mailtoUrl(action.partner.email, action.title, `${action.why}\n\n`)} className="ac-ghost">
          <Mail className="size-4" /> Email {action.partner?.name?.split(' ')[0]}
        </a>
      )}
    </>
  )
  const status = (index: number) => (
    <span className={`text-[12.5px] font-medium ${scheduled(index) || mailed.includes(index) ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-400'}`}>
      {scheduled(index) || mailed.includes(index) ? 'Planned' : 'Not planned'}
    </span>
  )

  return (
    <section>
      <ActionHero
        eyebrow="Action Center · Plan for your question"
        title={
          recognizing ? (
            <>
              Give credit
              <br />
              where it's <i className="ac-hero-accent">due.</i>
            </>
          ) : (
            <>
              Your plan,
              <br />
              <i className="ac-hero-accent">ready to go.</i>
            </>
          )
        }
        headline={plan.headline}
        home={teamName}
        teams={teams}
        color={color}
      >
        {proposals.length > 0 && (
          <HeroButton onClick={() => setLineUp((v) => !v)}>
            Do it for me — line up {proposals.length === 1 ? 'the 1:1' : `all ${proposals.length} one-to-ones`}
          </HeroButton>
        )}
        <DoneDots done={done} total={plan.actions.length} />
      </ActionHero>

      {lineUp && proposals.length > 0 && <DoItForMe key={proposals.map((p) => p.origin.insightId).join()} proposals={proposals} onConfirm={(m) => { onConfirmAll(m); setLineUp(false) }} onClose={() => setLineUp(false)} />}

      {people.length > 0 && (
        <>
          <SectionTitle n="01" title={recognizing ? 'People to thank' : 'People to talk to'} note={recognizing ? 'Their help reached other teams, but the thanks never came back' : 'One-to-ones Echo suggests from your answer'} />
          <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
            {people.map((row) => {
              const { action, index, team, what } = row
              const c = color(team)
              const name = action.person!.name
              return (
                <article key={action.title + index} className="ac-card flex flex-col" style={colorVar(c)}>
                  <div className="ac-post-top relative h-40 rounded-t-[26px]">
                    <svg className="absolute right-0 top-0 h-28 w-1/2" viewBox="0 0 220 110" preserveAspectRatio="none" aria-hidden>
                      {[0, 1, 2, 3].map((j) => (
                        <path key={j} d={`M0 ${30 + j * 14} q25 -10 50 0 t50 0 t50 0 t50 0`} stroke={c} strokeOpacity=".22" strokeWidth="1.5" fill="none" />
                      ))}
                    </svg>
                    <div className="absolute right-5 top-5 grid h-[92px] w-20 rotate-[4deg] place-items-center rounded-md bg-white shadow-[0_6px_16px_-8px_rgba(0,0,0,.25)] outline-2 outline-dashed -outline-offset-[7px] dark:bg-slate-800" style={{ outlineColor: `color-mix(in srgb, ${c} 40%, transparent)` }}>
                      <svg width="42" height="48" viewBox="-23 -26 46 52" aria-hidden>
                        <polygon points="0,-22 19,-11 19,11 0,22 -19,11 -19,-11" fill={c} />
                        <polygon points="0,-10 8.7,-5 8.7,5 0,10 -8.7,5 -8.7,-5" fill="#fff" opacity=".7" />
                      </svg>
                    </div>
                    <div
                      className="absolute -bottom-10 left-6 grid size-[88px] place-items-center rounded-full border-4 border-white font-display text-[30px] font-semibold dark:border-slate-900"
                      style={{ background: `radial-gradient(circle at 35% 30%, #fff, color-mix(in srgb, ${c} 22%, white) 70%)`, color: `color-mix(in srgb, ${c} 70%, black)`, boxShadow: `0 0 0 2px color-mix(in srgb, ${c} 35%, transparent), 0 14px 28px -12px ${c}` }}
                    >
                      {initials(name)}
                    </div>
                  </div>
                  <div className="flex flex-1 flex-col px-6 pb-6 pt-14">
                    <div className="flex items-baseline justify-between gap-3">
                      <h3 className="font-display text-[26px] font-semibold tracking-tight">
                        {action.kind === 'recognize' ? `Thank ${firstName(name)}` : `1:1 with ${firstName(name)}`}
                      </h3>
                      {status(index)}
                    </div>
                    {team && (
                      <div className="mt-1.5 inline-flex items-center gap-2 text-[13px] font-semibold" style={{ color: c }}>
                        <span className="text-[#A9B08F]">helped</span>
                        <span className="size-2 rounded-full" style={{ background: c }} />
                        {team}
                      </div>
                    )}
                    <p className="ac-quote mt-4 line-clamp-4 rounded-r-xl px-4 py-3 font-display text-[16px] italic leading-relaxed text-slate-700 dark:text-slate-200">“{what}”</p>
                    <div className="mt-auto flex flex-wrap gap-2 pt-5">
                      {primary(row)}
                      {extras(row)}
                    </div>
                    {action.discovery_action_id && <DiscoveryDecision managerId={managerId} runId={plan.runId} sourceActionId={action.discovery_action_id} />}
                  </div>
                </article>
              )
            })}
          </div>
        </>
      )}

      {others.length > 0 && (
        <>
          <SectionTitle n={people.length ? '02' : '01'} title="Bridges to build" note="Fix the gaps so it doesn't happen again" />
          <div className="grid gap-6 lg:grid-cols-2">
            {others.map((row) => {
              const { action, index } = row
              const c = KIND_COLOR[action.kind] ?? color(row.team)
              const stat = statFrom(action.why)
              const ring = stat && stat.label.startsWith('piece') && (action.kind === 'partner' || action.kind === 'handoff')
              return (
                <article key={action.title + index} className="ac-card ac-wash flex flex-col p-6 sm:p-7" style={colorVar(c)}>
                  <div className="flex gap-5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-3">
                        <span className="text-[11.5px] font-semibold uppercase tracking-[0.14em]" style={{ color: c }}>
                          {ACTION_META[action.kind].label}
                        </span>
                        {status(index)}
                      </div>
                      <h3 className="mt-2.5 font-display text-[25px] font-semibold leading-tight tracking-tight">{action.title}</h3>
                      <p className="mt-2.5 line-clamp-3 text-[15px] leading-relaxed text-slate-600 dark:text-slate-300">{action.why}</p>
                    </div>
                    {stat && !ring && (
                      <div className="shrink-0 text-right">
                        <div className="font-display text-[42px] font-semibold leading-none" style={{ color: c }}>{stat.value}</div>
                        <div className="mt-1 text-xs font-medium text-slate-500">{stat.label === 'hours' ? 'to other teams' : stat.label}</div>
                      </div>
                    )}
                    {ring && (
                      <div className="hidden shrink-0 flex-col items-center sm:flex">
                        <MissedRing count={stat.count} color={c} />
                        <div className="-mt-1 text-xs font-medium text-slate-500">pieces of praise missed</div>
                      </div>
                    )}
                  </div>
                  <div className="mt-auto flex flex-wrap gap-2 pt-5">
                    {primary(row, c)}
                    {extras(row)}
                  </div>
                  {action.discovery_action_id && <DiscoveryDecision managerId={managerId} runId={plan.runId} sourceActionId={action.discovery_action_id} />}
                </article>
              )
            })}
          </div>
        </>
      )}
      {draft && <DraftNoteDialog example={draft} onClose={() => setDraft(null)} />}
      {mailAction && mail !== null && (
        <EmailDialog
          subject={mailAction.email?.subject ?? mailAction.title}
          body={mailAction.email?.body ?? `${mailAction.why}\n\n`}
          to={mailAction.email?.to ?? mailAction.partner?.email ?? undefined}
          onClose={() => setMail(null)}
          onSent={() => markMailed(mail)}
        />
      )}
    </section>
  )
}

import clsx from 'clsx'
import { ArrowRight, Radar } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DiscoveryFinding, GapItem, Manager, Partner, Visibility } from '../lib/api'
import Avatar from './Avatar'
import { CountUp } from './motion'
import { createOffice, PARTNER_SLOTS, ROOM_SLOTS, type OfficeEngine, type OfficeRoom } from './office3d'
import { ASSUMED_HOURLY_COST, dollars } from './visual'

/** The app's pastel agent colours, one per partner team on the floor. */
const PARTNER_COLORS = ['#C76F82', '#6A84AA', '#8676C1', '#7B934B', '#C58E45', '#4F9AA6']
const SHARED_ROOMS: [string, string][] = [['Meeting room', '#9AAB78'], ['Focus room', '#A99A7A'], ['Quiet room', '#C9876A'], ['Project room', '#8F9A83']]

type Ping = { state: 'idle' | 'sweeping' | 'done' | 'error'; question?: string | null; findings: DiscoveryFinding[] }
type Helper = { name: string; did: string[]; found: boolean }

/** Who on the team helped a partner team and what they did: the recognition list plus anything a Ping found. */
function helpersFor(team: string, gaps: GapItem[], findings: DiscoveryFinding[]): Helper[] {
  const byName = new Map<string, Helper>()
  for (const g of gaps) {
    if (g.team_helped !== team || !g.name) continue
    const h = byName.get(g.name) ?? { name: g.name, did: [], found: false }
    if (g.outcome && h.did.length < 2 && !h.did.includes(g.outcome)) h.did.push(g.outcome)
    byName.set(g.name, h)
  }
  for (const f of findings) {
    if (f.beneficiary_team !== team) continue
    const name = f.employee_names.join(' & ')
    const h = byName.get(name) ?? { name, did: [], found: true }
    h.found = true
    if (f.work_summary && h.did.length < 2 && !h.did.includes(f.work_summary)) h.did.unshift(f.work_summary)
    byName.set(name, h)
  }
  return [...byName.values()].slice(0, 3)
}

const short = (s: string, n = 96) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)

/**
 * Home's first view: the team's office floor in 3D. The manager's team sits in the olive room; each team it helped has
 * a room of its own, joined by threads (green: help given; terracotta: praise from that team that never reached the
 * manager). Hover or tap a room to see who helped there and what they did.
 */
export default function OfficeHome({
  manager,
  v,
  quarter,
  partners,
  gaps,
  ping,
  onPing,
  picked,
  onPick,
  onAsk,
  onGaps,
  title,
  subtitle,
  overWeeks,
  ofWeeks,
}: {
  manager: Manager
  v: Visibility
  quarter: string | null
  partners: Partner[] | null
  gaps: GapItem[]
  ping: Ping
  onPing: () => void
  picked: DiscoveryFinding | null
  onPick: (f: DiscoveryFinding) => void
  onAsk: (question: string) => void
  onGaps: () => void
  title: string
  subtitle: string
  overWeeks?: string
  ofWeeks?: string
}) {
  const unnoticed = v.No_Praise + v.Praise_Not_Passed_On
  const top = useMemo(() => [...(partners ?? [])].filter((p) => p.Contributions > 0).sort((a, b) => b.Contributions - a.Contributions).slice(0, PARTNER_SLOTS), [partners])
  const more = Math.max(0, (partners ?? []).filter((p) => p.Contributions > 0).length - top.length)
  // Eleven rooms: six partner teams (or team spaces when there are fewer), the manager's team, then shared rooms.
  const rooms = useMemo<OfficeRoom[]>(() => {
    const list: OfficeRoom[] = []
    for (let i = 0; i < PARTNER_SLOTS; i++) {
      const p = top[i]
      list.push(p ? { id: `p:${p.Team}`, name: p.Team, kind: 'partner', color: PARTNER_COLORS[i], help: p.Contributions, hidden: p.Praise_Not_Passed_On } : { id: `s:${i}`, name: 'Team space', kind: 'facility', color: '#B3BAA5' })
    }
    list.push({ id: 'home', name: manager.Primary_Team, kind: 'home', color: '#63703C' })
    SHARED_ROOMS.slice(0, ROOM_SLOTS - list.length).forEach(([name, color], i) => list.push({ id: `f:${i}`, name, kind: 'facility', color }))
    return list
  }, [top, manager.Primary_Team])

  const wrap = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const engine = useRef<OfficeEngine | null>(null)
  const badges = useRef<Record<string, HTMLDivElement | null>>({})
  const tags = useRef<Record<string, HTMLDivElement | null>>({})
  const card = useRef<HTMLDivElement>(null)
  const [hover, setHover] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const overCard = useRef(false)
  const leaveTimer = useRef<number | null>(null)

  useEffect(() => {
    const c = canvas.current, w = wrap.current
    if (!c || !w) return
    let e: OfficeEngine
    try {
      e = createOffice(c, rooms, { reducedMotion: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches })
    } catch {
      setFailed(true) // no WebGL: the numbers above still tell the story
      return
    }
    engine.current = e
    const size = () => e.resize(w.clientWidth, w.clientHeight)
    size()
    const ro = new ResizeObserver(size)
    ro.observe(w)
    // Keep the room labels, helper name tags and the card pinned to the 3D scene as it moves.
    let raf = 0
    const place = () => {
      raf = requestAnimationFrame(place)
      for (const [id, el] of Object.entries(badges.current)) {
        const a = el && e.anchor(id)
        if (el && a) el.style.transform = `translate(${a.x}px, ${a.y}px) translate(-50%, -50%)`
      }
      for (const [id, el] of Object.entries(tags.current)) {
        const a = el && e.anchor(`helper:${id}`)
        if (el && a) el.style.transform = `translate(${a.x}px, ${a.y}px) translate(-50%, -110%)`
      }
      const hv = card.current?.dataset.room
      if (card.current && hv) {
        const a = e.anchor(hv)
        if (a) {
          const wide = w.clientWidth, cw = card.current.offsetWidth, ch = card.current.offsetHeight
          const x = Math.min(wide - cw - 12, Math.max(12, a.x + (a.x < wide / 2 ? 40 : -cw - 40)))
          const y = Math.min(w.clientHeight - ch - 12, Math.max(w.clientHeight > 700 ? 150 : 12, a.y - ch / 2))
          card.current.style.left = `${x}px`
          card.current.style.top = `${y}px`
        }
      }
    }
    raf = requestAnimationFrame(place)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      e.dispose()
      engine.current = null
    }
  }, [rooms])

  // Ping: ripple on the floor, then the rooms Discovery found someone for start to pulse.
  useEffect(() => {
    if (ping.state === 'sweeping') engine.current?.ping()
    engine.current?.setFound(ping.state === 'done' ? ping.findings.map((f) => `p:${f.beneficiary_team}`) : [])
  }, [ping.state, ping.findings])

  const hovered = rooms.find((r) => r.id === hover && r.kind === 'partner') ?? null
  const partner = hovered ? top.find((p) => `p:${p.Team}` === hovered.id) ?? null : null
  const people = useMemo(() => (partner ? helpersFor(partner.Team, gaps, ping.findings) : []), [partner, gaps, ping.findings])
  useEffect(() => {
    engine.current?.setHover(hovered?.id ?? null)
    engine.current?.setHelpers(hovered ? people.map((p) => ({ name: p.name, roomId: hovered.id })) : [])
  }, [hovered, people])

  const pointer = (event: React.PointerEvent) => {
    const e = engine.current, w = wrap.current
    if (!e || !w) return
    const box = w.getBoundingClientRect()
    const id = e.pick(event.clientX - box.left, event.clientY - box.top)
    const room = rooms.find((r) => r.id === id)
    if (room?.kind === 'partner') {
      if (leaveTimer.current) window.clearTimeout(leaveTimer.current)
      setHover(room.id)
    } else if (!overCard.current) leave()
  }
  const leave = () => {
    if (leaveTimer.current) window.clearTimeout(leaveTimer.current)
    leaveTimer.current = window.setTimeout(() => !overCard.current && setHover(null), 260)
  }

  const seen = Math.max(0, v.Cross_Team - unnoticed)
  // Seen = recognized + praised without recognition, so the two numbers on the card add up to it.
  const praisedOnly = Math.max(0, seen - v.Recognized)
  // People on the team who helped other teams, from the recognition list (one row each, most recent help first).
  const helpersList = useMemo(() => {
    const seenNames = new Set<string>()
    return [...gaps].sort((a, b) => a.age_days - b.age_days).filter((g) => g.name && !seenNames.has(g.name) && seenNames.add(g.name)).slice(0, 4)
  }, [gaps])
  const roomOf = (team: string) => rooms.find((r) => r.id === `p:${team}`)
  const panel = 'rounded-[20px] border border-[#e4e7da] bg-white/90 shadow-[0_24px_50px_-26px_rgb(60_70_40/0.45)] backdrop-blur dark:border-slate-700 dark:bg-slate-900/90'
  const eyebrow = 'text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7f8872] dark:text-slate-400'

  return (
    <section
      className="office-home relative overflow-hidden border-b border-[#e4e7da] bg-[radial-gradient(70rem_44rem_at_8%_0%,rgb(168_181_138/0.30),transparent_70%),radial-gradient(60rem_40rem_at_100%_100%,rgb(169_183_198/0.28),transparent_70%)] xl:h-[calc(100vh-4rem)] xl:min-h-[620px] xl:max-h-[960px] dark:border-slate-800"
      aria-label={`Help your team gave other teams${quarter ? ` in ${quarter}` : ''}`}
    >
      {/* greeting, centred over the floor as in the concept */}
      <header className="relative z-10 px-6 pt-5 text-center xl:pointer-events-none xl:absolute xl:inset-x-0 xl:top-0">
        <p className="text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>
        <h1 className="mt-1 font-display text-[26px] font-semibold leading-tight tracking-tight text-slate-900 sm:text-[30px] dark:text-white">{title}</h1>
      </header>

      {/* the floor */}
      <div
        ref={wrap}
        className="relative h-[480px] w-full touch-pan-y select-none sm:h-[600px] xl:absolute xl:inset-0 xl:h-auto"
        onPointerMove={pointer}
        onPointerDown={pointer}
        onPointerLeave={leave}
      >
        {failed ? (
          <div className="grid h-full place-items-center px-6 text-center text-sm text-slate-500">The 3D office needs WebGL, which this browser has turned off. The numbers on this page are the same.</div>
        ) : (
          <canvas ref={canvas} className="absolute inset-0 size-full" aria-hidden />
        )}
        {!failed && rooms.filter((r) => r.kind !== 'facility').map((r) => (
          <div
            key={r.id}
            ref={(el) => { badges.current[r.id] = el }}
            className={clsx('pointer-events-none absolute left-0 top-0 flex flex-col items-center gap-1 transition-opacity duration-300', hovered && hovered.id !== r.id && r.kind !== 'home' && 'opacity-45')}
          >
            <span className="grid size-8 place-items-center rounded-full border-2 border-white font-display text-sm font-semibold text-white shadow-[0_4px_12px_rgb(60_70_40/0.25)]" style={{ background: r.color }}>
              {r.kind === 'home' ? '★' : rooms.indexOf(r) + 1}
            </span>
            <span className={clsx('whitespace-nowrap rounded-lg border px-2 py-0.5 text-[11.5px] font-semibold shadow-sm', r.kind === 'home' ? 'border-[#63703c] bg-[#63703c] text-white' : 'border-[#e2e5d8] bg-white/95 text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100')}>
              {r.kind === 'home' ? `${r.name} · your team` : r.name}
            </span>
          </div>
        ))}
        {hovered && people.map((p) => (
          <div
            key={p.name}
            ref={(el) => { tags.current[p.name] = el }}
            className="pointer-events-none absolute left-0 top-0 whitespace-nowrap rounded-xl border-2 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 shadow-[0_8px_18px_-8px_rgb(60_70_40/0.45)] dark:bg-slate-800 dark:text-white"
            style={{ borderColor: hovered.color }}
          >
            {p.name}
          </div>
        ))}
        {hovered && partner && (
          <div
            ref={card}
            data-room={hovered.id}
            onPointerEnter={() => { overCard.current = true }}
            onPointerLeave={() => { overCard.current = false; leave() }}
            className="ping-card absolute left-0 top-0 z-20 w-[min(350px,calc(100%-24px))] rounded-2xl border border-[#e2e5d8] bg-white p-4 shadow-[0_24px_50px_-20px_rgb(60_70_40/0.45)] dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="flex items-center gap-2.5">
              <span className="grid size-7 place-items-center rounded-full font-display text-sm font-semibold text-white" style={{ background: hovered.color }}>{rooms.indexOf(hovered) + 1}</span>
              <h3 className="font-display text-lg font-semibold leading-tight text-slate-900 dark:text-white">{partner.Team}</h3>
            </div>
            <p className="mt-1 text-[13px] text-slate-600 dark:text-slate-300">
              {partner.Contributions} pieces of help from your team
              {partner.Praise_Not_Passed_On > 0 && <> · <span className="font-semibold text-[#c0532f]">{partner.Praise_Not_Passed_On} praise never reached you</span></>}
            </p>
            {people.length > 0 ? (
              <>
                <div className="mt-3 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-slate-400">Who helped · what they did</div>
                <ul className="mt-1.5 space-y-2.5">
                  {people.map((p) => (
                    <li key={p.name} className="flex gap-2.5">
                      <Avatar name={p.name} size={32} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-white">
                          {p.name}
                          {p.found && <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-200">Found by Discovery</span>}
                        </div>
                        {p.did.map((d) => (
                          <div key={d} className="mt-0.5 text-[12.5px] leading-snug text-slate-600 dark:text-slate-300">
                            <span style={{ color: hovered.color }}>●</span> {short(d)}
                          </div>
                        ))}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-3 text-[12.5px] text-slate-500">No named examples for this team on Home yet.{partner.Contact_Name ? ` Contact there: ${partner.Contact_Name}.` : ''}</p>
            )}
            <button onClick={() => onAsk(`Who on my team helped ${partner.Team}, and what did they do?`)} className="mt-3 inline-flex items-center gap-1 text-[13px] font-semibold text-indigo-700 hover:underline dark:text-indigo-300">
              Ask Echo about {partner.Team} <ArrowRight className="size-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* left: the numbers */}
      <div className="relative z-10 grid gap-3 px-4 pt-4 sm:grid-cols-2 xl:absolute xl:left-5 xl:top-[96px] xl:flex xl:w-[250px] xl:flex-col xl:gap-2.5 xl:p-0">
        <div className={clsx(panel, 'px-5 py-4')}>
          <div className={clsx(eyebrow, '!text-[#b5532f]')}>Never reached you</div>
          <div className="mt-1 font-display text-[44px] font-semibold leading-none text-[#c0532f]"><CountUp value={unnoticed} /></div>
          <div className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            of {v.Cross_Team} pieces of help{quarter ? ` in ${quarter}` : ''} · <button onClick={onGaps} className="font-medium text-indigo-700 hover:underline dark:text-indigo-300">See who</button>
          </div>
        </div>
        <div className={clsx(panel, 'px-5 py-3')}>
          <div className={clsx(eyebrow, '!text-[#4f7d3a]')}>Seen</div>
          <div className="mt-0.5 font-display text-[28px] font-semibold leading-none text-[#3f6b2e] dark:text-[#b9d39a]"><CountUp value={seen} /></div>
          <div className="mt-1 text-[13px] text-slate-600 dark:text-slate-300">{v.Recognized} recognized · {praisedOnly} praised, not recognized</div>
        </div>
        <div className={clsx(panel, 'px-5 py-3')}>
          <div className={eyebrow}>Hours helping other teams</div>
          <div className="mt-0.5 font-display text-[28px] font-semibold leading-none text-slate-900 dark:text-white"><CountUp value={v.Cross_Team_Hours} /> h</div>
          <div className="mt-1 text-[13px] text-slate-600 dark:text-slate-300">{v.Unnoticed_Hours.toLocaleString()} h unnoticed · ≈ {dollars(v.Unnoticed_Hours)}, a conservative estimate at ${ASSUMED_HOURLY_COST}/h</div>
        </div>
        {overWeeks && (
          <div className={clsx(panel, 'px-5 py-3')}>
            <div className={eyebrow}>Over capacity</div>
            <div className="mt-0.5 font-display text-[28px] font-semibold leading-none text-[#c0532f]">{overWeeks}{ofWeeks && <span>/{ofWeeks}</span>}</div>
            <div className="mt-1 text-[13px] text-slate-600 dark:text-slate-300">weeks this quarter</div>
          </div>
        )}
        <div className={clsx(panel, 'hidden px-5 py-3 xl:block [@media(max-height:940px)]:!hidden')}>
          <div className={eyebrow}>Echo's agents</div>
          <AgentMap />
        </div>
      </div>

      {/* right: who helped, and the floor guide */}
      <div className="relative z-10 grid gap-3 px-4 pt-3 sm:grid-cols-2 xl:absolute xl:right-5 xl:top-[96px] xl:flex xl:w-[290px] xl:flex-col xl:gap-2.5 xl:p-0">
        <div className={clsx(panel, 'px-5 py-4')}>
          <div className={eyebrow}>Who helped other teams</div>
          {helpersList.length ? (
            <ul className="mt-2.5 space-y-1">
              {helpersList.map((g) => {
                const r = roomOf(g.team_helped)
                const on = !!r && hovered?.id === r.id
                return (
                  <li key={g.contribution_id} className={clsx('-mx-2 flex items-center gap-3 rounded-xl px-2 py-1.5 transition-colors', on && 'bg-[#f1f3e9] dark:bg-slate-800')} style={on && r ? { background: `${r.color}26` } : undefined}>
                    <Avatar name={g.name} size={36} />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-semibold text-slate-900 dark:text-white">{g.name}</div>
                      <div className="flex items-center gap-1.5 truncate text-xs text-slate-500">
                        <span>helped</span>
                        {r && <span className="grid size-4 shrink-0 place-items-center rounded-full font-display text-[9px] font-semibold text-white" style={{ background: r.color }}>{rooms.indexOf(r) + 1}</span>}
                        {g.team_helped}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="mt-2 text-[13px] text-slate-500">No one is waiting on the list right now.</p>
          )}
        </div>
        <div className={clsx(panel, 'px-5 py-4')}>
          <div className={eyebrow}>Floor guide · help from {manager.Primary_Team}</div>
          <ul className="mt-2.5 space-y-1">
            {rooms.filter((r) => r.kind !== 'facility').map((r) => {
              const p = top.find((x) => `p:${x.Team}` === r.id)
              const on = hovered?.id === r.id
              return (
                <li key={r.id} className="-mx-2 grid grid-cols-[24px_1fr_auto] items-center gap-2.5 rounded-lg px-2 py-0.5 text-[13.5px] text-slate-700 dark:text-slate-200" style={on ? { background: `${r.color}26` } : undefined}>
                  <span className="grid size-6 place-items-center rounded-full font-display text-xs font-semibold text-white" style={{ background: r.color }}>{r.kind === 'home' ? '★' : rooms.indexOf(r) + 1}</span>
                  <span className={clsx('truncate', r.kind === 'home' && 'font-semibold text-slate-900 dark:text-white')}>{r.kind === 'home' ? `${r.name} · your team` : r.name}</span>
                  {p ? (
                    <span className="tabular-nums"><b className="text-[#4f7d3a]">{p.Contributions}</b>{p.Praise_Not_Passed_On > 0 && <> · <b className="text-[#c0532f]">{p.Praise_Not_Passed_On}</b></>}</span>
                  ) : <span />}
                </li>
              )
            })}
          </ul>
          {more > 0 && <p className="mt-2 text-xs text-slate-400">+ {more} more {more === 1 ? 'team' : 'teams'} · ask Echo for the full list</p>}
        </div>
      </div>

      {/* bottom: Ping and the key */}
      <div className="relative z-10 p-4 xl:absolute xl:bottom-4 xl:left-[285px] xl:right-[325px] xl:p-0">
        <div className={clsx(panel, 'flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3')}>
          <button
            onClick={onPing}
            disabled={ping.state === 'sweeping'}
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-[0_10px_24px_-12px_rgb(65_74_40/0.7)] transition hover:bg-indigo-700 disabled:opacity-70"
          >
            <Radar className={clsx('size-4', ping.state === 'sweeping' && 'animate-spin')} />
            {ping.state === 'sweeping' ? 'Looking…' : ping.state === 'done' ? 'Ping again' : 'Ping for hidden work'}
          </button>
          {ping.state === 'done' && ping.findings.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500">Discovery found</span>
              {ping.findings.map((f) => (
                <button
                  key={f.finding_id}
                  onClick={() => onPick(f)}
                  className={clsx('inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ring-1 transition', picked?.finding_id === f.finding_id ? 'bg-amber-200 text-slate-900 ring-amber-300' : 'bg-white text-slate-700 ring-slate-200 hover:bg-amber-50 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700')}
                >
                  <span className="size-2 rounded-full bg-amber-500" /> {f.employee_names.join(' & ')}
                </button>
              ))}
            </div>
          ) : ping.state === 'done' ? (
            <span className="text-xs text-slate-500">Discovery found no one new this time</span>
          ) : ping.state === 'error' ? (
            <span className="text-xs text-slate-500">That did not come back. Try again.</span>
          ) : (
            <>
              <span className="inline-flex items-center gap-2 text-[13px] text-slate-600 dark:text-slate-300"><i className="h-1 w-6 rounded-full bg-[#3f7a2e]" /> Help your team gave</span>
              <span className="inline-flex items-center gap-2 text-[13px] text-slate-600 dark:text-slate-300"><i className="h-1 w-6 rounded-full bg-[#d0603c]" /> Praise that never reached you</span>
            </>
          )}
          <span className="ml-auto hidden text-xs text-slate-400 min-[1700px]:inline">Hover or tap a team · line thickness = pieces of help</span>
        </div>
      </div>
    </section>
  )
}

/** The six agents as the E of the logo: spine Discovery · Orchestrator · Verifier, arms Data Builder · Text Builder · Visualizer. */
function AgentMap() {
  const hex = (x: number, y: number, r: number) => Array.from({ length: 6 }, (_, k) => { const t = (k / 6) * Math.PI * 2 + Math.PI / 6; return `${(x + Math.cos(t) * r).toFixed(1)},${(y + Math.sin(t) * r).toFixed(1)}` }).join(' ')
  const agents: [string, string, number, number, boolean][] = [
    ['Discovery', '#4F9AA6', 70, 40, true], ['Orchestrator', '#6A84AA', 70, 120, true], ['Verifier', '#8676C1', 70, 200, true],
    ['Data Builder', '#C76F82', 250, 40, false], ['Text Builder', '#C58E45', 200, 120, false], ['Visualizer', '#7B934B', 250, 200, false],
  ]
  return (
    <svg viewBox="-84 0 494 240" className="mt-2 w-full" role="img" aria-label="Echo's six agents">
      <path d="M70 40V200M70 40H250M70 120H200M70 200H250" stroke="#D5DACB" strokeWidth="7" strokeLinecap="round" fill="none" />
      {agents.map(([n, c, x, y, spine]) => (
        <g key={n}>
          <polygon points={hex(x, y, spine ? 30 : 22)} fill="#fff" stroke={c} strokeWidth="3" />
          <text x={spine ? x - 40 : x + 30} y={y + 5} textAnchor={spine ? 'end' : 'start'} fontSize="16" fontWeight="500" fill={c}>{n}</text>
        </g>
      ))}
    </svg>
  )
}

import { ArrowRight, Sparkles, type LucideIcon } from 'lucide-react'
import type { CSSProperties, ReactNode } from 'react'

/** Partner-team colours, the same pastels the office floor uses. */
export const TEAM_COLORS = ['#C76F82', '#6A84AA', '#C58E45', '#8676C1', '#4F9AA6', '#7B934B']

/** One colour per team, in the order teams first appear. */
export function teamPalette(teams: (string | null | undefined)[]) {
  const map = new Map<string, string>()
  for (const t of teams) if (t && !map.has(t)) map.set(t, TEAM_COLORS[map.size % TEAM_COLORS.length])
  return (team?: string | null) => (team ? map.get(team) ?? '#7B934B' : '#7B934B')
}

export const colorVar = (c: string) => ({ '--c': c }) as CSSProperties

/** A big number at the start of a headline ("125 of 174 pieces…") is pulled out and shown large. */
export function splitHeadline(text: string): { big: string; rest: string } | null {
  const m = text.match(/^\s*([\d][\d,.]*%?)\s+(.+)$/)
  return m ? { big: m[1], rest: m[2] } : null
}

/** Your team in the middle, the teams in this plan around it, joined by thin threads. */
export function Constellation({ home, teams, color }: { home: string; teams: string[]; color: (t: string) => string }) {
  const W = 760
  const H = 400
  const cx = 380
  const cy = 196
  const list = teams.slice(0, 6)
  const spots = [
    [570, 74],
    [612, 230],
    [560, 350],
    [200, 350],
    [160, 120],
    [380, 360],
  ]
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" aria-hidden>
      <defs>
        <radialGradient id="ac-glow">
          <stop offset="0" stopColor="#F0D9A2" stopOpacity=".55" />
          <stop offset="1" stopColor="#F0D9A2" stopOpacity="0" />
        </radialGradient>
        {list.map((t, i) => (
          <radialGradient key={t} id={`ac-h${i}`}>
            <stop offset="0" stopColor={color(t)} stopOpacity=".7" />
            <stop offset="1" stopColor={color(t)} stopOpacity="0" />
          </radialGradient>
        ))}
      </defs>
      {[70, 130, 200].map((r, i) => (
        <circle key={r} cx={cx} cy={cy} r={r} fill="none" stroke="#C9D4A8" strokeOpacity={0.22 - i * 0.06} />
      ))}
      {Array.from({ length: 60 }, (_, i) => (
        <circle key={i} cx={(i * 97) % W} cy={(i * 53) % H} r={(i % 3) * 0.5 + 0.6} fill="#F7F3E8" opacity={0.08 + (i % 5) * 0.04} />
      ))}
      {list.map((t, i) => {
        const [x, y] = spots[i]
        const c = color(t)
        const light = `color-mix(in srgb, ${c} 60%, white)`
        const mx = (cx + x) / 2 + (i % 2 ? 40 : -40)
        const my = (cy + y) / 2 - 50
        const d = `M${cx} ${cy} Q${mx} ${my} ${x} ${y}`
        const right = x > cx
        return (
          <g key={t}>
            <path d={d} stroke={light} strokeWidth={5} strokeOpacity={0.18} fill="none" />
            <path d={d} stroke={light} strokeWidth={1.6} fill="none" className="ac-thread" />
            {[0.35, 0.7].map((u) => (
              <circle key={u} cx={(1 - u) ** 2 * cx + 2 * (1 - u) * u * mx + u * u * x} cy={(1 - u) ** 2 * cy + 2 * (1 - u) * u * my + u * u * y} r={3.2} fill={light} />
            ))}
            <circle cx={x} cy={y} r={34} fill={`url(#ac-h${i})`} />
            <circle cx={x} cy={y} r={9} fill={light} />
            <circle cx={x} cy={y} r={15} fill="none" stroke={light} strokeOpacity={0.5} />
            <text x={x + (right ? 24 : -24)} y={y + 5} textAnchor={right ? 'start' : 'end'} fontSize={14} fontWeight={600} fill="#F7F3E8" opacity={0.92} fontFamily="Inter, sans-serif">
              {t}
            </text>
          </g>
        )
      })}
      <circle cx={cx} cy={cy} r={70} fill="url(#ac-glow)" />
      <circle cx={cx} cy={cy} r={30} fill="#F7F3E8" />
      <text x={cx} y={cy + 8} textAnchor="middle" fontSize={22} fill="#46552A" fontFamily="Fraunces, serif">
        ★
      </text>
      <text x={cx} y={cy + 56} textAnchor="middle" fontSize={13} fontWeight={600} fill="#F7F3E8" fontFamily="Inter, sans-serif">
        {home}
      </text>
    </svg>
  )
}

/** The dark olive banner at the top of the Action Center. */
export function ActionHero({
  eyebrow,
  title,
  headline,
  sub,
  home,
  teams,
  color,
  children,
}: {
  eyebrow: string
  title: ReactNode
  headline?: string
  sub?: string
  home: string
  teams: string[]
  color: (t: string) => string
  children?: ReactNode
}) {
  const split = headline ? splitHeadline(headline) : null
  return (
    <div className="ac-hero">
      <div className="ac-hero-glow" aria-hidden />
      {teams.length > 0 && (
        <div className="ac-hero-map" aria-hidden>
          <Constellation home={home} teams={teams} color={color} />
        </div>
      )}
      <div className={teams.length ? 'ac-hero-body ac-hero-body--map' : 'ac-hero-body'}>
        <div className="ac-hero-eyebrow">{eyebrow}</div>
        <h1 className="ac-hero-title">{title}</h1>
        {split ? (
          <div className="ac-hero-stat">
            <div className="ac-hero-big">{split.big}</div>
            <p className="ac-hero-rest">{split.rest}</p>
          </div>
        ) : headline ? (
          <p className="ac-hero-headline">{headline}</p>
        ) : null}
        {sub && <p className="ac-hero-sub">{sub}</p>}
        {children && <div className="ac-hero-actions">{children}</div>}
      </div>
    </div>
  )
}

/** "0 of 5 done" as small dots that fill in. */
export function DoneDots({ done, total }: { done: number; total: number }) {
  return (
    <div className="ac-dots">
      <span>
        {Array.from({ length: Math.min(total, 12) }, (_, i) => (
          <i key={i} className={i < done ? 'on' : undefined} />
        ))}
      </span>
      {done} of {total} done
    </div>
  )
}

export function HeroButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="ac-hero-btn">
      <Sparkles className="ac-hero-btn-icon" /> {children}
    </button>
  )
}

/** "01 People to thank" with a short note on the right. */
export function SectionTitle({ n, title, note, children }: { n?: string; title: string; note?: string; children?: ReactNode }) {
  return (
    <div className="mb-5 mt-14 flex flex-wrap items-end justify-between gap-3 first:mt-0">
      <h2 className="flex items-baseline gap-3 font-display text-[28px] font-semibold tracking-tight sm:text-[32px]">
        {n && <span className="font-normal italic text-[#A9B08F] dark:text-[#6b7552]">{n}</span>}
        {title}
      </h2>
      {children ?? (note && <p className="text-sm text-slate-500 dark:text-slate-400">{note}</p>)}
    </div>
  )
}

/** Small drawings for the three ways to act. Outline plus one filled shape, in the card's colour. */
const DRAWINGS: Record<'recognize' | 'connect' | 'celebrate', (c: string) => ReactNode> = {
  recognize: (c) => (
    <svg width="190" height="140" viewBox="0 0 190 140" aria-hidden>
      <rect x="70" y="30" width="74" height="84" rx="8" fill={c} transform="rotate(8 107 72)" />
      <g transform="rotate(-5 95 76)">
        <rect x="58" y="34" width="74" height="84" rx="8" className="fill-white dark:fill-slate-900" stroke={c} strokeWidth="2" />
        <path d="M72 66h46M72 78h46M72 90h30" stroke={c} strokeWidth="2" strokeLinecap="round" opacity=".55" />
        <path d="M80 50 q8 -6 16 0" stroke={c} strokeWidth="2" fill="none" strokeLinecap="round" />
      </g>
      <path d="M150 34 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2z" fill={c} opacity=".6" />
    </svg>
  ),
  connect: (c) => (
    <svg width="190" height="140" viewBox="0 0 190 140" aria-hidden>
      <rect x="22" y="22" width="96" height="62" rx="18" className="fill-white dark:fill-slate-900" stroke={c} strokeWidth="2.5" />
      <path d="M44 84 l-8 20 l24 -20" className="fill-white dark:fill-slate-900" stroke={c} strokeWidth="2.5" strokeLinejoin="round" />
      <rect x="76" y="58" width="96" height="62" rx="18" fill={c} />
      <path d="M150 120 l8 16 l-22 -16" fill={c} />
      {[46, 68, 90].map((x) => (
        <circle key={x} cx={x} cy="53" r="5" fill={c} />
      ))}
      {[104, 124, 144].map((x) => (
        <circle key={x} cx={x} cy="89" r="5" fill="#fff" />
      ))}
    </svg>
  ),
  celebrate: (c) => (
    <svg width="190" height="140" viewBox="0 0 190 140" aria-hidden>
      <path d="M50 60 h46 v40 a18 18 0 0 1 -18 18 h-10 a18 18 0 0 1 -18 -18z" className="fill-white dark:fill-slate-900" stroke={c} strokeWidth="2.5" />
      <path d="M96 70 h8 a10 10 0 0 1 0 20 h-8" fill="none" stroke={c} strokeWidth="2.5" />
      <path d="M106 66 h46 v40 a18 18 0 0 1 -18 18 h-10 a18 18 0 0 1 -18 -18z" fill={c} />
      <path d="M64 48 q-6 -10 0 -18 M78 48 q-6 -10 0 -18 M122 54 q-6 -10 0 -18 M136 54 q-6 -10 0 -18" stroke={c} strokeWidth="2" fill="none" opacity=".6" />
      {(
        [
          [30, 30, '#C76F82'],
          [160, 26, '#6A84AA'],
          [150, 46, '#7B934B'],
          [36, 96, '#8676C1'],
          [170, 104, '#C58E45'],
        ] as const
      ).map(([x, y, k], j) => (
        <rect key={j} x={x} y={y} width="8" height="8" rx="2" fill={k} transform={`rotate(${j * 25} ${x + 4} ${y + 4})`} />
      ))}
    </svg>
  ),
}

/** One of the three small drawings on its own, for other pages that want the same picture. */
export function WayDrawing({ kind, color }: { kind: 'recognize' | 'connect' | 'celebrate'; color: string }) {
  return <>{DRAWINGS[kind](color)}</>
}

export type WayItem = { title: string; icon: LucideIcon; onClick: () => void }
export type Way = { key: 'recognize' | 'connect' | 'celebrate'; title: string; line: string; color: string; hint?: string; items: WayItem[] }

/** "What you can do": three illustrated cards. The card opens its main tool; extra tools are listed underneath. */
export function WaysToAct({ ways }: { ways: Way[] }) {
  return (
    <div className="grid gap-6 md:grid-cols-3">
      {ways.map((w) => (
        <div key={w.key} className="ac-way group overflow-hidden rounded-[26px] border border-[#E4E7DA] bg-white shadow-[0_30px_60px_-36px_rgba(60,70,40,.5)] transition hover:-translate-y-0.5 dark:border-slate-800 dark:bg-slate-900" style={colorVar(w.color)}>
          <button type="button" onClick={w.items[0]?.onClick} className="block w-full text-left">
            <div className="ac-way-art grid h-[170px] place-items-center">{DRAWINGS[w.key](w.color)}</div>
            <div className="px-6 pt-5">
              <h3 className="font-display text-[26px] font-semibold tracking-tight">{w.title}</h3>
              <p className="mt-0.5 text-[15px] text-slate-500 dark:text-slate-400">{w.line}</p>
            </div>
          </button>
          <div className="flex items-end justify-between gap-3 px-6 pb-5 pt-4">
            <div className="min-w-0 space-y-1">
              {w.hint && <div className="text-[13.5px] font-semibold" style={{ color: w.color }}>{w.hint}</div>}
              {w.items.map((it) => (
                <button key={it.title} type="button" onClick={it.onClick} className="flex items-center gap-2 text-left text-[13px] font-medium text-slate-600 transition hover:text-slate-900 dark:text-slate-300 dark:hover:text-white">
                  <it.icon className="size-3.5 shrink-0" style={{ color: w.color }} />
                  {it.title}
                </button>
              ))}
            </div>
            <button type="button" onClick={w.items[0]?.onClick} aria-label={`Start: ${w.title}`} className="grid size-10 shrink-0 place-items-center rounded-full text-white transition group-hover:scale-105" style={{ background: w.color }}>
              <ArrowRight className="size-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

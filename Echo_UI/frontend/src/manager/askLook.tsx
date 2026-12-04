import { ArrowRight } from 'lucide-react'
import type { ReactNode } from 'react'

/**
 * The six agents laid out as the Echo "E": a spine of three on the left (Discovery, Orchestrator, Verifier)
 * and three arms (Data Builder, Text Builder, Visualizer). Everything sits on one grid, so it reads neatly.
 */
const AGENTS = [
  { name: 'Discovery', color: '#7FC0CA', x: 150, y: 60, spine: true },
  { name: 'Orchestrator', color: '#9DB2D4', x: 150, y: 160, spine: true },
  { name: 'Verifier', color: '#B3A7E2', x: 150, y: 260, spine: true },
  { name: 'Data Builder', color: '#E8A3B3', x: 330, y: 60, spine: false },
  { name: 'Text Builder', color: '#E8C08A', x: 290, y: 160, spine: false },
  { name: 'Visualizer', color: '#B7CC8C', x: 330, y: 260, spine: false },
]

const hex = (x: number, y: number, r: number) =>
  Array.from({ length: 6 }, (_, k) => {
    const t = (k / 6) * Math.PI * 2 + Math.PI / 6
    return `${(x + Math.cos(t) * r).toFixed(1)},${(y + Math.sin(t) * r).toFixed(1)}`
  }).join(' ')

export function AgentE({ className }: { className?: string }) {
  const R = 27
  return (
    <svg viewBox="0 0 470 320" className={className} role="img" aria-label="Echo's six agents: Discovery, Orchestrator, Verifier, Data Builder, Text Builder and Visualizer">
      <defs>
        <radialGradient id="ae-glow">
          <stop offset="0" stopColor="#F0D9A2" stopOpacity=".45" />
          <stop offset="1" stopColor="#F0D9A2" stopOpacity="0" />
        </radialGradient>
      </defs>
      {/* The E itself: one spine and three arms, the same width everywhere. */}
      <path d="M150 60V260M150 60H330M150 160H290M150 260H330" stroke="#F7F3E8" strokeOpacity=".12" strokeWidth="14" strokeLinecap="round" fill="none" />
      <circle cx="150" cy="160" r="74" fill="url(#ae-glow)" />
      {AGENTS.map((a) => (
        <g key={a.name}>
          <circle cx={a.x} cy={a.y} r={R * 1.55} fill={a.color} opacity=".1" />
          <polygon points={hex(a.x, a.y, R)} fill={a.color} />
          <polygon points={hex(a.x, a.y, R * 0.46)} fill="#fff" opacity=".72" />
          <text
            x={a.spine ? a.x - R - 14 : a.x + R + 14}
            y={a.y + 4.5}
            textAnchor={a.spine ? 'end' : 'start'}
            fontSize="13"
            fontWeight="600"
            fill="#F7F3E8"
            opacity=".92"
            fontFamily="Inter, sans-serif"
          >
            {a.name}
          </text>
        </g>
      ))}
      <text x="240" y="312" textAnchor="middle" fontSize="12" fill="#C9D4A8" fontFamily="Inter, sans-serif">
        Six agents, ready when you ask
      </text>
    </svg>
  )
}

/** Small drawings for the three meeting briefs. */
export function MeetDrawing({ kind, color: c }: { kind: 'team' | 'partner' | 'review'; color: string }) {
  if (kind === 'team')
    return (
      <svg width="150" height="100" viewBox="0 0 150 100" aria-hidden>
        <ellipse cx="75" cy="56" rx="44" ry="20" fill={c} />
        {[
          [30, 40],
          [52, 26],
          [98, 26],
          [120, 40],
          [42, 82],
          [108, 82],
          [75, 88],
        ].map(([x, y]) => (
          <circle key={`${x}-${y}`} cx={x} cy={y} r="9" className="fill-white dark:fill-slate-900" stroke={c} strokeWidth="2.5" />
        ))}
      </svg>
    )
  if (kind === 'partner')
    return (
      <svg width="150" height="100" viewBox="0 0 150 100" aria-hidden>
        <rect x="10" y="30" width="44" height="48" rx="9" className="fill-white dark:fill-slate-900" stroke={c} strokeWidth="2.5" />
        <rect x="96" y="30" width="44" height="48" rx="9" fill={c} />
        <path d="M54 54 Q75 14 96 54" stroke={c} strokeWidth="2" fill="none" strokeDasharray="5 5" />
        <path d="M54 60 Q75 86 96 60" stroke={c} strokeWidth="2" fill="none" />
        <circle cx="75" cy="34" r="4" fill={c} />
      </svg>
    )
  return (
    <svg width="150" height="100" viewBox="0 0 150 100" aria-hidden>
      <rect x="30" y="18" width="70" height="70" rx="10" className="fill-white dark:fill-slate-900" stroke={c} strokeWidth="2.5" />
      <path d="M30 38 h70" stroke={c} strokeWidth="2.5" />
      <path d="M48 10 v14 M82 10 v14" stroke={c} strokeWidth="3" strokeLinecap="round" />
      <rect x="44" y="60" width="9" height="18" rx="2" fill={c} opacity=".4" />
      <rect x="60" y="52" width="9" height="26" rx="2" fill={c} opacity=".7" />
      <rect x="76" y="46" width="9" height="32" rx="2" fill={c} />
      <path d="M110 70 l14 -24 l8 8" stroke={c} strokeWidth="3" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** One meeting brief: a drawing on top, title and line, then whatever goes in the footer and the button. */
export function MeetCard({ kind, color, title, line, foot, action, corner }: { kind: 'team' | 'partner' | 'review'; color: string; title: string; line: string; foot: ReactNode; action: ReactNode; corner?: ReactNode }) {
  return (
    <div className="ac-card flex flex-col overflow-hidden" style={{ '--c': color } as React.CSSProperties}>
      <div className="ac-way-art relative grid h-[118px] place-items-center">
        <MeetDrawing kind={kind} color={color} />
        {corner && <div className="absolute right-3 top-3 flex gap-1.5">{corner}</div>}
      </div>
      <div className="flex flex-1 flex-col px-5 pb-5 pt-4">
        <h3 className="font-display text-[21px] font-semibold tracking-tight">{title}</h3>
        <p className="mt-1 text-[13.5px] leading-relaxed text-slate-500 dark:text-slate-400">{line}</p>
        <div className="mt-auto flex items-center justify-between gap-2.5 pt-4">
          <div className="min-w-0 flex-1">{foot}</div>
          {action}
        </div>
      </div>
    </div>
  )
}

export type RecentItem = { id: string; title: string; when: string; color: string; onOpen: () => void; actions?: { count: number; onOpen: () => void } }

/** The last few questions, each opening its answer, with a shortcut to its plan in the Action Center. */
export function RecentList({ items, total, onAll }: { items: RecentItem[]; total: number; onAll?: () => void }) {
  return (
    <div>
      <div className="mb-4 flex items-baseline justify-between gap-3">
        <h2 className="flex items-baseline gap-3 font-display text-[28px] font-semibold tracking-tight">
          <span className="font-normal italic text-[#A9B08F] dark:text-[#6b7552]">02</span>Recent
        </h2>
        {onAll && total > items.length && (
          <button onClick={onAll} className="text-[13px] font-semibold text-indigo-600 hover:underline dark:text-indigo-300">
            All {total} →
          </button>
        )}
      </div>
      <div className="ac-card px-5 py-1.5">
        {items.length === 0 && <p className="py-6 text-center text-sm text-slate-500">Your questions will appear here.</p>}
        {items.map((it, i) => (
          <div key={it.id} className={`flex items-center gap-3 py-3 ${i ? 'border-t border-[#ECEEE4] dark:border-slate-800' : ''}`}>
            <span className="h-10 w-1 shrink-0 rounded-full" style={{ background: it.color }} />
            <button onClick={it.onOpen} className="min-w-0 flex-1 text-left">
              <span className="block truncate font-display text-[15.5px] font-semibold leading-snug hover:underline">{it.title}</span>
              <span className="mt-0.5 block truncate text-xs text-slate-400">{it.when}</span>
            </button>
            {it.actions && (
              <button onClick={it.actions.onOpen} className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#E4E7DA] px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:border-indigo-600 dark:border-slate-700 dark:text-slate-200">
                {it.actions.count} action{it.actions.count === 1 ? '' : 's'} <ArrowRight className="size-3" />
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

/** "3 days ago", "last week" and so on, from an ISO date. */
export function ago(iso: string) {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000)
  if (!Number.isFinite(days) || days < 1) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 7) return `${days} days ago`
  if (days < 14) return 'last week'
  if (days < 31) return `${Math.floor(days / 7)} weeks ago`
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

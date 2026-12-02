import clsx from 'clsx'

/**
 * The Echo logo E, drawn in code so it can build itself: the spine and arms draw in, the hexagons pop
 * into place, the crossing lines sweep across, and the amber hexagon lights up last.
 * Geometry is the brand mark's own (a 1024 square), the same as the agent map's.
 */
type P = [number, number]

const SPINE: P[] = [[300, 210], [300, 512], [300, 815]]
const TIPS: P[] = [[790, 210], [690, 512], [790, 815]]

function hex([x, y]: P, r: number) {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 180) * (60 * i - 90)
    return `${(x + r * Math.cos(a)).toFixed(1)},${(y + r * Math.sin(a)).toFixed(1)}`
  }).join(' ')
}

function fibers(a: P, b: P, n: number, spread: number, bend: number) {
  const mx = (a[0] + b[0]) / 2
  const my = (a[1] + b[1]) / 2
  const len = Math.hypot(b[0] - a[0], b[1] - a[1])
  const nx = -(b[1] - a[1]) / len
  const ny = (b[0] - a[0]) / len
  return Array.from({ length: n }, (_, i) => {
    const off = bend + (n === 1 ? 0 : i / (n - 1) - 0.5) * spread
    return `M${a[0]} ${a[1]} Q${(mx + nx * off).toFixed(1)} ${(my + ny * off).toFixed(1)} ${b[0]} ${b[1]}`
  })
}

/** Colours for a dark ground (the green intro) or a light one. */
const PALETTE = {
  dark: { bar: '#dfe6cf', fiber: '#dfe6cf', spine: '#f2f4ea', spineIn: '#a8b58a', tip: '#dfe6cf', tipIn: '#7f944b', hot: '#c9a24a', hotIn: '#f9eed6' },
  light: { bar: '#9aab78', fiber: '#c3cfa9', spine: '#6a7d45', spineIn: '#dfe8c8', tip: '#8a9c64', tipIn: '#e4ecd0', hot: '#a8741c', hotIn: '#f0d9a2' },
}

export default function EchoMark({ animate = true, tone = 'light', className, simple = false }: { animate?: boolean; tone?: 'light' | 'dark'; className?: string; simple?: boolean }) {
  const c = PALETTE[tone]
  // Delays in seconds for each part of the build, so the sequence reads as one gesture.
  const d = (s: number) => (animate ? { animationDelay: `${s}s` } : undefined)
  const draw = animate ? 'em-draw' : undefined
  const pop = animate ? 'em-pop' : undefined
  const bundles = [
    fibers(SPINE[0], TIPS[1], 12, 110, 40),
    fibers(SPINE[1], TIPS[0], 6, 18, 6),
    fibers(SPINE[1], TIPS[2], 12, 110, -40),
    fibers(SPINE[2], TIPS[1], 6, 18, -6),
  ]
  return (
    <svg viewBox="180 90 720 840" className={className} role="img" aria-label="Echo">
      {/* the fine crossing lines vanish at small sizes, so the simple version leaves them out and thickens the bars */}
      {!simple && (
        <g fill="none" stroke={c.fiber} strokeWidth={2.2} strokeLinecap="round" opacity={tone === 'dark' ? 0.75 : 1}>
          {bundles.map((paths, b) =>
            paths.map((p, i) => <path key={`${b}-${i}`} d={p} pathLength={1} className={draw} style={d(1.35 + b * 0.12 + i * 0.015)} />),
          )}
        </g>
      )}
      <g stroke={c.bar} strokeWidth={simple ? 52 : 16} strokeLinecap="butt">
        <line x1={300} y1={210} x2={300} y2={815} pathLength={1} className={draw} style={d(0.25)} />
        <line x1={300} y1={210} x2={790} y2={210} pathLength={1} className={draw} style={d(0.6)} />
        <line x1={300} y1={512} x2={690} y2={512} pathLength={1} className={draw} style={d(0.72)} />
        <line x1={300} y1={815} x2={790} y2={815} pathLength={1} className={draw} style={d(0.84)} />
      </g>
      {SPINE.map((p, i) => (
        <g key={`s${i}`} className={pop} style={d(0.45 + i * 0.12)}>
          <polygon points={hex(p, 92)} fill={c.spine} />
          <polygon points={hex(p, 46)} fill={c.spineIn} />
        </g>
      ))}
      {TIPS.map((p, i) =>
        i === 1 ? null : (
          <g key={`t${i}`} className={pop} style={d(1.0 + i * 0.1)}>
            <polygon points={hex(p, 74)} fill={c.tip} />
            <polygon points={hex(p, 37)} fill={c.tipIn} />
          </g>
        ),
      )}
      {/* the amber hexagon: the one Echo brings to the surface */}
      <g className={animate ? 'em-pop em-hot' : undefined} style={d(1.9)}>
        <polygon points={hex(TIPS[1], 74)} fill={c.hot} />
        <polygon points={hex(TIPS[1], 37)} fill={c.hotIn} />
      </g>
    </svg>
  )
}

/** The static mark that follows the app's light or dark theme. */
export function Mark({ className }: { className?: string }) {
  return (
    <>
      <EchoMark animate={false} simple tone="light" className={clsx(className, 'block dark:hidden')} />
      <EchoMark animate={false} simple tone="dark" className={clsx(className, 'hidden dark:block')} />
    </>
  )
}

/** The wordmark: the logo E is the "E" of Echo, joined to "cho". Size it with the font size. */
export function Wordmark({ className, tone }: { className?: string; tone?: 'light' | 'dark' }) {
  return (
    <span className={clsx('inline-flex items-baseline font-display font-semibold leading-none tracking-[-0.03em]', className)} role="img" aria-label="Echo">
      {tone ? <EchoMark animate={false} simple tone={tone} className="wm-e block" /> : <Mark className="wm-e" />}
      <span aria-hidden>cho</span>
    </span>
  )
}

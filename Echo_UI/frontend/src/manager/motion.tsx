import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** A number that eases from its previous value to the new one: up from 0 on first show, old to new when the period changes. */
export function CountUp({ value, ms = 700, format = (n: number) => Math.round(n).toLocaleString() }: { value: number; ms?: number; format?: (n: number) => string }) {
  const [shown, setShown] = useState(() => (reducedMotion() ? value : 0))
  const from = useRef(shown)
  useEffect(() => {
    if (reducedMotion()) {
      setShown(value)
      return
    }
    const start = performance.now()
    const begin = from.current
    let frame = 0
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / ms)
      const next = begin + (value - begin) * (1 - (1 - t) ** 3)
      from.current = next
      setShown(next)
      if (t < 1) frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    // Background tabs pause animation frames; the final value still lands on time.
    const settle = window.setTimeout(() => {
      cancelAnimationFrame(frame)
      from.current = value
      setShown(value)
    }, ms + 100)
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(settle)
    }
  }, [value, ms])
  return <>{format(shown)}</>
}

/** Grey placeholder in the shape of the content that is loading. */
export function Skeleton({ className }: { className?: string }) {
  return <div className={clsx('animate-pulse rounded-xl bg-slate-200/80 dark:bg-slate-800', className)} aria-hidden />
}

/** Fades and rises into place the first time it scrolls into view. */
export function Reveal({ children, className, delay = 0 }: { children: React.ReactNode; className?: string; delay?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(() => reducedMotion() || typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setSeen(true)
          io.disconnect()
        }
      },
      { threshold: 0.1, rootMargin: '0px 0px -5% 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [seen])
  return (
    <div ref={ref} style={{ transitionDelay: `${delay}ms` }} className={clsx('transition-[opacity,transform] duration-700 ease-out', seen ? 'translate-y-0 opacity-100' : 'translate-y-5 opacity-0', className)}>
      {children}
    </div>
  )
}

/** Closes a dialog when Escape is pressed. */
export function useEscape(onClose: () => void) {
  useEffect(() => {
    const key = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    document.addEventListener('keydown', key)
    return () => document.removeEventListener('keydown', key)
  }, [onClose])
}

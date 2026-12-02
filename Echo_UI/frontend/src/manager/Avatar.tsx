import clsx from 'clsx'

/** A round avatar: the person's own picture when there is one, otherwise their initials. */
export default function Avatar({ name, size = 32, tone = 'bg-slate-100 text-slate-700', photo, className }: { name: string; size?: number; tone?: string; photo?: string | null; className?: string }) {
  if (photo) return <img src={photo} alt="" width={size} height={size} className={clsx('shrink-0 rounded-full object-cover ring-1 ring-black/10', className)} style={{ width: size, height: size }} />
  const initials = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2)
  return (
    <span className={clsx('grid shrink-0 place-items-center rounded-full font-semibold', tone, className)} style={{ width: size, height: size, fontSize: Math.round(size * 0.36) }} aria-hidden>
      {initials}
    </span>
  )
}

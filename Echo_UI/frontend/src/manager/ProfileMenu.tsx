import { Camera, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import Avatar from './Avatar'
import { photoFromFile, useProfilePhoto } from './profilePhoto'

/** The manager's avatar in the header. Click it to add, change or remove a profile picture (optional, like a chat app). */
export default function ProfileMenu({ managerId, name }: { managerId: string; name: string }) {
  const [photo, setPhoto] = useProfilePhoto(managerId)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const file = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => !box.current?.contains(event.target as Node) && setOpen(false)
    const esc = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [open])

  async function choose(event: React.ChangeEvent<HTMLInputElement>) {
    const picked = event.target.files?.[0]
    event.target.value = ''
    if (!picked) return
    try {
      if (!setPhoto(await photoFromFile(picked))) return setError("This browser couldn't keep the picture.")
      setError('')
      setOpen(false)
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'That picture could not be used.')
    }
  }

  return (
    <div ref={box} className="relative shrink-0">
      <button
        onClick={() => {
          setError('')
          setOpen(!open)
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Profile picture"
        className="group relative block rounded-full outline-none ring-offset-2 transition focus-visible:ring-2 focus-visible:ring-indigo-500 active:scale-95 dark:ring-offset-slate-900"
      >
        <Avatar name={name} size={34} photo={photo} tone="bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200" />
        <span className="absolute inset-0 grid place-items-center rounded-full bg-slate-900/55 text-white opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100">
          <Camera className="size-4" />
        </span>
      </button>
      {open && (
        <div role="menu" className="ping-card absolute left-0 top-full z-50 mt-2 w-60 rounded-2xl border border-slate-200 bg-white p-2 shadow-xl dark:border-slate-700 dark:bg-slate-900">
          <div className="flex items-center gap-3 px-2 py-2">
            <Avatar name={name} size={44} photo={photo} tone="bg-indigo-100 text-indigo-800 dark:bg-indigo-500/20 dark:text-indigo-200" />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{name}</div>
              <div className="text-xs text-slate-500">Profile picture is optional</div>
            </div>
          </div>
          <button
            role="menuitem"
            onClick={() => file.current?.click()}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm transition hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Camera className="size-4 text-slate-500" /> {photo ? 'Change photo' : 'Add photo'}
          </button>
          {photo && (
            <button
              role="menuitem"
              onClick={() => {
                setPhoto(null)
                setOpen(false)
              }}
              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-sm text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
            >
              <Trash2 className="size-4" /> Remove photo
            </button>
          )}
          {error && <p className="px-3 pb-1 pt-1 text-xs text-rose-600 dark:text-rose-400">{error}</p>}
          <input ref={file} type="file" accept="image/*" className="hidden" onChange={choose} aria-label="Choose a profile picture" />
        </div>
      )}
    </div>
  )
}

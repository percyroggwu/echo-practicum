import { useState } from 'react'

// A profile picture is optional and stays in this browser; nothing is uploaded anywhere.
const key = (managerId: string) => `echo-profile-photo-${managerId.toUpperCase()}`

export function loadPhoto(managerId: string): string | null {
  try {
    return localStorage.getItem(key(managerId))
  } catch {
    return null
  }
}

/** Returns false when the browser would not keep it (storage full or blocked). */
function savePhoto(managerId: string, dataUrl: string | null): boolean {
  try {
    if (dataUrl) localStorage.setItem(key(managerId), dataUrl)
    else localStorage.removeItem(key(managerId))
    return true
  } catch {
    return false
  }
}

/** Centre-crops the chosen picture to a small square so it stays light. */
export function photoFromFile(file: File, size = 256): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('Choose an image file.'))
    if (file.size > 10 * 1024 * 1024) return reject(new Error('That picture is too large. Choose one under 10 MB.'))
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      const side = Math.min(img.width, img.height)
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = size
      const ctx = canvas.getContext('2d')
      if (!ctx) {
        URL.revokeObjectURL(url)
        return reject(new Error('This browser could not read the picture.'))
      }
      ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size)
      URL.revokeObjectURL(url)
      resolve(canvas.toDataURL('image/jpeg', 0.86))
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('That file could not be opened as a picture.'))
    }
    img.src = url
  })
}

export function useProfilePhoto(managerId: string) {
  const [photo, setPhoto] = useState<string | null>(() => loadPhoto(managerId))
  /** Saves (or clears, with null) and returns whether the browser kept it. */
  const update = (next: string | null) => {
    const kept = savePhoto(managerId, next)
    if (kept) setPhoto(next)
    return kept
  }
  return [photo, update] as const
}

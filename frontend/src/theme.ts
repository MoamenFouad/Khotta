/** Light, Dark or System. Kept on this device; index.html applies it before the page draws. */
export type ThemePick = 'system' | 'light' | 'dark'
const KEY = 'khotta.theme'

export function getTheme(): ThemePick {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch { return 'system' }
}

export function setTheme(pick: ThemePick) {
  try { pick === 'system' ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, pick) } catch { /* private mode */ }
  ;(window as unknown as { khottaTheme?: () => void }).khottaTheme?.()
}

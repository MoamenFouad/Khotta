/** Light (the default), Dark or System. Kept on this device; index.html applies it before the page draws. */
export type ThemePick = 'system' | 'light' | 'dark'
const KEY = 'khotta.theme'

export function getTheme(): ThemePick {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'dark' || v === 'system' ? v : 'light'
  } catch { return 'light' }
}

export function setTheme(pick: ThemePick) {
  try { localStorage.setItem(KEY, pick) } catch { /* private mode */ }
  ;(window as unknown as { khottaTheme?: () => void }).khottaTheme?.()
}

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { api, setUnauthorizedHandler, token, type Me, type Team } from './api'
import { onLive, startLive, stopLive } from './realtime'

interface Ctx {
  me: Me | null
  ready: boolean
  team: Team | null
  people: Record<number, { id: number; name: string; photo_url?: string | null }>
  signIn: (t: string, me: Me) => void
  signOut: () => void
  setMe: (m: Me) => void
  refreshTeam: () => Promise<void>
  toast: (msg: string, action?: ToastAction) => void
  toastMsg: string | null
  toastAction: ToastAction | null
  bootError: string | null    // signed in, but Khotta couldn't be reached at launch
  retryBoot: () => void
  unread: number
  chatUnread: number          // unread group chat messages, for the Chats tab
  refreshUnread: () => Promise<void>
}

export type ToastAction = { label: string; run: () => void }

const AppCtx = createContext<Ctx>(null as unknown as Ctx)
export const useApp = () => useContext(AppCtx)

export function AppProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  const [ready, setReady] = useState(false)
  const [team, setTeam] = useState<Team | null>(null)
  const [toastMsg, setToast] = useState<string | null>(null)
  const [toastAction, setToastAction] = useState<ToastAction | null>(null)
  const [unread, setUnread] = useState(0)
  const [chatUnread, setChatUnread] = useState(0)

  const signOut = useCallback(() => {
    stopLive()
    token.clear()
    setMe(null)
    setTeam(null)
  }, [])

  // At launch: a failed /me that isn't a sign-out (no connection, or the server still waking up)
  // keeps the person signed in and shows Try again, instead of the sign-in screen.
  const [bootError, setBootError] = useState<string | null>(null)
  const boot = useCallback(() => {
    if (!token.get()) { setReady(true); return }
    setReady(false); setBootError(null)
    api<Me>('/api/auth/me').then(setMe)
      .catch((e) => { if (token.get()) setBootError((e as Error).message) })
      .finally(() => setReady(true))
  }, [])
  useEffect(() => {
    setUnauthorizedHandler(() => setMe(null))
    boot()
  }, [boot])

  const refreshTeam = useCallback(async () => {
    try { setTeam(await api<Team>('/api/team')) } catch { /* shown elsewhere */ }
  }, [])

  const refreshUnread = useCallback(async () => {
    try { setUnread((await api<{ unread: number }>('/api/notifications')).unread) } catch { /* ignore */ }
    try { setChatUnread((await api<{ unread: number }>('/api/chats/unread')).unread) } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    if (!me) return
    // GitHub has no push to us: opening the app asks the server to check (it skips if it just did).
    const github = () => api<{ ran: boolean; added: number }>('/api/github/refresh', { body: {} })
      .then((r) => { if (r.added) refreshUnread() }).catch(() => {})
    refreshTeam()
    refreshUnread()
    github()
    const onFocus = () => { if (document.visibilityState === 'visible') { refreshUnread(); refreshTeam(); github() } }
    document.addEventListener('visibilitychange', onFocus)
    const tick = window.setInterval(() => { if (document.visibilityState === 'visible') refreshUnread() }, 45000)
    startLive()
    let soon = 0
    const off = onLive((e) => {
      if (e.type !== 'chat') return
      clearTimeout(soon)
      soon = window.setTimeout(refreshUnread, 400) // a burst of changes refreshes once
    })
    return () => { document.removeEventListener('visibilitychange', onFocus); clearInterval(tick); off(); clearTimeout(soon) }
  }, [me, refreshTeam, refreshUnread])

  // A toast with an action (like Undo) stays a little longer so there's time to tap it.
  const toast = useCallback((msg: string, action?: ToastAction) => {
    setToast(msg); setToastAction(action || null)
    window.setTimeout(() => setToast((m) => (m === msg ? null : m)), action ? 5000 : 3200)
  }, [])

  const people: Ctx['people'] = {}
  team?.people.forEach((p) => { people[p.id] = p })
  if (me) people[me.id] = { ...people[me.id], id: me.id, name: me.name, photo_url: me.photo_url }

  return (
    <AppCtx.Provider value={{
      me, ready, team, people, toast, toastMsg, toastAction, bootError, retryBoot: boot, unread, chatUnread, refreshUnread, refreshTeam, setMe,
      signIn: (t, m) => { token.set(t); setMe(m) },
      signOut,
    }}>
      {children}
    </AppCtx.Provider>
  )
}

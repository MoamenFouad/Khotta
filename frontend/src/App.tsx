import { useEffect, useRef, useState } from 'react'
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { I, Spinner } from './components'
import Assistant from './pages/Assistant'
import Chats from './pages/Chats'
import Profile from './pages/Profile'
import GroupChat from './pages/GroupChat'
import ChatInfo from './pages/ChatInfo'
import Inbox from './pages/Inbox'
import Login from './pages/Login'
import ProjectBoard from './pages/ProjectBoard'
import Projects from './pages/Projects'
import Settings from './pages/Settings'
import Study from './pages/Study'
import TaskList from './pages/TaskList'
import Team from './pages/Team'
import Today from './pages/Today'
import { AppProvider, useApp } from './store'
import WhatsNewPage, { WhatsNewSlides } from './WhatsNew'

/**
 * Liquid Glass tab bar: Today, Projects, Chats, Team, and the mic for Khotta. Settings opens from the gear on Today.
 * Like iOS 26: the selected pill turns into clear glass while it moves. Press anywhere on the bar and the glass lifts
 * under your finger; drag and it follows, stretching with speed; let go (or tap a tab) and it glides, still glass and
 * a little wider, onto the tab, then settles back into the pill. The bar swells a touch while the glass is up.
 * The glass is a magnifier: it holds copies of the tabs (`.lens-view`) that move against it, so they line up with
 * the real tabs, and `.lens-mag` scales them by the magnification whatever the lens's own stretch. A second copy,
 * a little larger and split into colors, shows only near the rim (`.edge`), like light bending at a glass edge.
 * Taps and the keyboard still work as plain links.
 */
const LIFT = { sx: 1.45, sy: 1.24, mag: 1.2 }   // pressed under the finger
const GLIDE = { sx: 1.62, sy: 1.2, mag: 1.2 }   // moving to a tab
const GLIDE_MS = 320

function TabBar() {
  const loc = useLocation()
  const go = useNavigate()
  const { chatUnread } = useApp()
  const navRef = useRef<HTMLElement>(null)
  const lensRef = useRef<HTMLSpanElement>(null)
  const drag = useRef<{ id: number; x0: number; lastX: number; lastT: number; moved: boolean } | null>(null)
  const swallowClick = useRef(false)
  const settleTimer = useRef<number | undefined>(undefined)
  const shown = useRef<number | null>(null)  // the tab the lens is on or gliding to
  const [hover, setHover] = useState<number | null>(null)

  const is = (p: string) => (p === '/' ? loc.pathname === '/' || loc.pathname === '/inbox' || loc.pathname === '/settings' || loc.pathname === '/profile' || loc.pathname === '/whats-new' : loc.pathname.startsWith(p))
  const tabs = [
    { to: '/', label: 'Today', on: is('/'), icon: () => <I.home /> },
    { to: '/projects', label: 'Projects', on: is('/projects') || is('/tasks'), icon: () => <I.grid /> },
    { to: '/chats', label: 'Chats', on: is('/chats'), icon: () => <I.bubble /> },
    { to: '/team', label: 'Team', on: is('/team'), icon: () => <I.people /> },
  ]
  const idx = Math.max(0, tabs.findIndex((t) => t.on))
  const hidden = loc.pathname.startsWith('/assistant')

  /** The bar's box without its swell (offsetWidth ignores transforms), and one tab's width. */
  const geometry = () => {
    const nav = navRef.current!
    const r = nav.getBoundingClientRect()
    const w = nav.offsetWidth
    return { left: r.left + (r.width - w) / 2, slot: (w - 8) / tabs.length }
  }
  const slotAt = (clientX: number) => {
    const { left, slot } = geometry()
    return Math.min(tabs.length - 1, Math.max(0, Math.floor((clientX - left - 4) / slot)))
  }

  /**
   * Move the lens to px (from the first tab) and scale it by sx, sy. The copies inside move back by px so they stay
   * lined up with the real tabs, and their wrappers undo the lens's stretch so the tabs are enlarged by mag evenly.
   */
  const place = (px: number, sx = 1, sy = 1, mag = 1) => {
    const lens = lensRef.current
    if (!lens) return
    lens.style.transform = `translateX(${px}px) scale(${sx}, ${sy})`
    lens.style.setProperty('--sy', String(sy))
    lens.querySelectorAll<HTMLElement>('.lens-mag').forEach((el) => {
      const m = el.classList.contains('edge') ? mag * 1.12 : mag
      el.style.transform = `scale(${m / sx}, ${m / sy})`
    })
    lens.querySelectorAll<HTMLElement>('.lens-view').forEach((el) => { el.style.transform = `translateX(${-px}px)` })
  }
  const lift = (on: boolean, gliding = false) => {
    const nav = navRef.current
    if (!nav) return
    nav.classList.toggle('pressing', on)
    nav.classList.toggle('gliding', on && gliding)
  }
  const rest = (i: number) => {
    if (!navRef.current) return
    window.clearTimeout(settleTimer.current)
    shown.current = i
    lift(false)
    place(i * geometry().slot)
  }
  /** The glass glides onto tab i, a little wider while it moves, then settles back into the pill. */
  const glideTo = (i: number) => {
    if (!navRef.current) return
    window.clearTimeout(settleTimer.current)
    shown.current = i
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return rest(i)
    lift(true, true)
    place(i * geometry().slot, GLIDE.sx, GLIDE.sy, GLIDE.mag)
    settleTimer.current = window.setTimeout(() => rest(i), GLIDE_MS)
  }

  // The lens follows the current tab: it glides when the page changes from elsewhere, and sits still on the first
  // draw and after the bar changes width.
  useEffect(() => {
    if (hidden) { shown.current = null; return }
    if (drag.current) return
    if (shown.current === null) rest(idx)
    else if (shown.current !== idx) glideTo(idx)
  }, [idx, hidden])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const nav = navRef.current
    if (!nav || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { if (!drag.current && !nav.classList.contains('pressing')) rest(shown.current ?? idx) })
    ro.observe(nav)
    return () => ro.disconnect()
  }, [hidden])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => window.clearTimeout(settleTimer.current), [])

  /** Put the lens's center under the finger, kept inside the bar, lifted and stretched by speed. */
  const follow = (clientX: number, speed: number) => {
    const { left, slot } = geometry()
    const px = Math.min((tabs.length - 1) * slot, Math.max(0, clientX - left - 4 - slot / 2))
    const stretch = Math.min(0.24, Math.abs(speed) * 0.12)
    place(px, LIFT.sx + stretch, LIFT.sy - stretch * 0.4, LIFT.mag)
  }

  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    navRef.current?.setPointerCapture(e.pointerId)
    window.clearTimeout(settleTimer.current)
    drag.current = { id: e.pointerId, x0: e.clientX, lastX: e.clientX, lastT: performance.now(), moved: false }
    lift(true)
    follow(e.clientX, 0)
    setHover(slotAt(e.clientX))
  }
  const onMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const now = performance.now()
    const speed = (e.clientX - d.lastX) / Math.max(1, now - d.lastT)
    d.lastX = e.clientX; d.lastT = now
    if (!d.moved && Math.abs(e.clientX - d.x0) > 6) { d.moved = true; navRef.current?.classList.add('dragging') }
    follow(e.clientX, speed)
    const h = slotAt(e.clientX)
    setHover((cur) => (cur === h ? cur : h))
  }
  const finish = (e: React.PointerEvent, cancelled = false) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    navRef.current?.classList.remove('dragging')
    const target = cancelled ? idx : slotAt(e.clientX)
    glideTo(target)
    setHover(null)
    swallowClick.current = true  // the link's own click would land on the bar after pointer capture
    window.setTimeout(() => { swallowClick.current = false }, 400)
    if (!cancelled && (target !== idx || loc.pathname !== tabs[target].to)) go(tabs[target].to)
  }

  if (hidden) return null
  const lit = hover ?? idx
  const badge = chatUnread > 0 ? <span className="tab-count">{chatUnread > 99 ? '99+' : chatUnread}</span> : null
  const copy = (
    <span className="lens-view">
      {tabs.map((t) => (
        <span key={t.to} className="lens-tab">{t.icon()}{t.label}{t.to === '/chats' && badge}</span>
      ))}
    </span>
  )
  return (
    <div className="tabbar-wrap">
      <nav ref={navRef} className="tabbar glass" aria-label="Main"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={(e) => finish(e)} onPointerCancel={(e) => finish(e, true)}
        onClickCapture={(e) => { if (swallowClick.current) { e.preventDefault(); e.stopPropagation(); swallowClick.current = false } }}>
        <span ref={lensRef} className="lens" aria-hidden="true">
          <span className="lens-zone"><span className="lens-mag">{copy}</span></span>
          <span className="lens-zone edge"><span className="lens-mag edge">{copy}</span></span>
        </span>
        {tabs.map((t, i) => (
          <NavLink key={t.to} to={t.to} end={t.to === '/'} className={() => (i === lit ? 'lit' : '')} aria-current={t.on ? 'page' : undefined}
            draggable={false}>
            {t.icon()}{t.label}
            {t.to === '/chats' && chatUnread > 0 && <span className="tab-count" aria-label={`${chatUnread} unread`}>{chatUnread > 99 ? '99+' : chatUnread}</span>}
          </NavLink>
        ))}
      </nav>
      <Link to="/assistant" className="mic-fab glass" aria-label="Talk to Khotta"><I.micLine /></Link>
    </div>
  )
}

function SWNavigate() {
  const nav = useNavigate()
  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.data?.type === 'navigate' && e.data.url) {
        const u = new URL(e.data.url)
        nav(u.pathname + u.search)
      }
    }
    navigator.serviceWorker?.addEventListener('message', onMsg)
    return () => navigator.serviceWorker?.removeEventListener('message', onMsg)
  }, [nav])
  return null
}

/** The What's new slides, once, for people who were here before the latest release. */
function Highlights() {
  const { me } = useApp()
  const loc = useLocation()
  if (!me?.whats_new_unseen || loc.pathname === '/whats-new') return null
  return <WhatsNewSlides />
}

function Shell() {
  const { me, ready, toastMsg } = useApp()
  if (!ready) return <div className="boot"><Spinner /></div>
  return (
    <>
      {!me ? <Login /> : (
        <div className="shell">
          <SWNavigate />
          <Routes>
            <Route path="/" element={<Today />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/projects/:id" element={<ProjectBoard />} />
            <Route path="/projects/:id/study" element={<Study />} />
            <Route path="/tasks/:view" element={<TaskList />} />
            <Route path="/team" element={<Team />} />
            <Route path="/chats" element={<Chats />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/chats/:id" element={<GroupChat />} />
            <Route path="/chats/:id/info" element={<ChatInfo />} />
            <Route path="/assistant" element={<Assistant />} />
            <Route path="/inbox" element={<Inbox />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="/whats-new" element={<WhatsNewPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          <TabBar />
          <Highlights />
        </div>
      )}
      {toastMsg && <div className="toast" role="status">{toastMsg}</div>}
    </>
  )
}

export default function App() {
  return (
    <AppProvider>
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
    </AppProvider>
  )
}

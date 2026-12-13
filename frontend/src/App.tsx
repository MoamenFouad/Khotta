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
 * Like iOS: press anywhere on the bar and the glass lens jumps under your finger and swells; drag and it follows
 * (stretching a little with speed); let go and it springs onto the nearest tab and opens it. Taps and the keyboard
 * still work as plain links.
 * The lens is a magnifier: it holds a copy of the tabs (`.lens-view`) that slides the opposite way, so the copy
 * lines up with the real tabs and the lens's own scale enlarges what's under it, with a rainbow rim while pressed.
 */
function TabBar() {
  const loc = useLocation()
  const go = useNavigate()
  const { chatUnread } = useApp()
  const navRef = useRef<HTMLElement>(null)
  const lensRef = useRef<HTMLSpanElement>(null)
  const viewRef = useRef<HTMLSpanElement>(null)
  const drag = useRef<{ id: number; x0: number; lastX: number; lastT: number; moved: boolean } | null>(null)
  const swallowClick = useRef(false)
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

  /** Move the lens to px (from the first tab) and scale it; the copy inside moves back so it stays lined up. */
  const place = (px: number, sx = 1, sy = 1) => {
    if (lensRef.current) {
      lensRef.current.style.transform = `translateX(${px}px) scale(${sx}, ${sy})`
      lensRef.current.style.setProperty('--sy', String(sy))
    }
    if (viewRef.current) viewRef.current.style.transform = `translateX(${-px}px)`
  }
  const rest = (i: number) => { if (navRef.current) place(i * geometry().slot) }

  // The lens sits on the current tab whenever nobody is dragging it, also after the bar changes width.
  useEffect(() => {
    if (!drag.current) rest(idx)
    const nav = navRef.current
    if (!nav || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { if (!drag.current) rest(idx) })
    ro.observe(nav)
    return () => ro.disconnect()
  }, [idx, hidden])  // eslint-disable-line react-hooks/exhaustive-deps

  const geometry = () => {
    const r = navRef.current!.getBoundingClientRect()
    const slot = (r.width - 8) / tabs.length
    return { r, slot }
  }
  const slotAt = (clientX: number) => {
    const { r, slot } = geometry()
    return Math.min(tabs.length - 1, Math.max(0, Math.floor((clientX - r.left - 4) / slot)))
  }
  /** Put the lens's center under the finger, kept inside the bar, swollen and stretched by speed. */
  const follow = (clientX: number, speed: number) => {
    const { r, slot } = geometry()
    const px = Math.min((tabs.length - 1) * slot, Math.max(0, clientX - r.left - 4 - slot / 2))
    const stretch = Math.min(0.22, Math.abs(speed) * 0.12)
    place(px, 1.36 + stretch, 1.4 - stretch * 0.5)
  }

  const onDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    navRef.current?.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x0: e.clientX, lastX: e.clientX, lastT: performance.now(), moved: false }
    navRef.current?.classList.add('pressing')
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
    navRef.current?.classList.remove('pressing', 'dragging')
    const target = cancelled ? idx : slotAt(e.clientX)
    rest(target)
    setHover(null)
    swallowClick.current = true  // the link's own click would land on the bar after pointer capture
    window.setTimeout(() => { swallowClick.current = false }, 400)
    if (!cancelled && (target !== idx || loc.pathname !== tabs[target].to)) go(tabs[target].to)
  }

  if (hidden) return null
  const lit = hover ?? idx
  const badge = chatUnread > 0 ? <span className="tab-count">{chatUnread > 99 ? '99+' : chatUnread}</span> : null
  return (
    <div className="tabbar-wrap">
      <nav ref={navRef} className="tabbar glass" aria-label="Main"
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={(e) => finish(e)} onPointerCancel={(e) => finish(e, true)}
        onClickCapture={(e) => { if (swallowClick.current) { e.preventDefault(); e.stopPropagation(); swallowClick.current = false } }}>
        <span ref={lensRef} className="lens" aria-hidden="true">
          <span ref={viewRef} className="lens-view">
            {tabs.map((t) => (
              <span key={t.to} className="lens-tab">{t.icon()}{t.label}{t.to === '/chats' && badge}</span>
            ))}
          </span>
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

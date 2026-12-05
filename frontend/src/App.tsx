import { useEffect } from 'react'
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { Spinner } from './components'
import Assistant from './pages/Assistant'
import Inbox from './pages/Inbox'
import Login from './pages/Login'
import ProjectBoard from './pages/ProjectBoard'
import Projects from './pages/Projects'
import Settings from './pages/Settings'
import Team from './pages/Team'
import Today from './pages/Today'
import { AppProvider, useApp } from './store'

const Icon = {
  today: <path d="M7 3v2M17 3v2M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm4 9 2 2 4-4" />,
  projects: <path d="M4 6h10M4 12h16M4 18h7" />,
  team: <path d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-5 8a5 5 0 0 1 10 0M16 11a2.5 2.5 0 1 0 0-5M17 14a4 4 0 0 1 3 5" />,
  settings: <path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm7.4-3a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2-1.2L14.5 3h-4l-.4 2.6a7.6 7.6 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7.6 7.6 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z" />,
  bell: <path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Zm4 4a2 2 0 0 0 4 0" />,
}

function Svg({ children }: { children: React.ReactNode }) {
  return <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{children}</svg>
}

function Dock() {
  const loc = useLocation()
  const onAssistant = loc.pathname === '/assistant'
  return (
    <nav className="dock" aria-label="التنقل">
      <NavLink to="/" end><Svg>{Icon.today}</Svg><span>النهارده</span></NavLink>
      <NavLink to="/projects"><Svg>{Icon.projects}</Svg><span>المشاريع</span></NavLink>
      {onAssistant ? <span aria-hidden /> : (
        <Link to="/assistant" className="dock-mic" aria-label="المساعد">
          <svg viewBox="0 0 24 24" width="28" height="28" aria-hidden><path fill="currentColor" d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12h-2Z" /></svg>
        </Link>
      )}
      <NavLink to="/team"><Svg>{Icon.team}</Svg><span>الفريق</span></NavLink>
      <NavLink to="/settings"><Svg>{Icon.settings}</Svg><span>الإعدادات</span></NavLink>
    </nav>
  )
}

function Bell() {
  const { unread } = useApp()
  const loc = useLocation()
  if (loc.pathname !== '/') return null
  return (
    <Link to="/inbox" className="bell" aria-label={unread ? `الإشعارات، ${unread} جديدة` : 'الإشعارات'}>
      <Svg>{Icon.bell}</Svg>
      {unread > 0 && <span className="bell-count">{unread > 9 ? '9+' : unread}</span>}
    </Link>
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

function Shell() {
  const { me, ready, toastMsg } = useApp()
  if (!ready) return <div className="boot"><Spinner /></div>
  return (
    <>
      {!me ? <Login /> : (
        <div className="shell">
          <SWNavigate />
          <Bell />
          <Routes>
            <Route path="/" element={<Today />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/projects/:id" element={<ProjectBoard />} />
            <Route path="/team" element={<Team />} />
            <Route path="/assistant" element={<Assistant />} />
            <Route path="/inbox" element={<Inbox />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          <Dock />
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

import { useEffect } from 'react'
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
import TaskList from './pages/TaskList'
import Team from './pages/Team'
import Today from './pages/Today'
import { AppProvider, useApp } from './store'

/** Liquid Glass tab bar: Today, Projects, Chats, Team, and the mic for Khotta. Settings opens from your photo on Today. */
function TabBar() {
  const loc = useLocation()
  const { chatUnread } = useApp()
  if (loc.pathname.startsWith('/assistant')) return null
  const is = (p: string) => (p === '/' ? loc.pathname === '/' || loc.pathname === '/inbox' || loc.pathname === '/settings' || loc.pathname === '/profile' : loc.pathname.startsWith(p))
  const tabs = [
    { to: '/', label: 'Today', on: is('/'), icon: () => <I.home /> },
    { to: '/projects', label: 'Projects', on: is('/projects') || is('/tasks'), icon: () => <I.grid /> },
    { to: '/chats', label: 'Chats', on: is('/chats'), icon: () => <I.bubble /> },
    { to: '/team', label: 'Team', on: is('/team'), icon: () => <I.people /> },
  ]
  const idx = Math.max(0, tabs.findIndex((t) => t.on))
  return (
    <div className="tabbar-wrap">
      <nav className="tabbar glass" aria-label="Main">
        <span className="lens" aria-hidden="true" style={{ transform: `translateX(${idx * 100}%)` }} />
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.to === '/'} className={t.on ? 'active' : ''} aria-current={t.on ? 'page' : undefined}>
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
            <Route path="/tasks/:view" element={<TaskList />} />
            <Route path="/team" element={<Team />} />
            <Route path="/chats" element={<Chats />} />
            <Route path="/profile" element={<Profile />} />
            <Route path="/chats/:id" element={<GroupChat />} />
            <Route path="/chats/:id/info" element={<ChatInfo />} />
            <Route path="/assistant" element={<Assistant />} />
            <Route path="/inbox" element={<Inbox />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          <TabBar />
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

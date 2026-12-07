import { useEffect } from 'react'
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { I, Spinner } from './components'
import Assistant from './pages/Assistant'
import Inbox from './pages/Inbox'
import Login from './pages/Login'
import ProjectBoard from './pages/ProjectBoard'
import Projects from './pages/Projects'
import Settings from './pages/Settings'
import TaskList from './pages/TaskList'
import Team from './pages/Team'
import Today from './pages/Today'
import { AppProvider, useApp } from './store'

function TabBar() {
  const loc = useLocation()
  if (loc.pathname.startsWith('/assistant')) return null
  const is = (p: string) => (p === '/' ? loc.pathname === '/' : loc.pathname.startsWith(p))
  return (
    <div className="tabbar-wrap">
      <nav className="tabbar" aria-label="Main">
        <NavLink to="/" end className={is('/') ? 'active' : ''}><I.today fill={is('/')} />Today</NavLink>
        <NavLink to="/projects" className={is('/projects') || is('/tasks') ? 'active' : ''}><I.folder fill={is('/projects') || is('/tasks')} />Projects</NavLink>
        <NavLink to="/team" className={is('/team') ? 'active' : ''}><I.team fill={is('/team')} />Team</NavLink>
        <NavLink to="/settings" className={is('/settings') ? 'active' : ''}><I.gear />Settings</NavLink>
      </nav>
      <Link to="/assistant" className="mic-fab" aria-label="Talk to the assistant"><I.mic /></Link>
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

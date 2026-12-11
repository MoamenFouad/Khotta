import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type ActivityItem, type ChatMsg, type Project } from '../api'
import { I, ProjectIcon, Spinner } from '../components'
import { useApp } from '../store'
import { describeActivity, timeLabel } from '../util'

/** "9:58 PM" today, "Wed" this week, "14 Dec" before that */
function stamp(iso: string) {
  const d = new Date(iso)
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86400000)
  if (days === 0) return timeLabel(d)
  if (days < 7) return d.toLocaleDateString('en-GB', { weekday: 'short' })
  return `${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'short' })}`
}

/** Plain text of a reply for a one-line preview. */
const plain = (s: string) => s.replace(/[#*_`>]/g, '').replace(/\s+/g, ' ').trim()

/** Chats: Khotta pinned, then a row for each project (its own group chat comes next). */
export default function Chats() {
  const { toast, me } = useApp()
  const [projects, setProjects] = useState<Project[] | null>(null)
  const [msgs, setMsgs] = useState<ChatMsg[]>([])
  const [feed, setFeed] = useState<ActivityItem[]>([])
  const [q, setQ] = useState('')

  useEffect(() => {
    api<Project[]>('/api/projects').then(setProjects).catch((e) => { toast(e.message); setProjects([]) })
    api<ChatMsg[]>('/api/ai/messages').then(setMsgs).catch(() => {})
    api<ActivityItem[]>('/api/team/activity').then(setFeed).catch(() => {})
  }, [toast])

  const last = msgs[msgs.length - 1]
  const waiting = msgs.reduce((n, m) => n + m.actions.filter((a) => a.status === 'pending').length, 0)
  const khottaLine = waiting ? `${waiting === 1 ? 'One change is' : `${waiting} changes are`} waiting for you`
    : last ? plain(last.content) : 'Plan, move and remind, by voice or text'
  const latest = (pid: number) => feed.find((a) => a.project_id === pid)
  const shown = (projects || []).filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => +new Date(latest(b.id)?.created_at || 0) - +new Date(latest(a.id)?.created_at || 0))

  return (
    <main className="page">
      <div className="page-head" style={{ marginTop: 44, alignItems: 'center' }}>
        <h1 className="large-title">Chats</h1>
      </div>

      <label className="search2">
        <I.search /><span className="sr">Search chats</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" />
      </label>

      <section className="section">
        <p className="lbl">Pinned</p>
        <Link to="/assistant" className="card chat-card">
          <span className="khotta-mark" aria-hidden="true"><i /><i /><i /><b /></span>
          <span className="grow">
            <span className="chat-top"><span className="name">Khotta</span>{last && <span className="s">{stamp(last.created_at)}</span>}</span>
            <span className="chat-bottom"><span className="s one-line">{khottaLine}</span>{waiting > 0 && <span className="count-badge">{waiting}</span>}</span>
          </span>
        </Link>
      </section>

      <section className="section">
        <p className="lbl">Squads</p>
        {!projects ? <Spinner /> : shown.length === 0 ? (
          <p className="footnote">{q ? 'No matches.' : 'Your projects show up here.'}</p>
        ) : (
          <div className="list">
            {shown.map((p) => {
              const a = latest(p.id)
              return (
                <Link key={p.id} to={`/projects/${p.id}`} className="chat-row">
                  <ProjectIcon project={p} size={48} />
                  <span className="grow">
                    <span className="chat-top"><span className="name one-line">{p.name}</span>{a && <span className="s">{stamp(a.created_at)}</span>}</span>
                    <span className="s one-line" dir="auto">{a ? describeActivity(a, me?.id).replace(new RegExp(` (in|of|on) ${p.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`), '') : 'No activity yet'}</span>
                  </span>
                </Link>
              )
            })}
          </div>
        )}
      </section>
    </main>
  )
}

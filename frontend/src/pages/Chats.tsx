import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type ChatListItem, type ChatMsg } from '../api'
import { Empty, I, ProjectIcon, Spinner } from '../components'
import { useApp } from '../store'
import { timeLabel } from '../util'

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

/** Chats: Khotta pinned, then each project's group chat with its last message and unread count. */
export default function Chats() {
  const { toast } = useApp()
  const [chats, setChats] = useState<ChatListItem[] | null>(null)
  const [msgs, setMsgs] = useState<ChatMsg[]>([])
  const [q, setQ] = useState('')

  useEffect(() => {
    const load = () => api<ChatListItem[]>('/api/chats').then(setChats).catch((e) => { toast(e.message); setChats([]) })
    load()
    api<ChatMsg[]>('/api/ai/messages').then(setMsgs).catch(() => {})
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') load() }, 15000)
    return () => clearInterval(t)
  }, [toast])

  const last = msgs[msgs.length - 1]
  const waiting = msgs.reduce((n, m) => n + m.actions.filter((a) => a.status === 'pending').length, 0)
  const khottaLine = waiting ? `${waiting === 1 ? 'One change is' : `${waiting} changes are`} waiting for you`
    : last ? plain(last.content) : 'Plan, move and remind, by voice or text'
  const shown = (chats || []).filter((c) => {
    const v = q.trim().toLowerCase()
    return !v || c.name.toLowerCase().includes(v) || !!c.last?.body.toLowerCase().includes(v)
  })

  return (
    <main className="page">
      <div className="page-head" style={{ marginTop: 8, alignItems: 'center' }}>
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
        {!chats ? <Spinner /> : shown.length === 0 ? (
          q ? <p className="footnote">No matches.</p> : (
          <Empty title="No squad chats yet" icon={<I.chat size={26} />}
            action={<Link to="/projects?new=1" className="btn primary small">New project</Link>}>
            Each project gets its own chat for everyone in it.
          </Empty>
        )
        ) : (
          <div className="list">
            {shown.map((c) => (
              <Link key={c.project_id} to={`/chats/${c.project_id}`} className="chat-row">
                <ProjectIcon project={{ id: c.project_id, name: c.name, thumb_url: c.thumb_url }} size={48} />
                <span className="grow">
                  <span className="chat-top"><span className="name one-line">{c.name}</span>{c.last && <span className="s">{stamp(c.last.at)}</span>}</span>
                  <span className="chat-bottom">
                    <span className={`s one-line ${c.unread ? 'strong' : ''}`} dir="auto">{c.last ? `${c.last.who}: ${plain(c.last.body)}` : 'No messages yet. Say hi.'}</span>
                    {c.unread > 0 && <span className={`count-badge ${c.muted ? 'muted' : ''}`}>{c.unread}</span>}
                  </span>
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </main>
  )
}

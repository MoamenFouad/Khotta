import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Notice } from '../api'
import { Avatar, Empty, I, Spinner, useRefreshOnReturn } from '../components'
import { clearBadge } from '../push'
import { useApp } from '../store'
import { timeLabel } from '../util'

/** "9:41 PM" today, "Yesterday", "Mon", "14 Dec" */
function when(iso: string) {
  const d = new Date(iso)
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86400000)
  if (days === 0) return timeLabel(d)
  if (days === 1) return 'Yesterday'
  if (days < 7) return d.toLocaleDateString('en-GB', { weekday: 'long' })
  return `${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'short' })}`
}

export default function Inbox() {
  const { refreshUnread, toast, team } = useApp()
  const nav = useNavigate()
  const [items, setItems] = useState<Notice[] | null>(null)

  const load = useCallback(() => {
    api<{ items: Notice[] }>('/api/notifications').then((r) => setItems(r.items)).catch((e) => toast(e.message))
  }, [toast])
  useEffect(() => { load() }, [load])
  useRefreshOnReturn(load)

  async function readAll() {
    try {
      await api('/api/notifications/read-all', { method: 'POST' })
      setItems((all) => all?.map((n) => ({ ...n, read: true })) || null)
      refreshUnread(); clearBadge()
    } catch (e) { toast((e as Error).message) }
  }

  function open(n: Notice) {
    if (!n.read) api(`/api/notifications/${n.id}/read`, { method: 'POST' }).then(refreshUnread).catch(() => {})
    nav(n.url)
  }

  // Who it's about: the teammate whose name starts the title, if any. Otherwise it's from Khotta.
  const actor = (n: Notice) => (team?.people || []).find((p) => {
    const first = p.name.split(' ')[0].toLowerCase()
    const t = n.title.toLowerCase()
    return t.startsWith(p.name.toLowerCase()) || t.startsWith(first + ' ')
  })
  const fresh = (items || []).filter((n) => !n.read)
  const earlier = (items || []).filter((n) => n.read)

  const row = (n: Notice) => {
    const p = actor(n)
    // One sentence, like the design: the body when it tells the whole story, the person's name in bold.
    const text = n.body && p && n.body.toLowerCase().startsWith(p.name.split(' ')[0].toLowerCase()) ? n.body
      : n.body ? `${n.title}: ${n.body}` : n.title
    const leadLen = p ? (text.toLowerCase().startsWith(p.name.toLowerCase()) ? p.name.length : text.toLowerCase().startsWith(p.name.split(' ')[0].toLowerCase()) ? p.name.split(' ')[0].length : 0) : 0
    return (
      <button key={n.id} className="row note-row" onClick={() => open(n)}>
        {p ? <Avatar id={p.id} name={p.name} size={32} /> : <span className="khotta-mark sm32" aria-hidden="true"><i /><i /><i /><b /></span>}
        <span className="grow">
          <span className="note-text" dir="auto">{leadLen ? <><b>{text.slice(0, leadLen)}</b>{text.slice(leadLen)}</> : p ? text : <><b>{n.title}</b>{n.body ? <>: {n.body}</> : null}</>}</span>
          <span className="s">{when(n.created_at)}</span>
        </span>
        {!n.read && <span className="unread-dot" aria-label="New" />}
      </button>
    )
  }

  return (
    <main className="page">
      <div className="top-actions">
        <button className="pill-back" onClick={() => nav('/')}><I.back /><span>Today</span></button>
        {fresh.length > 0 && <button className="text-btn" onClick={readAll}>Mark all read</button>}
      </div>
      <h1 className="large-title">Notifications</h1>
      {!items && <Spinner />}
      {items?.length === 0 && <Empty title="No notifications yet" icon={<I.bell size={26} />}>You’ll see new tasks, reviews and reminders here.</Empty>}
      {fresh.length > 0 && (
        <section className="section"><p className="lbl">New</p><div className="list">{fresh.map(row)}</div></section>
      )}
      {earlier.length > 0 && (
        <section className="section"><p className="lbl">Earlier</p><div className="list">{earlier.map(row)}</div></section>
      )}
    </main>
  )
}

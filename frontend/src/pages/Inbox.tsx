import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Notice } from '../api'
import { Empty, Spinner } from '../components'
import { clearBadge } from '../push'
import { useApp } from '../store'
import { ago } from '../util'

export default function Inbox() {
  const { refreshUnread, toast } = useApp()
  const nav = useNavigate()
  const [items, setItems] = useState<Notice[] | null>(null)

  useEffect(() => {
    api<{ items: Notice[] }>('/api/notifications')
      .then((r) => { setItems(r.items); return api('/api/notifications/read-all', { method: 'POST' }) })
      .then(() => { refreshUnread(); clearBadge() })
      .catch((e) => toast(e.message))
  }, [refreshUnread, toast])

  return (
    <main className="page">
      <header className="page-head"><h1>Notifications</h1></header>
      {!items && <Spinner />}
      {items?.length === 0 && <Empty title="No notifications yet" />}
      <ul className="inbox">
        {items?.map((n) => (
          <li key={n.id}>
            <button className={n.read ? '' : 'unread'} onClick={() => nav(n.url)}>
              <span className="inbox-title">{n.title}</span>
              {n.body && <span className="inbox-body" dir="auto">{n.body}</span>}
              <span className="inbox-time">{ago(n.created_at)}</span>
            </button>
          </li>
        ))}
      </ul>
    </main>
  )
}

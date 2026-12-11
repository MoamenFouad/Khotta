import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Notice } from '../api'
import { Empty, I, Spinner } from '../components'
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
      <div className="topbar"><button className="pill-back" onClick={() => nav(-1)}><I.back /><span>Back</span></button></div>
      <h1 className="large-title" style={{ marginTop: -8 }}>Notifications</h1>
      {!items && <Spinner />}
      {items?.length === 0 && <Empty title="No notifications yet">You’ll see new tasks, reviews and reminders here.</Empty>}
      {items && items.length > 0 && (
        <div className="list">
          {items.map((n) => (
            <button key={n.id} className="row" style={{ alignItems: 'flex-start', padding: '11px 16px', '--inset': '38px' } as React.CSSProperties} onClick={() => nav(n.url)}>
              <span style={{ flex: 'none', width: 10, height: 10, marginTop: 6, borderRadius: 5, background: n.read ? 'transparent' : 'var(--accent)' }} />
              <span className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <strong style={{ fontWeight: 600, fontSize: 15 }}>{n.title}</strong>
                  <span style={{ fontSize: 13, color: 'var(--label2)', flex: 'none' }}>{ago(n.created_at)}</span>
                </span>
                {n.body && <span style={{ fontSize: 15, lineHeight: '20px' }} dir="auto">{n.body}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
    </main>
  )
}

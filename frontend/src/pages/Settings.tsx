import { useEffect, useState } from 'react'
import { api, type Me } from '../api'
import { Avatar } from '../components'
import { enablePush, isSubscribed, pushPermission } from '../push'
import { useApp } from '../store'
import { isIOS, isStandalone } from '../util'

function hourLabel(h: number) {
  if (h === 12) return '12 PM'
  return h < 12 ? `${h} AM` : `${h - 12} PM`
}

export default function Settings() {
  const { me, setMe, toast, signOut } = useApp()
  const [name, setName] = useState(me?.name || '')
  const [subscribed, setSubscribed] = useState(false)
  const [perm, setPerm] = useState(pushPermission())

  useEffect(() => { isSubscribed().then(setSubscribed) }, [])
  if (!me) return null

  async function patch(body: Partial<Me>, ok = 'Saved') {
    try { setMe(await api<Me>('/api/auth/me', { method: 'PATCH', body })); toast(ok) } catch (e) { toast((e as Error).message) }
  }
  async function turnOn() {
    try { toast(await enablePush()); setSubscribed(true) } catch (e) { toast((e as Error).message) }
    setPerm(pushPermission())
  }
  async function test() {
    try { await api('/api/push/test', { method: 'POST' }); toast('Sent. It should arrive in a few seconds.') } catch (e) { toast((e as Error).message) }
  }

  return (
    <main className="page">
      <h1 className="large-title" style={{ marginTop: 44 }}>Settings</h1>

      <div className="list">
        <div className="row" style={{ padding: '12px 16px' }}>
          <Avatar id={me.id} name={me.name} size={56} />
          <span className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <label><span className="sr">Your name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== me.name && patch({ name })}
                style={{ border: 0, padding: 0, fontSize: 20, fontWeight: 600, background: 'transparent', outline: 'none', width: '100%' }} />
            </label>
            <span style={{ fontSize: 15, color: '#6C6C70' }}>{me.email}</span>
          </span>
        </div>
      </div>

      <section className="section" style={{ gap: 6 }}>
        <h3 className="group-header">Assistant</h3>
        <div className="list">
          <label className="row">
            <span className="grow">Apply changes right away</span>
            <input type="checkbox" className="switch" role="switch" checked={me.ai_auto_approve}
              onChange={(e) => patch({ ai_auto_approve: e.target.checked }, e.target.checked ? 'Changes apply right away' : 'Changes wait for your approval')} />
          </label>
          <label className="row">
            <span className="grow">Reply language</span>
            <select value={me.ai_language || 'en'} onChange={(e) => patch({ ai_language: e.target.value as Me['ai_language'] })} aria-label="Reply language">
              <option value="en">English</option>
              <option value="ar">Egyptian Arabic</option>
            </select>
          </label>
        </div>
        <p className="footnote">When “Apply right away” is off, every task or change the assistant suggests waits for you to approve it. You can always talk in Arabic; tasks are written in English.</p>
      </section>

      <section className="section" style={{ gap: 6 }}>
        <h3 className="group-header">Notifications</h3>
        <div className="list">
          {isIOS() && !isStandalone() ? (
            <p className="row" style={{ color: '#6C6C70', fontSize: 15, padding: '12px 16px' }}>Open Khotta from its Home Screen icon to turn on notifications.</p>
          ) : subscribed ? (
            <>
              <div className="row"><span className="grow">On for this device</span><span className="value">✓</span></div>
              <button className="row link" onClick={test}>Send a Test Notification</button>
            </>
          ) : (
            <button className="row link" onClick={turnOn} disabled={perm === 'denied'}>
              {perm === 'denied' ? 'Blocked in iPhone Settings' : 'Turn On Notifications'}
            </button>
          )}
          <label className="row">
            <span className="grow">Morning brief</span>
            <select value={me.brief_hour} onChange={(e) => patch({ brief_hour: Number(e.target.value) })} aria-label="Morning brief time">
              {[6, 7, 8, 9, 10, 11, 12].map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
            </select>
          </label>
        </div>
        <p className="footnote">You get notified when a task is assigned to you, a day and two hours before it’s due, when it’s overdue, and when a task you were waiting on is done.</p>
      </section>

      <div className="list"><button className="row danger" onClick={signOut}>Sign Out</button></div>
    </main>
  )
}

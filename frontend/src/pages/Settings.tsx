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
  const [brain, setBrain] = useState('')
  useEffect(() => { api<{ brain: string }>('/api/ai/status').then((r) => setBrain(r.brain)).catch(() => {}) }, [])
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
          {brain && <div className="row"><span className="grow">Model</span><span className="value" style={{ maxWidth: '62%', textAlign: 'right' }}>{brain}</span></div>}
        </div>
        <p className="footnote">When “Apply right away” is off, every task or change the assistant suggests waits for you to approve it. You can always talk in Arabic; tasks are written in English.</p>
      </section>

      <section className="section" style={{ gap: 6 }}>
        <h3 className="group-header">Roasts 🔥</h3>
        <div className="list">
          <label className="row">
            <span className="grow">Roast me when I slack</span>
            <input type="checkbox" className="switch" role="switch" checked={!!me.roast_ok}
              onChange={(e) => patch({ roast_ok: e.target.checked }, e.target.checked ? 'Roasts on. Good luck 😈' : 'Roasts off')} />
          </label>
          {me.roast_ok && (
            <div className="row">
              <span className="grow">How hard</span>
              <div className="seg" role="radiogroup" aria-label="Roast level" style={{ width: 180 }}>
                {(['mild', 'spicy'] as const).map((l) => (
                  <button key={l} role="radio" aria-checked={me.roast_level === l} className={me.roast_level === l ? 'on' : ''}
                    onClick={() => patch({ roast_level: l })}>{l === 'mild' ? 'Mild' : 'Spicy 🌶️'}</button>
                ))}
              </div>
            </div>
          )}
        </div>
        <p className="footnote">When it's on, Khotta sends you a roast in Franko if you go quiet for 2 days with tasks due (1 day if one is overdue), at most once a day and never at night. Teammates can also tap 🔥 next to your name on the Team page. Roasts are about your tasks only.</p>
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

      <ClaudeConnector />

      <div className="list"><button className="row danger" onClick={signOut}>Sign Out</button></div>
    </main>
  )
}


function ClaudeConnector() {
  const { toast } = useApp()
  const [connected, setConnected] = useState(false)
  const [url, setUrl] = useState('')
  useEffect(() => { api<{ connected: boolean }>('/api/connector').then((r) => setConnected(r.connected)).catch(() => {}) }, [])

  async function make() {
    if (connected && !confirm('Make a new link? The old link stops working, so you’ll need to update it in Claude.')) return
    try { const r = await api<{ url: string }>('/api/connector', { method: 'POST' }); setUrl(r.url); setConnected(true) } catch (e) { toast((e as Error).message) }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(url); toast('Link copied') } catch { toast('Press and hold the link to copy it') }
  }
  async function revoke() {
    if (!confirm('Disconnect Claude? The link stops working right away.')) return
    try { await api('/api/connector', { method: 'DELETE' }); setConnected(false); setUrl(''); toast('Disconnected') } catch (e) { toast((e as Error).message) }
  }

  return (
    <section className="section" style={{ gap: 6 }}>
      <h3 className="group-header">Claude</h3>
      <div className="list icons">
        <div className="row">
          <span className="row-icon" style={{ background: '#D97757' }}><svg viewBox="0 0 24 24" width="17" height="17" fill="#fff" aria-hidden="true"><path d="M12 2l1.8 5.2L19 9l-5.2 1.8L12 16l-1.8-5.2L5 9l5.2-1.8L12 2Z" /></svg></span>
          <span className="grow">Claude connector</span>
          <span className="value">{connected ? 'Link made' : 'Off'}</span>
        </div>
        {url && (
          <button className="row" onClick={copy} style={{ alignItems: 'flex-start' }}>
            <span className="grow" style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 13, wordBreak: 'break-all', textAlign: 'left', userSelect: 'all' }}>{url}</span>
            <span className="text-btn" style={{ fontSize: 15, minHeight: 0, padding: 0 }}>Copy</span>
          </button>
        )}
        <button className="row link" onClick={make}>{connected ? 'Make a New Link' : 'Make a Connector Link'}</button>
        {connected && <button className="row danger" onClick={revoke}>Disconnect Claude</button>}
      </div>
      <p className="footnote">
        {url
          ? 'Copy this link now; it’s shown only once. In Claude, open Settings, then Connectors, tap Add custom connector, and paste it. Claude can then read and edit your projects as you, and asks before each change. Keep the link private.'
          : 'Lets Claude read your projects and plan or edit tasks for you, from the Claude app.'}
      </p>
    </section>
  )
}

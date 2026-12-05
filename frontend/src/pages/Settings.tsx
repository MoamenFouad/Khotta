import { useEffect, useState } from 'react'
import { api, type Me } from '../api'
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
      <header className="page-head"><h1>Settings</h1></header>

      <section className="settings-group">
        <h2>Assistant</h2>
        <label className="toggle-row">
          <span>
            <strong>Apply changes right away</strong>
            <small>When off, every task or change it suggests waits for your approval.</small>
          </span>
          <input type="checkbox" role="switch" checked={me.ai_auto_approve}
            onChange={(e) => patch({ ai_auto_approve: e.target.checked }, e.target.checked ? 'Changes apply right away' : 'Changes wait for your approval')} />
        </label>
        <label className="toggle-row">
          <span>
            <strong>Reply language</strong>
            <small>You can always talk in Arabic. Tasks are written in English either way.</small>
          </span>
          <select value={me.ai_language || 'en'} onChange={(e) => patch({ ai_language: e.target.value as Me['ai_language'] })} aria-label="Reply language">
            <option value="en">English</option>
            <option value="ar">Egyptian Arabic</option>
          </select>
        </label>
      </section>

      <section className="settings-group">
        <h2>Notifications</h2>
        {isIOS() && !isStandalone() ? (
          <p className="hint">On iPhone, notifications only work when you open Khotta from its Home Screen icon.</p>
        ) : subscribed ? (
          <div className="row-between">
            <span>On for this device</span>
            <button className="btn ghost small" onClick={test}>Send a test</button>
          </div>
        ) : (
          <div className="row-between">
            <span>{perm === 'denied' ? 'Blocked in device settings' : 'Off for this device'}</span>
            <button className="btn primary small" onClick={turnOn} disabled={perm === 'denied'}>Turn on</button>
          </div>
        )}
        <label className="toggle-row">
          <span>
            <strong>Morning brief</strong>
            <small>A notification with what’s on your plate today.</small>
          </span>
          <select value={me.brief_hour} onChange={(e) => patch({ brief_hour: Number(e.target.value) })} aria-label="Morning brief time">
            {[6, 7, 8, 9, 10, 11, 12].map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
          </select>
        </label>
      </section>

      <section className="settings-group">
        <h2>Account</h2>
        <label className="field"><span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== me.name && patch({ name })} />
        </label>
        <p className="hint">{me.email}</p>
        <button className="btn ghost wide" onClick={signOut}>Sign out</button>
      </section>
    </main>
  )
}

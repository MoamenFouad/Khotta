import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Me } from '../api'
import { Avatar, I, uploadPhoto } from '../components'
import { enablePush, isSubscribed, pushPermission } from '../push'
import { useApp } from '../store'
import { getTheme, setTheme, type ThemePick } from '../theme'
import { isIOS, isStandalone } from '../util'

function hourLabel(h: number) {
  if (h === 0) return '12 AM'
  if (h === 12) return '12 PM'
  return h < 12 ? `${h} AM` : `${h - 12} PM`
}

const REMIND_OPTIONS = [
  { v: 0, label: 'Off' },
  { v: 1, label: 'Every hour' },
  { v: 2, label: 'Every 2 hours' },
  { v: 3, label: 'Every 3 hours' },
  { v: 4, label: 'Every 4 hours' },
  { v: 6, label: 'Every 6 hours' },
]

/** The local times reminders would arrive, e.g. "9 AM, 1 PM, 5 PM and 9 PM". */
function reminderTimes(every: number, qs: number, qe: number) {
  if (!every) return ''
  const start = qs === qe ? 0 : qe
  const quiet = (h: number) => qs !== qe && (qs < qe ? h >= qs && h < qe : h >= qs || h < qe)
  const hours: number[] = []
  for (let k = 0; k < 24; k += every) {
    const h = (start + k) % 24
    if (!quiet(h)) hours.push(h)
  }
  const labels = hours.map(hourLabel)
  if (labels.length > 6) return `${labels.length} times a day, from ${labels[0]} to ${labels[labels.length - 1]}`
  return labels.length > 1 ? `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}` : labels[0] || ''
}

export default function Settings() {
  const [brain, setBrain] = useState('')
  useEffect(() => { api<{ brain: string }>('/api/ai/status').then((r) => setBrain(r.brain)).catch(() => {}) }, [])
  const { me, setMe, toast, signOut, refreshTeam } = useApp()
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
  async function preview() {
    try {
      const r = await api<{ sent: boolean; message?: string }>('/api/reminders/preview', { method: 'POST' })
      toast(r.sent ? 'Sent. Check your notifications.' : r.message || 'Nothing to remind you about right now.')
    } catch (e) { toast((e as Error).message) }
  }
  async function test() {
    try { await api('/api/push/test', { method: 'POST' }); toast('Sent. It should arrive in a few seconds.') } catch (e) { toast((e as Error).message) }
  }

  return (
    <main className="page">
      <div className="topbar"><Link to="/" className="pill-back"><I.back /><span>Today</span></Link></div>
      <h1 className="large-title">Settings</h1>

      <div className="list">
        <div className="row" style={{ padding: '12px 16px' }}>
          <label className="photo-pick" aria-label={me.photo_url ? 'Change your photo' : 'Add your photo'}>
            <Avatar id={me.id} name={me.name} size={56} photo={me.photo_url} />
            <span className="edit" aria-hidden="true"><I.camera size={12} /></span>
            <input type="file" accept="image/*" className="sr" onChange={async (e) => {
              const f = e.target.files?.[0]; e.target.value = ''
              if (!f) return
              try { setMe(await uploadPhoto<Me>('/api/auth/me/photo', f)); refreshTeam(); toast('Photo updated') } catch (err) { toast((err as Error).message) }
            }} />
          </label>
          <span className="grow" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <label><span className="sr">Your name</span>
              <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== me.name && patch({ name })}
                style={{ border: 0, padding: 0, fontSize: 20, fontWeight: 600, background: 'transparent', outline: 'none', width: '100%' }} />
            </label>
            <span style={{ fontSize: 15, color: 'var(--label2)' }}>{me.email}</span>
            {me.photo_url && (
              <button className="link-btn" style={{ alignSelf: 'flex-start' }} onClick={async () => {
                try { setMe(await api<Me>('/api/auth/me/photo', { method: 'DELETE' })); refreshTeam(); toast('Photo removed') } catch (err) { toast((err as Error).message) }
              }}>Remove photo</button>
            )}
          </span>
        </div>
      </div>

      <Appearance />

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
        {!me.roasts_available ? (
          <>
            <div className="list">
              <div className="row" aria-disabled="true">
                <span className="grow" style={{ color: 'var(--label2)' }}>Roast me when I slack</span>
                <span className="soon-badge">Coming soon</span>
              </div>
            </div>
            <p className="footnote">Soon Khotta will send you a playful roast in Franko when you go quiet with tasks due, and teammates will be able to roast you too. You choose whether to turn it on.</p>
          </>
        ) : (<>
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
        </>)}
      </section>

      <section className="section" style={{ gap: 6 }}>
        <h3 className="group-header">Notifications</h3>
        <div className="list">
          {isIOS() && !isStandalone() ? (
            <p className="row" style={{ color: 'var(--label2)', fontSize: 15, padding: '12px 16px' }}>Open Khotta from its Home Screen icon to turn on notifications.</p>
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

      <section className="section" style={{ gap: 6 }}>
        <h3 className="group-header">Reminders</h3>
        <div className="list">
          <label className="row">
            <span className="grow">Remind me</span>
            <select value={me.remind_every} aria-label="How often to remind me"
              onChange={(e) => { const v = Number(e.target.value); patch({ remind_every: v }, v ? 'Reminders updated' : 'Reminders off') }}>
              {REMIND_OPTIONS.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
            </select>
          </label>
          {me.remind_every > 0 && (
            <>
              <label className="row">
                <span className="grow">Quiet from</span>
                <select value={me.quiet_start} onChange={(e) => patch({ quiet_start: Number(e.target.value) })} aria-label="Quiet hours start">
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                </select>
              </label>
              <label className="row">
                <span className="grow">Quiet until</span>
                <select value={me.quiet_end} onChange={(e) => patch({ quiet_end: Number(e.target.value) })} aria-label="Quiet hours end">
                  {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
                </select>
              </label>
              <button className="row link" onClick={preview}>Send Me One Now</button>
            </>
          )}
        </div>
        <p className="footnote">
          {me.remind_every > 0
            ? `Around ${reminderTimes(me.remind_every, me.quiet_start, me.quiet_end)}, you get a short list of your tasks that are overdue, due in the next 2 days, or in progress. It’s skipped when there’s nothing to say or you’re already using Khotta.`
            : 'Turn this on to get a short list of your tasks that are overdue, due soon, or in progress, as often as you like.'}
        </p>
      </section>

      <AIConnector />

      <div className="list"><button className="row danger" onClick={signOut}>Sign Out</button></div>
    </main>
  )
}


const AI_APPS = [
  { id: 'claude', label: 'Claude', steps: 'In Claude, open Settings, then Connectors, tap Add custom connector, and paste the link.' },
  { id: 'chatgpt', label: 'ChatGPT', steps: 'In ChatGPT, open Settings, then Connectors (or Apps). Turn on Developer mode under Advanced if it asks, create a custom connector, paste the link and choose No authentication. On some ChatGPT plans it can only read, not change tasks.' },
  { id: 'gemini', label: 'Gemini', steps: 'In Gemini CLI on your computer, run this command, with your link at the end:' },
  { id: 'other', label: 'Other', steps: 'Cursor, VS Code and other apps that support MCP: add a remote MCP server of type HTTP and paste the link.' },
] as const

function AIConnector() {
  const { toast } = useApp()
  const [connected, setConnected] = useState(false)
  const [url, setUrl] = useState('')
  const [app, setApp] = useState<(typeof AI_APPS)[number]['id']>('claude')
  useEffect(() => { api<{ connected: boolean }>('/api/connector').then((r) => setConnected(r.connected)).catch(() => {}) }, [])

  async function make() {
    if (connected && !confirm('Make a new link? The old link stops working, so you’ll need to paste the new one in your AI apps.')) return
    try { const r = await api<{ url: string }>('/api/connector', { method: 'POST' }); setUrl(r.url); setConnected(true) } catch (e) { toast((e as Error).message) }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(url); toast('Link copied') } catch { toast('Press and hold the link to copy it') }
  }
  async function revoke() {
    if (!confirm('Disconnect all AI apps? The link stops working right away.')) return
    try { await api('/api/connector', { method: 'DELETE' }); setConnected(false); setUrl(''); toast('Disconnected') } catch (e) { toast((e as Error).message) }
  }
  const chosen = AI_APPS.find((a) => a.id === app) || AI_APPS[0]

  return (
    <section className="section" style={{ gap: 6 }}>
      <h3 className="group-header">AI connector</h3>
      <div className="list icons">
        <div className="row">
          <span className="row-icon" style={{ background: 'var(--hero)' }}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0V7ZM12 17v5" /></svg></span>
          <span className="grow">AI connector</span>
          <span className="value">{connected ? 'Link made' : 'Off'}</span>
        </div>
        {url && (
          <button className="row" onClick={copy} style={{ alignItems: 'flex-start' }}>
            <span className="grow" style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 13, wordBreak: 'break-all', textAlign: 'left', userSelect: 'all' }}>{url}</span>
            <span className="text-btn" style={{ fontSize: 15, minHeight: 0, padding: 0 }}>Copy</span>
          </button>
        )}
        <button className="row link" onClick={make}>{connected ? 'Make a New Link' : 'Make a Connector Link'}</button>
        {connected && <button className="row danger" onClick={revoke}>Disconnect All AI Apps</button>}
      </div>
      <p className="footnote">
        {url ? 'Copy this link now; it’s shown only once. Keep it private: whoever has it can read and change your projects as you. '
          : 'Lets an AI app like Claude, ChatGPT or Gemini read your projects and plan or edit tasks for you. '}
        Most apps ask before each change.
      </p>
      <div className="seg" role="tablist" aria-label="Which AI app" style={{ margin: '6px 0 0' }}>
        {AI_APPS.map((a) => (
          <button key={a.id} type="button" role="tab" aria-selected={app === a.id} className={app === a.id ? 'on' : ''} onClick={() => setApp(a.id)}>{a.label}</button>
        ))}
      </div>
      <div className="footnote" role="tabpanel" aria-label={`Set up ${chosen.label}`}>
        {chosen.steps}
        {chosen.id === 'gemini' && (
          <code style={{ display: 'block', marginTop: 6, padding: '8px 10px', borderRadius: 8, background: 'var(--fill)', color: 'var(--label)',
            fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12, wordBreak: 'break-all', userSelect: 'all' }}>
            gemini mcp add --transport http khotta {url || 'YOUR-LINK'}
          </code>
        )}
      </div>
    </section>
  )
}

function Appearance() {
  const [pick, setPick] = useState<ThemePick>(getTheme)
  const choose = (v: ThemePick) => { setPick(v); setTheme(v) }
  const options: { v: ThemePick; label: string }[] = [{ v: 'system', label: 'System' }, { v: 'light', label: 'Light' }, { v: 'dark', label: 'Dark' }]
  return (
    <section className="section" style={{ gap: 6 }}>
      <h3 className="group-header">Appearance</h3>
      <div className="list">
        <div className="row">
          <div className="seg tall" role="radiogroup" aria-label="Appearance" style={{ flex: 1 }}>
            {options.map((o) => (
              <button key={o.v} role="radio" aria-checked={pick === o.v} className={pick === o.v ? 'on' : ''} onClick={() => choose(o.v)}>{o.label}</button>
            ))}
          </div>
        </div>
      </div>
      <p className="footnote">System follows your phone. This is saved on this device.</p>
    </section>
  )
}

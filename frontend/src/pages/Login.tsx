import { useState } from 'react'
import { api, type Me } from '../api'
import { useApp } from '../store'
import { isIOS, isStandalone } from '../util'

export default function Login() {
  const { signIn } = useApp()
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setErr('')
    setBusy(true)
    try {
      const body = mode === 'login' ? { email, password } : { name, email, password, invite_code: code }
      const r = await api<{ token: string; user: Me }>(`/api/auth/${mode}`, { body })
      signIn(r.token, r.user)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login">
      <div className="app-icon" aria-hidden="true"><span /><span /><span /><i /></div>
      <div>
        <h1 className="large-title">Plan with your squad</h1>
        <p className="login-lede">Send a voice note in Franko. Khotta turns it into tasks, owners and deadlines.</p>
      </div>

      <div className="seg tall" role="radiogroup" aria-label="Join or sign in">
        <button type="button" role="radio" aria-checked={mode === 'register'} className={mode === 'register' ? 'on' : ''} onClick={() => { setMode('register'); setErr('') }}>Join a team</button>
        <button type="button" role="radio" aria-checked={mode === 'login'} className={mode === 'login' ? 'on' : ''} onClick={() => { setMode('login'); setErr('') }}>Sign in</button>
      </div>

      <form onSubmit={submit} className="login-form">
        {mode === 'register' && <label><span className="sr">Your name</span><input className="field2" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="name" required /></label>}
        <label><span className="sr">Email</span><input className="field2" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" autoComplete="email" autoCapitalize="none" required /></label>
        <label><span className="sr">Password</span><input className="field2" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password"
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={6} required /></label>
        {mode === 'register' && <label><span className="sr">Team code</span><input className="field2" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Team code" autoCapitalize="none" required /></label>}
        {err && <p className="form-error" role="alert">{err}</p>}
        <button className="btn primary wide" style={{ marginTop: 4 }} disabled={busy}>{mode === 'login' ? 'Sign in' : 'Join the team'}</button>
      </form>

      <p className="s" style={{ textAlign: 'center' }}>
        {isIOS() && !isStandalone() ? 'In Safari, tap Share, then “Add to Home Screen” to get reminders' : 'Add Khotta to your Home Screen to get reminders'}
      </p>
    </main>
  )
}

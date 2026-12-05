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
      <div className="login-mark" aria-hidden>
        <span /><span /><span /><i />
      </div>
      <h1 className="login-title">Khotta</h1>
      <p className="login-sub">Say what needs doing. Khotta splits it across your team and reminds everyone.</p>

      {isIOS() && !isStandalone() && (
        <p className="install-hint">
          On iPhone, notifications only work from the Home Screen app: tap Share in Safari, then “Add to Home Screen”, and open Khotta from the icon.
        </p>
      )}

      <form className="login-form" onSubmit={submit}>
        {mode === 'register' && (
          <label className="field"><span>Your name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
          </label>
        )}
        <label className="field"><span>Email</span>
          <input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        </label>
        <label className="field"><span>Password</span>
          <input type="password" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={6} required />
        </label>
        {mode === 'register' && (
          <label className="field"><span>Team code</span>
            <input dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} required />
          </label>
        )}
        {err && <p className="form-error" role="alert">{err}</p>}
        <button className="btn primary wide" disabled={busy}>{mode === 'login' ? 'Sign in' : 'Create account'}</button>
      </form>

      <button className="link-btn" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr('') }}>
        {mode === 'login' ? 'New here? Create an account with your team code' : 'Have an account? Sign in'}
      </button>
    </main>
  )
}

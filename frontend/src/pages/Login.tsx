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

  const sep = <div className="hairline" style={{ marginLeft: 16 }} />

  return (
    <main className="login">
      <div className="app-icon" aria-hidden="true"><span /><span /><span /><i /></div>
      <div>
        <h1 className="large-title">Khotta</h1>
        <p style={{ fontSize: 17, color: 'var(--label2)', marginTop: 4, lineHeight: '23px' }}>Say what needs doing. Khotta splits it across your team and reminds everyone.</p>
      </div>

      {isIOS() && !isStandalone() && (
        <div className="banner">On iPhone, tap Share in Safari, then “Add to Home Screen”, and open Khotta from the icon. Notifications only work there.</div>
      )}

      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="list">
          {mode === 'register' && (<>
            <label><span className="sr">Your name</span><input className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="name" required /></label>
            {sep}
          </>)}
          <label><span className="sr">Email</span><input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" autoComplete="email" autoCapitalize="none" required /></label>
          {sep}
          <label><span className="sr">Password</span><input className="field" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={6} required /></label>
          {mode === 'register' && (<>
            {sep}
            <label><span className="sr">Team code</span><input className="field" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Team code" autoCapitalize="none" required /></label>
          </>)}
        </div>
        {err && <p className="form-error" role="alert">{err}</p>}
        <button className="btn primary wide" style={{ height: 50, borderRadius: 14, fontSize: 17 }} disabled={busy}>{mode === 'login' ? 'Sign In' : 'Create Account'}</button>
      </form>

      <button className="text-btn" style={{ alignSelf: 'center' }} onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr('') }}>
        {mode === 'login' ? 'New here? Create an account' : 'Have an account? Sign in'}
      </button>
    </main>
  )
}

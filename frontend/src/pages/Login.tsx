import { useEffect, useRef, useState } from 'react'
import { api, ApiError, type Me } from '../api'
import { mountApple, mountGoogle, type Providers, type SocialResult } from '../social'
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
  const [providers, setProviders] = useState<Providers>({ google: null, apple: null })
  const [needCode, setNeedCode] = useState<SocialResult | null>(null) // signed in with Google or Apple, new to the team
  const googleBox = useRef<HTMLDivElement>(null)
  const codeRef = useRef(code)
  codeRef.current = code

  useEffect(() => { api<Providers>('/api/auth/providers').then(setProviders).catch(() => {}) }, [])

  async function social(r: SocialResult, invite = codeRef.current) {
    setErr('')
    setBusy(true)
    try {
      const out = await api<{ token: string; user: Me }>('/api/auth/social', {
        body: { provider: r.provider, id_token: r.idToken, name: r.name || null, invite_code: invite.trim() || null } })
      signIn(out.token, out.user)
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) { setNeedCode(r); setMode('register') }
      else setErr((e as Error).message)
    } finally { setBusy(false) }
  }
  const socialRef = useRef(social)
  socialRef.current = social

  useEffect(() => {
    if (providers.google && googleBox.current) {
      mountGoogle(googleBox.current, providers.google, (r) => socialRef.current(r)).catch((e) => setErr((e as Error).message))
    }
  }, [providers.google])
  useEffect(() => {
    if (!providers.apple) return
    let off: (() => void) | undefined
    mountApple(providers.apple, (r) => socialRef.current(r), setErr).then((f) => { off = f }).catch((e) => setErr((e as Error).message))
    return () => off?.()
  }, [providers.apple])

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

      {needCode ? (
        <form className="login-form" onSubmit={(e) => { e.preventDefault(); social(needCode, code) }}>
          <p className="s" style={{ margin: 0 }}>You’re new here. Enter your team’s code to join it.</p>
          <label><span className="sr">Team code</span><input className="field2" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Team code" autoCapitalize="none" autoFocus required /></label>
          {err && <p className="form-error" role="alert">{err}</p>}
          <button className="btn primary wide" disabled={busy || !code.trim()}>Join the team</button>
          <button type="button" className="text-btn" onClick={() => { setNeedCode(null); setErr('') }}>Back</button>
        </form>
      ) : <>
      {(providers.google || providers.apple) && (
        <div className="social-col">
          {providers.apple && <div id="appleid-signin" className="apple-btn" data-color="black" data-border="false" data-type="continue" data-mode="center-align" data-height="44" data-border-radius="20" />}
          {providers.google && <div ref={googleBox} className="google-btn" />}
          <p className="or"><span>or with email</span></p>
        </div>
      )}
      <form onSubmit={submit} className="login-form">
        {mode === 'register' && <label><span className="sr">Your name</span><input className="field2" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="name" required /></label>}
        <label><span className="sr">Email</span><input className="field2" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" autoComplete="email" autoCapitalize="none" required /></label>
        <label><span className="sr">Password</span><input className="field2" type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password"
          autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={6} required /></label>
        {mode === 'register' && <label><span className="sr">Team code</span><input className="field2" value={code} onChange={(e) => setCode(e.target.value)} placeholder="Team code" autoCapitalize="none" required /></label>}
        {err && <p className="form-error" role="alert">{err}</p>}
        <button className="btn primary wide" style={{ marginTop: 4 }} disabled={busy}>{mode === 'login' ? 'Sign in' : 'Join the team'}</button>
      </form>
      </>}

      <p className="s" style={{ textAlign: 'center' }}>
        {isIOS() && !isStandalone() ? 'In Safari, tap Share, then “Add to Home Screen” to get reminders' : 'Add Khotta to your Home Screen to get reminders'}
      </p>
    </main>
  )
}

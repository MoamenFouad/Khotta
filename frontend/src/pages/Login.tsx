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
      <h1 className="login-title">خطة</h1>
      <p className="login-sub">قول اللي عايز تعمله، وهي تقسمه عليكم وتفكركم بيه.</p>

      {isIOS() && !isStandalone() && (
        <p className="install-hint">
          عشان الإشعارات تشتغل على الآيفون: من Safari دوس على زرار المشاركة وبعدين «Add to Home Screen»، وافتحها من الأيقونة.
        </p>
      )}

      <form className="login-form" onSubmit={submit}>
        {mode === 'register' && (
          <label className="field"><span>اسمك</span>
            <input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required />
          </label>
        )}
        <label className="field"><span>الإيميل</span>
          <input type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required />
        </label>
        <label className="field"><span>الباسورد</span>
          <input type="password" dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={6} required />
        </label>
        {mode === 'register' && (
          <label className="field"><span>كود الفريق</span>
            <input dir="ltr" value={code} onChange={(e) => setCode(e.target.value)} required />
          </label>
        )}
        {err && <p className="form-error" role="alert">{err}</p>}
        <button className="btn primary wide" disabled={busy}>{mode === 'login' ? 'ادخل' : 'اعمل حساب'}</button>
      </form>

      <button className="link-btn" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr('') }}>
        {mode === 'login' ? 'أول مرة؟ اعمل حساب بكود الفريق' : 'عندك حساب؟ ادخل'}
      </button>
    </main>
  )
}

import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, type Me } from '../api'
import { Avatar, I, ProjectIcon, Spinner, uploadPhoto } from '../components'
import { useApp } from '../store'

interface Stats {
  finished_total: number
  finished_week: number
  on_time_pct: number | null
  open: number
  hours_week: number
  projects: { id: number; name: string; thumb_url: string | null; my_role: string | null; task_count: number; done_count: number }[]
}

/** You: photo and name, how your week is going, your projects, and your account. Settings is its own page. */
export default function Profile() {
  const { me, setMe, toast, signOut, refreshTeam } = useApp()
  const nav = useNavigate()
  const [name, setName] = useState(me?.name || '')
  const [stats, setStats] = useState<Stats | null>(null)
  const [pwOpen, setPwOpen] = useState(false)
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => { api<Stats>('/api/auth/me/stats').then(setStats).catch((e) => toast(e.message)) }, [toast])
  if (!me) return null

  async function saveName() {
    if (!name.trim() || name.trim() === me!.name) { setName(me!.name); return }
    try { setMe(await api<Me>('/api/auth/me', { method: 'PATCH', body: { name: name.trim() } })); refreshTeam(); toast('Name saved') }
    catch (e) { toast((e as Error).message) }
  }
  async function changePassword(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      await api('/api/auth/me/password', { body: { current: cur, new: next } })
      toast('Password saved'); setCur(''); setNext(''); setPwOpen(false)
      if (me && me.has_password === false) setMe({ ...me, has_password: true })
    } catch (err) { toast((err as Error).message) } finally { setBusy(false) }
  }

  return (
    <main className="page">
      <div className="nav-bar">
        <Link to="/" className="pill-back"><I.back /><span>Today</span></Link>
        <h1>Profile</h1>
        <Link to="/settings" className="round-btn" style={{ justifySelf: 'end' }} aria-label="Settings"><I.gear size={22} /></Link>
      </div>

      <div className="prof-head">
        <label className="photo-pick big" aria-label={me.photo_url ? 'Change your photo' : 'Add your photo'}>
          <Avatar id={me.id} name={me.name} size={96} photo={me.photo_url} />
          <span className="edit" aria-hidden="true"><I.camera size={14} /></span>
          <input type="file" accept="image/*" className="sr" onChange={async (e) => {
            const f = e.target.files?.[0]; e.target.value = ''
            if (!f) return
            try { setMe(await uploadPhoto<Me>('/api/auth/me/photo', f)); refreshTeam(); toast('Photo updated') } catch (err) { toast((err as Error).message) }
          }} />
        </label>
        <label className="prof-name"><span className="sr">Your name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }} dir="auto" />
        </label>
        <p className="s">{me.email}</p>
        {me.photo_url && (
          <button className="link-btn" style={{ fontSize: 13, marginTop: 4 }} onClick={async () => {
            try { setMe(await api<Me>('/api/auth/me/photo', { method: 'DELETE' })); refreshTeam(); toast('Photo removed') } catch (err) { toast((err as Error).message) }
          }}>Remove photo</button>
        )}
      </div>

      {!stats ? <Spinner /> : (
        <>
          <div className="tiles prof-tiles">
            <div className="tile"><span className="num">{stats.finished_week}</span><span className="cap">Done this week</span></div>
            <div className="tile"><span className="num">{stats.on_time_pct === null ? 'n/a' : `${stats.on_time_pct}%`}</span><span className="cap">On time</span></div>
            <div className="tile"><span className="num">{stats.open}</span><span className="cap">{stats.hours_week ? `Open, ${Math.round(stats.hours_week)} h this week` : 'Open'}</span></div>
          </div>
          <p className="footnote" style={{ marginTop: -8 }}>{stats.finished_total} {stats.finished_total === 1 ? 'task' : 'tasks'} finished since you joined.</p>

          <section className="section">
            <p className="lbl">Your projects</p>
            {stats.projects.length === 0 ? <p className="footnote">You're not in a project yet.</p> : (
              <div className="list">
                {stats.projects.map((p) => (
                  <button key={p.id} className="row" style={{ minHeight: 60, '--inset': '64px' } as React.CSSProperties} onClick={() => nav(`/projects/${p.id}`)}>
                    <ProjectIcon project={p} size={36} />
                    <span className="grow" style={{ display: 'flex', flexDirection: 'column' }}>
                      <span className="t one-line">{p.name}</span>
                      <span className="s">{p.my_role === 'admin' ? 'Admin' : 'Member'}, {p.task_count ? `${p.done_count} of ${p.task_count} done` : 'no tasks yet'}</span>
                    </span>
                    <I.chev />
                  </button>
                ))}
              </div>
            )}
          </section>
        </>
      )}

      <section className="section">
        <p className="lbl">Account</p>
        <div className="list">
          <button className="row" onClick={() => setPwOpen(!pwOpen)} aria-expanded={pwOpen}>
            <span className="grow">{me.has_password === false ? 'Set a password' : 'Change password'}</span><I.chev />
          </button>
          {pwOpen && (
            <form className="pw-form" onSubmit={changePassword}>
              {me.has_password !== false && <input className="field2" type="password" autoComplete="current-password" placeholder="Current password" value={cur} onChange={(e) => setCur(e.target.value)} required />}
              <input className="field2" type="password" autoComplete="new-password" placeholder="New password, 6 characters or more" minLength={6} value={next} onChange={(e) => setNext(e.target.value)} required />
              <button className="btn primary" disabled={busy}>Save password</button>
            </form>
          )}
          <button className="row" style={{ color: 'var(--red-text)' }} onClick={signOut}>Sign out</button>
        </div>
      </section>
    </main>
  )
}

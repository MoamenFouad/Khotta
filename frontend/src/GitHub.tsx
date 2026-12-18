import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type GitHubStatus, type GitHubSync } from './api'
import { SrcIcon } from './Source'
import { useApp } from './store'
import { ago, plural } from './util'

const FRESH_MS = 10 * 60 * 1000 // GitHub's sign-in link from the server is good for 15 minutes

/** Settings: connect GitHub so issues assigned to you, review requests and mentions come in as tasks. */
export function GitHubSection() {
  const { toast } = useApp()
  const [st, setSt] = useState<GitHubStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const link = useRef<{ url: string; at: number } | null>(null)

  const refresh = async () => setSt(await api<GitHubStatus>('/api/github'))

  async function prepare() {
    try { link.current = { ...(await api<{ url: string }>('/api/github/start', { body: {} })), at: Date.now() } } catch { link.current = null }
  }

  useEffect(() => {
    api<GitHubStatus>('/api/github').then((s) => { setSt(s); if (s.available && !s.connected) prepare() }).catch(() => {})
    // GitHub's window tells us when it's done; on iPhone it may not, so look again when Khotta comes back.
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.data?.khotta !== 'github') return
      refresh().catch(() => {})
      if (e.data.ok) toast('GitHub connected')
    }
    const onBack = () => { if (document.visibilityState === 'visible') refresh().catch(() => {}) }
    window.addEventListener('message', onMsg)
    document.addEventListener('visibilitychange', onBack)
    return () => { window.removeEventListener('message', onMsg); document.removeEventListener('visibilitychange', onBack) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!st?.available) return null

  async function connect() {
    // Open the window during the tap (Safari blocks popups opened later), then point it at GitHub.
    const fresh = link.current && Date.now() - link.current.at < FRESH_MS ? link.current.url : null
    const w = window.open(fresh || 'about:blank', 'khotta-github', 'width=520,height=720')
    if (fresh) { link.current = null; prepare(); return }
    try {
      const { url } = await api<{ url: string }>('/api/github/start', { body: {} })
      if (w) w.location.href = url
      else location.href = url
    } catch (e) { w?.close(); toast((e as Error).message) }
  }

  async function sync() {
    if (busy) return
    setBusy(true)
    try {
      const r = await api<GitHubSync>('/api/github/sync', { body: {} })
      setSt(r.status)
      const bits = [r.added && `${plural(r.added, 'new task')}`, r.done && `${r.done} done on GitHub`].filter(Boolean)
      toast(bits.length ? bits.join(', ') : 'Everything’s up to date')
    } catch (e) { toast((e as Error).message); refresh().catch(() => {}) }
    setBusy(false)
  }

  async function disconnect() {
    if (!confirm('Disconnect GitHub? Your GitHub project and its tasks stay.')) return
    try { setSt(await api<GitHubStatus>('/api/github/connect', { method: 'DELETE' })); prepare(); toast('GitHub disconnected') }
    catch (e) { toast((e as Error).message) }
  }

  return (
    <section className="section" id="github" style={{ gap: 6 }}>
      <h3 className="group-header">GitHub</h3>
      <div className="list icons">
        <div className="row">
          <span className="row-icon" style={{ background: 'var(--hero)', color: '#fff' }}>{SrcIcon.github(18)}</span>
          <span className="grow">Issues and reviews</span>
          <span className="value">{st.connected ? `@${st.login}` : 'Off'}</span>
        </div>
        {st.connected ? (
          <>
            {st.project_id && <Link className="row link" to={`/projects/${st.project_id}`}>Open GitHub {st.login}</Link>}
            <button className="row link" onClick={sync} disabled={busy}>{busy ? 'Checking…' : 'Check Now'}</button>
            <button className="row danger" onClick={disconnect}>Disconnect GitHub</button>
          </>
        ) : (
          <button className="row link" onClick={connect}>Connect GitHub</button>
        )}
      </div>
      <p className="footnote">
        {st.error && `Last check didn’t work: ${st.error} `}
        {st.connected
          ? `${plural(st.open, 'open task')} from GitHub. ${st.last_sync ? `Checked ${ago(st.last_sync).toLowerCase()}. ` : ''}Khotta checks every few minutes and when you open the app. Closed, merged or reviewed on GitHub marks the task done.`
          : 'Issues assigned to you, pull requests waiting for your review and @mentions become tasks in a project of your own, with a notification for each new one. GitHub asks to let Khotta read your repositories, private ones too; Khotta only reads.'}
      </p>
    </section>
  )
}

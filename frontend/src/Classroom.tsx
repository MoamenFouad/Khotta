import { useEffect, useRef, useState } from 'react'
import { api, type ClassroomCourse, type ClassroomStatus, type ClassroomSync, type Project } from './api'
import { I, Sheet, SheetNav } from './components'
import { classroomCode, classroomToken, preloadGoogle, type Providers } from './social'
import { useApp } from './store'
import { ago, plural } from './util'

/** Settings: pull Google Classroom deadlines in as tasks. With automatic sync the server keeps the connection;
 *  without it, a one-hour Google token lives only in memory for this visit. */
export function ClassroomSection() {
  const { toast } = useApp()
  const [st, setSt] = useState<ClassroomStatus | null>(null)
  const [clientId, setClientId] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [courses, setCourses] = useState<ClassroomCourse[] | null>(null)
  const tok = useRef<string | null>(null)

  useEffect(() => {
    api<ClassroomStatus>('/api/classroom').then(setSt).catch(() => {})
    api<Providers>('/api/auth/providers').then((p) => {
      setClientId(p.google)
      // Load Google's script now, so the tap opens the popup straight away (Safari blocks late popups).
      if (p.google) preloadGoogle().catch(() => {})
    }).catch(() => {})
  }, [])

  if (!st?.available || !clientId) return null

  function said(r: ClassroomSync) {
    const bits = [r.added && `${plural(r.added, 'new deadline')} added`, r.updated && `${r.updated} updated`,
      r.done && `${r.done} marked done`].filter(Boolean)
    return bits.length ? bits.join(', ') : 'Everything’s up to date'
  }

  const refresh = async () => setSt(await api<ClassroomStatus>('/api/classroom'))

  /** One sync, by whichever way this server and person are set up. Call it from a tap: it may open Google. */
  async function pull(connect = false): Promise<ClassroomSync> {
    if (st!.auto && !connect) return api<ClassroomSync>('/api/classroom/sync', { body: {} })
    if (st!.auto_available) {
      const code = await classroomCode(clientId!, st!.scopes)
      return api<ClassroomSync>('/api/classroom/connect', { body: { code }, headers: { 'X-Requested-With': 'XmlHttpRequest' } })
    }
    if (!tok.current) tok.current = await classroomToken(clientId!, st!.scopes, st!.aliases)
    try {
      return await api<ClassroomSync>('/api/classroom/sync', { body: { access_token: tok.current } })
    } catch (e) {
      tok.current = null  // expired or refused: ask Google again next time
      throw e
    }
  }

  async function sync(pick = false, connect = false) {
    if (busy) return
    setBusy(true)
    try {
      const r = await pull(connect)
      await refresh()
      if (!r.courses.length) toast('No classes found in this Google account')
      else if (pick || r.courses.some((c) => !c.decided)) setCourses(r.courses)
      else toast(said(r))
    } catch (e) { toast((e as Error).message); refresh().catch(() => {}) }
    setBusy(false)
  }

  async function saved(links: { course_id: string; course_name: string; project_id: number | null; new_project: boolean }[]) {
    setCourses(null)
    setBusy(true)
    try {
      const auto = (await api<ClassroomStatus>('/api/classroom')).auto
      if (!auto && !tok.current) tok.current = await classroomToken(clientId!, st!.scopes, st!.aliases)
      await api('/api/classroom/links', { method: 'PUT', body: { links } })
      const r = await api<ClassroomSync>('/api/classroom/sync', { body: auto ? {} : { access_token: tok.current } })
      await refresh()
      toast(said(r))
    } catch (e) { tok.current = null; toast((e as Error).message) }
    setBusy(false)
  }

  async function disconnect() {
    if (!confirm('Stop syncing Classroom automatically? Tasks already imported stay.')) return
    try { setSt(await api<ClassroomStatus>('/api/classroom/connect', { method: 'DELETE' })); toast('Automatic sync is off') }
    catch (e) { toast((e as Error).message) }
  }

  const value = st.auto ? 'Automatic' : st.linked ? plural(st.linked, 'class') : 'Off'
  return (
    <section className="section" id="classroom" style={{ gap: 6 }}>
      <h3 className="group-header">Google Classroom</h3>
      <div className="list icons">
        <div className="row">
          <span className="row-icon" style={{ background: 'var(--hero)' }}>
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4M8.5 13a3.5 3.5 0 0 1 7 0" /><circle cx="12" cy="8.5" r="1.8" />
            </svg>
          </span>
          <span className="grow">Deadlines from Classroom</span>
          <span className="value">{value}</span>
        </div>
        <button className="row link" onClick={() => sync()} disabled={busy}>{busy ? 'Syncing…' : st.linked || st.auto ? 'Sync Now' : 'Connect Google Classroom'}</button>
        {st.auto_available && !st.auto && (st.linked > 0 || st.skipped > 0) && (
          <button className="row link" onClick={() => sync(false, true)} disabled={busy}>Turn On Automatic Sync</button>
        )}
        {(st.linked > 0 || st.skipped > 0) && <button className="row link" onClick={() => sync(true)} disabled={busy}>Choose Classes</button>}
        {st.auto && <button className="row danger" onClick={disconnect}>Stop Automatic Sync</button>}
      </div>
      <p className="footnote">
        {st.error && `Last automatic sync didn’t work: ${st.error} `}
        {st.last_sync
          ? `${st.auto ? 'Syncs by itself every 3 hours. ' : ''}Last synced ${ago(st.last_sync).toLowerCase()}. ${plural(st.tasks, 'task')} from Classroom. `
          : 'Every assignment becomes a task in the project you pick for its class, with its due date if it has one. '}
        Khotta only reads your classes and coursework. Turning work in on Classroom marks your part done.
      </p>
      <CoursePicker courses={courses} onCancel={() => setCourses(null)} onSave={saved} />
    </section>
  )
}

type Choice = string  // a project id, "new" or "skip"

function CoursePicker({ courses, onCancel, onSave }: {
  courses: ClassroomCourse[] | null
  onCancel: () => void
  onSave: (links: { course_id: string; course_name: string; project_id: number | null; new_project: boolean }[]) => void
}) {
  const [projects, setProjects] = useState<Project[]>([])
  const [pick, setPick] = useState<Record<string, Choice>>({})
  useEffect(() => {
    if (!courses) return
    api<Project[]>('/api/projects').then(setProjects).catch(() => {})
    setPick(Object.fromEntries(courses.map((c) => [c.id,
      c.project_id ? String(c.project_id) : c.skipped ? 'skip' : c.suggested_project_id ? String(c.suggested_project_id) : 'new'])))
  }, [courses])

  function save() {
    onSave((courses || []).map((c) => {
      const v = pick[c.id] || 'skip'
      return { course_id: c.id, course_name: c.name, project_id: /^\d+$/.test(v) ? Number(v) : null, new_project: v === 'new' }
    }))
  }

  return (
    <Sheet open={!!courses} onClose={onCancel}>
      <SheetNav title="Your Classes" onCancel={onCancel} onDone={save} />
      <div className="sheet-body">
        <section className="section">
          <p className="footnote">Pick the project each class’s deadlines go into. Teammates who link the same class share the same tasks.</p>
          <div className="list">
            {(courses || []).map((c) => (
              <label key={c.id} className="row two-line class-row">
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="t2 clamp2">{c.name}</span>
                  <span className="s one-line">{c.section || (c.suggested_project_id && !c.decided ? 'A teammate linked this class' : 'Google Classroom')}</span>
                </span>
                <span className="pick">
                  <select value={pick[c.id] || 'skip'} aria-label={`Project for ${c.name}`}
                    onChange={(e) => setPick((p) => ({ ...p, [c.id]: e.target.value }))}>
                    {projects.map((p) => <option key={p.id} value={String(p.id)}>{p.name}</option>)}
                    <option value="new">New project</option>
                    <option value="skip">Skip</option>
                  </select><I.chev />
                </span>
              </label>
            ))}
          </div>
        </section>
      </div>
    </Sheet>
  )
}

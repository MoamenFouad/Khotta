import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api, type Project, type Summary } from '../api'
import { Avatar, AvatarStack, Empty, I, LoadError, ProjectIcon, Sheet, SheetNav, Spinner, uploadPhoto, useRefreshOnReturn } from '../components'
import { useApp } from '../store'
import { PROJECT_COLORS, daysLeft, dueLabel, fromLocalInput } from '../util'

export function deadlineText(iso: string | null) {
  const d = daysLeft(iso)
  if (d === null) return 'No deadline'
  if (d < 0) return `Deadline passed (${dueLabel(iso)})`
  if (d === 0) return 'Due today'
  if (d === 1) return 'Due tomorrow'
  return `${d} days left`
}

/** "Ends Thu 10 Dec, on track", "Ends Mon 14 Dec, 2 tasks late", "No deadline, 3 open" */
function projectLine(p: Project) {
  const open = p.task_count - p.done_count
  const tail = p.late_count ? `${p.late_count} ${p.late_count === 1 ? 'task' : 'tasks'} late`
    : p.task_count && open === 0 ? 'all done' : p.task_count ? 'on track' : 'no tasks yet'
  if (!p.deadline) return `No deadline, ${p.task_count ? `${open} open` : 'no tasks yet'}${p.late_count ? `, ${tail}` : ''}`
  const d = new Date(p.deadline)
  const left = daysLeft(p.deadline) ?? 0
  const when = `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'short' })}`
  return `${left < 0 ? 'Ended' : 'Ends'} ${when}, ${tail}`
}

export default function Projects() {
  const { toast, team, me } = useApp()
  const nav = useNavigate()
  const [list, setList] = useState<Project[] | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [archived, setArchived] = useState(false)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [deadline, setDeadline] = useState('')
  const [color, setColor] = useState(PROJECT_COLORS[0])
  const [members, setMembers] = useState<number[]>([])
  const [idea, setIdea] = useState('')
  const [photo, setPhoto] = useState<File | null>(null)
  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo])

  const load = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([api<Project[]>(`/api/projects${archived ? '?archived=true' : ''}`), api<Summary>('/api/team/summary')])
      setList(p); setSummary(s); setLoadErr(null)
    } catch (e) { setLoadErr((e as Error).message) }
  }, [archived])
  useEffect(() => { load() }, [load])
  useRefreshOnReturn(load)

  // /projects?new=1 (from an empty Chats page) opens New project straight away.
  const [params, setParams] = useSearchParams()
  useEffect(() => {
    if (params.get('new') === '1' && list) { openCreate(); setParams({}, { replace: true }) }
  }, [params, list]) // eslint-disable-line react-hooks/exhaustive-deps

  function openCreate() {
    setName(''); setDeadline(''); setIdea(''); setPhoto(null); setColor(PROJECT_COLORS[(list?.length || 0) % PROJECT_COLORS.length])
    setMembers((team?.people || []).map((p) => p.id).filter((id) => id !== me?.id))
    setCreating(true)
  }

  /** Empty project: make it and open it. Plan it with Khotta: make it, then hand the idea to Khotta to plan. */
  async function create(plan: boolean) {
    if (!name.trim()) { toast('Give the project a name'); return }
    if (plan && !idea.trim()) { toast('Write the idea so Khotta can plan it'); return }
    try {
      const p = await api<Project>('/api/projects', { body: { name, deadline: fromLocalInput(deadline), color, member_ids: members, description: idea.trim() } })
      if (photo) { try { await uploadPhoto(`/api/projects/${p.id}/photo`, photo) } catch (e) { toast((e as Error).message) } }
      setCreating(false)
      if (plan) {
        const people = (team?.people || []).filter((x) => members.includes(x.id) || x.id === me?.id).map((x) => x.name.split(' ')[0]).join(', ')
        const q = `I just made the project "${name.trim()}" (project id ${p.id}, it already exists, so plan inside it). Plan its tasks${deadline ? ` for the deadline ${new Date(deadline).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''} with ${people}. The idea: ${idea.trim()}`
        nav(`/assistant?q=${encodeURIComponent(q)}`)
      } else nav(`/projects/${p.id}`)
    } catch (e) { toast((e as Error).message) }
  }

  const shown = (list || []).filter((p) => (archived || p.status === 'active'))
  const my = summary?.my

  const tiles = [
    { name: 'Due today', num: my?.due_today ?? 0, to: '/tasks/today', dot: false },
    { name: 'Overdue', num: my?.overdue ?? 0, to: '/tasks/overdue', dot: (my?.overdue ?? 0) > 0 },
    { name: 'Assigned to me', num: my?.open ?? 0, to: '/tasks/mine', dot: false },
    { name: 'Needs review', num: summary?.team.review_waiting ?? 0, to: '/tasks/review', dot: (summary?.team.review_waiting ?? 0) > 0 },
  ]

  return (
    <main className="page">
      <div className="page-head" style={{ marginTop: 8, alignItems: 'center' }}>
        <h1 className="large-title">Projects</h1>
        <button className="round-btn" onClick={openCreate} aria-label="New project"><I.plus /></button>
      </div>

      {/* Your lists (due today, overdue, mine, review) moved to Today; Projects is just projects. */}
      <div className="tiles two" style={{ display: 'none' }}>
        {tiles.map((t) => (
          <Link key={t.name} to={t.to} className={`tile ${t.dot ? 'alert' : ''} ${t.num === 0 ? 'zero' : ''}`}>
            <span className="num">{summary ? t.num : '\u00a0'}</span>
            <span className="cap">{t.name}</span>
            {t.dot && <span className="coral-dot" style={{ position: 'absolute', top: 22, right: 18 }} aria-hidden="true" />}
          </Link>
        ))}
      </div>

      <section className="section">
        <p className="lbl">{archived ? 'All projects' : 'Active'}</p>
        {!list && (loadErr ? <LoadError message={loadErr} onRetry={() => { setLoadErr(null); load() }} /> : <Spinner />)}
        {list && shown.length === 0 && (
          <Empty title="No projects yet" icon={<I.folder size={26} />}
            action={<button className="btn primary small" onClick={openCreate}>New project</button>}>
            Make one, or tell Khotta what it is and when it’s due.
          </Empty>
        )}
        {shown.length > 0 && (
          <div className="list">
            {shown.map((p) => {
              const pct = p.task_count ? Math.round((p.done_count / p.task_count) * 100) : 0
              return (
                <Link key={p.id} to={`/projects/${p.id}`} className="proj-row" style={p.status === 'archived' ? { opacity: 0.55 } : undefined}>
                  <ProjectIcon project={p} size={48} />
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span className="pname one-line" dir="auto">{p.name}</span>
                    <span className={`s one-line ${p.late_count ? 'late' : ''}`}>{projectLine(p)}</span>
                    <span className={`pbar ${p.late_count ? 'late' : ''}`} aria-hidden="true"><i style={{ width: `${p.task_count ? Math.max(pct, 3) : 0}%` }} /></span>
                  </span>
                  <AvatarStack ids={p.members.map((m) => m.user_id).filter((id) => id !== me?.id).concat(me ? [me.id] : []).reverse()} size={22} max={3} />
                </Link>
              )
            })}
          </div>
        )}
      </section>

      <button className="text-btn" style={{ alignSelf: 'center', color: 'var(--label2)', fontSize: 13 }} onClick={() => setArchived(!archived)}>
        {archived ? 'Hide archived projects' : 'Show archived projects'}
      </button>

      <Sheet open={creating} onClose={() => setCreating(false)}>
        <SheetNav title="New project" onCancel={() => setCreating(false)} />
        <div className="sheet-body np">
          <label className="np-photo" aria-label="Add a photo">
            <span className="np-circle">
              {photoUrl ? <img src={photoUrl} alt="" /> : (name.trim()[0]?.toUpperCase() || <span className="np-ph" aria-hidden="true"><I.camera size={26} /></span>)}
              {(photoUrl || name.trim()) && <span className="edit" aria-hidden="true"><I.camera size={14} /></span>}
            </span>
            <span className="s">{photo ? 'Change photo' : 'Add photo'}</span>
            <input type="file" accept="image/*" className="sr" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) setPhoto(f) }} />
          </label>

          <label className="np-field"><span className="lbl">Name</span>
            <input className="field2" value={name} onChange={(e) => setName(e.target.value)} placeholder="Graduation project" autoFocus dir="auto" />
          </label>
          <label className="np-field"><span className="lbl">Deadline</span>
            <input className="field2" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} aria-label="Deadline" />
          </label>
          <div className="np-field"><span className="lbl">People</span>
            <div className="people-chips">
              {me && <span className="pchip2 on"><Avatar id={me.id} name={me.name} size={24} />{me.name.split(' ')[0]}</span>}
              {(team?.people || []).filter((p) => p.id !== me?.id).map((p) => {
                const on = members.includes(p.id)
                return (
                  <button key={p.id} type="button" className={`pchip2 ${on ? 'on' : ''}`} aria-pressed={on}
                    onClick={() => setMembers((m) => (m.includes(p.id) ? m.filter((x) => x !== p.id) : [...m, p.id]))}>
                    <Avatar id={p.id} name={p.name} size={24} />{p.name.split(' ')[0]}
                  </button>
                )
              })}
            </div>
          </div>
          <label className="np-field"><span className="lbl">The idea</span>
            <textarea className="field2 area" rows={3} value={idea} onChange={(e) => setIdea(e.target.value)} dir="auto"
              placeholder="Smart parking app: ESP32 sensors, a mobile app and a dashboard for the guards" />
          </label>
          <div style={{ height: 80 }} />
        </div>
        <div className="sv-actions">
          <button className="btn" onClick={() => create(false)}>Empty project</button>
          <button className="btn primary" style={{ flex: 1 }} onClick={() => create(true)}>Plan it with Khotta</button>
        </div>
      </Sheet>
    </main>
  )
}


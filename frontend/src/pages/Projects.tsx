import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, type Project, type Summary } from '../api'
import { AvatarStack, Empty, I, ProjectIcon, Sheet, SheetNav, Spinner } from '../components'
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
  const [summary, setSummary] = useState<Summary | null>(null)
  const [archived, setArchived] = useState(false)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [deadline, setDeadline] = useState('')
  const [color, setColor] = useState(PROJECT_COLORS[0])
  const [members, setMembers] = useState<number[]>([])

  const load = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([api<Project[]>(`/api/projects${archived ? '?archived=true' : ''}`), api<Summary>('/api/team/summary')])
      setList(p); setSummary(s)
    } catch (e) { toast((e as Error).message) }
  }, [archived, toast])
  useEffect(() => { load() }, [load])

  function openCreate() {
    setName(''); setDeadline(''); setColor(PROJECT_COLORS[(list?.length || 0) % PROJECT_COLORS.length])
    setMembers((team?.people || []).map((p) => p.id).filter((id) => id !== me?.id))
    setCreating(true)
  }

  async function create() {
    if (!name.trim()) { toast('Give the project a name'); return }
    try {
      const p = await api<Project>('/api/projects', { body: { name, deadline: fromLocalInput(deadline), color, member_ids: members } })
      setCreating(false)
      nav(`/projects/${p.id}`)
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
      <div className="page-head" style={{ marginTop: 44, alignItems: 'center' }}>
        <h1 className="large-title">Projects</h1>
        <button className="round-btn" onClick={openCreate} aria-label="New project"><I.plus /></button>
      </div>

      <div className="tiles two">
        {tiles.map((t) => (
          <Link key={t.name} to={t.to} className="tile">
            <span className="num">{t.num}</span>
            <span className="cap">{t.name}</span>
            {t.dot && <span className="coral-dot" style={{ position: 'absolute', top: 22, right: 18 }} aria-hidden="true" />}
          </Link>
        ))}
      </div>

      <section className="section">
        <p className="lbl">{archived ? 'All projects' : 'Active'}</p>
        {!list && <Spinner />}
        {list && shown.length === 0 && (
          <Empty title="No projects yet">Tap + to make one, or tell Khotta what it is and when it’s due.</Empty>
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
                    <span className="pbar" aria-hidden="true"><i style={{ width: `${p.task_count ? Math.max(pct, 3) : 0}%` }} /></span>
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
        <SheetNav title="New Project" onCancel={() => setCreating(false)} onDone={create} />
        <div className="sheet-body">
          <div className="card" style={{ alignItems: 'center', borderRadius: 12 }}>
            <span className="proj-ic" style={{ width: 72, height: 72, fontSize: 32, background: color }}>{name.trim()[0]?.toUpperCase() || '?'}</span>
            <label style={{ width: '100%' }}><span className="sr">Project name</span>
              <input className="title-input" style={{ textAlign: 'center', background: 'var(--fill)', borderRadius: 10 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Project name" autoFocus />
            </label>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
              {PROJECT_COLORS.map((c) => (
                <button key={c} type="button" aria-label={`Color ${c}`} aria-pressed={c === color} onClick={() => setColor(c)}
                  style={{ width: 36, height: 36, borderRadius: 18, border: 0, background: c, boxShadow: c === color ? '0 0 0 3px var(--card), 0 0 0 5px #A39A8B' : 'none' }} />
              ))}
            </div>
          </div>
          <div className="list">
            <label className="row"><span className="grow">Deadline</span>
              <input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} aria-label="Deadline" />
            </label>
          </div>
          <div className="section" style={{ gap: 6 }}>
            <h3 className="group-header">People</h3>
            <div className="list">
              {(team?.people || []).filter((p) => p.id !== me?.id).map((p) => (
                <button key={p.id} className="row" role="checkbox" aria-checked={members.includes(p.id)}
                  onClick={() => setMembers((m) => (m.includes(p.id) ? m.filter((x) => x !== p.id) : [...m, p.id]))}>
                  <span className="grow">{p.name}</span>
                  {members.includes(p.id) && <I.check color="var(--link)" />}
                </button>
              ))}
            </div>
            <p className="footnote">You’ll be the admin. You can make others admins later.</p>
          </div>
        </div>
      </Sheet>
    </main>
  )
}


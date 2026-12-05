import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, type Project } from '../api'
import { Avatar, Empty, Sheet, Spinner } from '../components'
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

export default function Projects() {
  const { toast, team, me, people } = useApp()
  const nav = useNavigate()
  const [list, setList] = useState<Project[] | null>(null)
  const [archived, setArchived] = useState(false)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [deadline, setDeadline] = useState('')
  const [color, setColor] = useState(PROJECT_COLORS[0])
  const [members, setMembers] = useState<number[]>([])

  const load = useCallback(async () => {
    try { setList(await api<Project[]>(`/api/projects${archived ? '?archived=true' : ''}`)) } catch (e) { toast((e as Error).message) }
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

  const shown = list?.filter((p) => archived || p.status === 'active')

  return (
    <main className="page">
      <header className="page-head row">
        <h1>Projects</h1>
        <button className="btn primary small" onClick={openCreate}>New project</button>
      </header>

      {!list && <Spinner />}
      {shown && shown.length === 0 && (
        <Empty title="No projects yet">
          <p>Create one here, or tap the mic and tell the assistant what it is and when it’s due.</p>
        </Empty>
      )}

      <div className="stack">
        {shown?.map((p) => {
          const pct = p.task_count ? Math.round((p.done_count / p.task_count) * 100) : 0
          const d = daysLeft(p.deadline)
          return (
            <Link key={p.id} to={`/projects/${p.id}`} className={`project-card ${p.status === 'archived' ? 'archived' : ''}`}
              style={{ ['--pc' as string]: p.color }}>
              <span className="project-top">
                <span className="project-name" dir="auto">{p.name}</span>
                {p.my_role === 'admin' && <span className="role-tag">Admin</span>}
              </span>
              <span className={`project-deadline ${d !== null && d <= 3 ? 'near' : ''}`}>{deadlineText(p.deadline)}</span>
              <span className="progress" aria-label={`${pct}% done`}><i style={{ width: `${pct}%` }} /></span>
              <span className="project-foot">
                <span>{p.done_count} of {p.task_count} done</span>
                <span className="avatars">
                  {p.members.map((m) => <Avatar key={m.user_id} id={m.user_id} name={people[m.user_id]?.name} size={22} />)}
                </span>
              </span>
            </Link>
          )
        })}
      </div>

      <button className="link-btn center" onClick={() => setArchived(!archived)}>
        {archived ? 'Hide archived projects' : 'Show archived projects'}
      </button>

      <Sheet open={creating} onClose={() => setCreating(false)} title="New project">
        <label className="field"><span>Name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Guest Housing System" autoFocus />
        </label>
        <label className="field"><span>Deadline</span>
          <input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
        </label>
        <div className="field"><span>Color</span>
          <div className="swatches">
            {PROJECT_COLORS.map((c) => (
              <button key={c} type="button" className={`swatch ${c === color ? 'on' : ''}`} style={{ background: c }}
                aria-label={`Color ${c}`} aria-pressed={c === color} onClick={() => setColor(c)} />
            ))}
          </div>
        </div>
        <div className="field"><span>Who’s on it</span>
          <div className="chips">
            {(team?.people || []).filter((p) => p.id !== me?.id).map((p) => (
              <button key={p.id} type="button" className={`chip ${members.includes(p.id) ? 'on' : ''}`} aria-pressed={members.includes(p.id)}
                onClick={() => setMembers((m) => (m.includes(p.id) ? m.filter((x) => x !== p.id) : [...m, p.id]))}>
                {p.name}
              </button>
            ))}
          </div>
          <small className="hint">You’ll be the admin. You can make others admins later.</small>
        </div>
        <div className="sheet-actions">
          <button className="btn primary" onClick={create}>Create project</button>
        </div>
      </Sheet>
    </main>
  )
}

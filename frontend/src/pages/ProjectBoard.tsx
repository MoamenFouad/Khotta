import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, type ProjectDetail, type Status, type Task } from '../api'
import { Avatar, Sheet, Spinner, TaskCard } from '../components'
import { TaskSheet } from '../TaskSheet'
import { useApp } from '../store'
import { STATUSES, STATUS_LABEL, fromLocalInput, toLocalInput } from '../util'
import { deadlineText } from './Projects'

export default function ProjectBoard() {
  const { id } = useParams()
  const pid = Number(id)
  const [search, setSearch] = useSearchParams()
  const nav = useNavigate()
  const { me, toast, team } = useApp()
  const [data, setData] = useState<ProjectDetail | null>(null)
  const [mineOnly, setMineOnly] = useState(false)
  const [sheetTask, setSheetTask] = useState<Task | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [newStatus, setNewStatus] = useState<Status>('todo')
  const [settingsOpen, setSettingsOpen] = useState(false)

  const load = useCallback(async () => {
    try { setData(await api<ProjectDetail>(`/api/projects/${pid}`)) } catch (e) { toast((e as Error).message); nav('/projects') }
  }, [pid, toast, nav])
  useEffect(() => { load() }, [load])

  // Deep link from notifications: /projects/3?task=12
  useEffect(() => {
    const tid = Number(search.get('task'))
    if (!tid || !data) return
    const t = data.tasks.find((x) => x.id === tid)
    if (t) { setSheetTask(t); setSheetOpen(true) }
    search.delete('task')
    setSearch(search, { replace: true })
  }, [data, search, setSearch])

  const columns = useMemo(() => {
    const out: Record<Status, Task[]> = { backlog: [], todo: [], in_progress: [], review: [], done: [] }
    data?.tasks.filter((t) => !mineOnly || t.assignee_id === me?.id).forEach((t) => out[t.status].push(t))
    return out
  }, [data, mineOnly, me])

  if (!data) return <main className="page"><Spinner /></main>
  const { project, members, tasks } = data
  const isAdmin = project.my_role === 'admin'
  const pct = project.task_count ? Math.round((project.done_count / project.task_count) * 100) : 0

  return (
    <main className="page board-page" style={{ ['--pc' as string]: project.color }}>
      <header className="board-head">
        <button className="icon-btn back" onClick={() => nav('/projects')} aria-label="Back">←</button>
        <div className="board-title">
          <h1 dir="auto">{project.name}</h1>
          <p>{deadlineText(project.deadline)}, {pct}% done</p>
        </div>
        <button className="icon-btn" onClick={() => setSettingsOpen(true)} aria-label="Project settings">⋯</button>
      </header>
      <span className="progress thin"><i style={{ width: `${pct}%` }} /></span>

      <div className="board-tools">
        <div className="seg" role="radiogroup" aria-label="Filter">
          <button role="radio" aria-checked={!mineOnly} className={!mineOnly ? 'on' : ''} onClick={() => setMineOnly(false)}>All</button>
          <button role="radio" aria-checked={mineOnly} className={mineOnly ? 'on' : ''} onClick={() => setMineOnly(true)}>Mine</button>
        </div>
        <span className="avatars">{members.map((m) => <Avatar key={m.id} id={m.id} name={m.name} size={26} />)}</span>
      </div>

      <div className="board" aria-label="Pipeline">
        {STATUSES.map((s) => (
          <section key={s} className={`column s-${s}`} aria-label={STATUS_LABEL[s]}>
            <header className="column-head">
              <h2>{STATUS_LABEL[s]}</h2>
              <span className="count">{columns[s].length}</span>
              {s !== 'done' && (
                <button className="icon-btn add" aria-label={`Add to ${STATUS_LABEL[s]}`}
                  onClick={() => { setSheetTask(null); setNewStatus(s); setSheetOpen(true) }}>+</button>
              )}
            </header>
            <div className="stack">
              {columns[s].map((t) => (
                <TaskCard key={t.id} task={t} onOpen={() => { setSheetTask(t); setSheetOpen(true) }} />
              ))}
              {columns[s].length === 0 && <p className="column-empty">Empty</p>}
            </div>
          </section>
        ))}
      </div>

      <TaskSheet open={sheetOpen} onClose={() => setSheetOpen(false)} projectId={pid} task={sheetTask}
        members={members} tasks={tasks} isAdmin={isAdmin} defaultStatus={newStatus} onChanged={load} />

      <ProjectSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} data={data} isAdmin={isAdmin}
        teamPeople={team?.people || []} onChanged={load} onDeleted={() => nav('/projects')} />
    </main>
  )
}

function ProjectSettings({ open, onClose, data, isAdmin, teamPeople, onChanged, onDeleted }: {
  open: boolean; onClose: () => void; data: ProjectDetail; isAdmin: boolean
  teamPeople: { id: number; name: string }[]; onChanged: () => void; onDeleted: () => void
}) {
  const { toast, me } = useApp()
  const p = data.project
  const [name, setName] = useState(p.name)
  const [deadline, setDeadline] = useState(toLocalInput(p.deadline))

  useEffect(() => { if (open) { setName(p.name); setDeadline(toLocalInput(p.deadline)) } }, [open, p])

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast(ok); onChanged() } catch (e) { toast((e as Error).message) }
  }

  const memberIds = data.members.map((m) => m.id)
  const outside = teamPeople.filter((x) => !memberIds.includes(x.id))

  return (
    <Sheet open={open} onClose={onClose} title="Project">
      {isAdmin ? (
        <>
          <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="field"><span>Deadline</span>
            <input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </label>
          <button className="btn primary" onClick={() => run(() => api(`/api/projects/${p.id}`, {
            method: 'PATCH', body: { name, deadline: fromLocalInput(deadline) } }), 'Saved')}>Save</button>
        </>
      ) : (
        <p className="hint">Only admins can edit the project and manage people.</p>
      )}

      <h3 className="sheet-sub">People</h3>
      <ul className="member-list">
        {data.members.map((m) => (
          <li key={m.id}>
            <Avatar id={m.id} name={m.name} size={30} />
            <span className="grow">{m.name}{m.id === me?.id ? ' (you)' : ''}</span>
            {isAdmin ? (
              <>
                <select value={m.role} aria-label={`Role for ${m.name}`}
                  onChange={(e) => run(() => api(`/api/projects/${p.id}/members`, { method: 'PUT', body: { user_id: m.id, role: e.target.value } }), 'Updated')}>
                  <option value="admin">Admin</option>
                  <option value="member">Member</option>
                </select>
                {m.id !== me?.id && (
                  <button className="icon-btn" aria-label={`Remove ${m.name}`}
                    onClick={() => confirm(`Remove ${m.name} from this project?`) && run(() => api(`/api/projects/${p.id}/members/${m.id}`, { method: 'DELETE' }), 'Removed')}>✕</button>
                )}
              </>
            ) : <span className="role-tag">{m.role === 'admin' ? 'Admin' : 'Member'}</span>}
          </li>
        ))}
      </ul>
      {isAdmin && outside.length > 0 && (
        <div className="chips">
          {outside.map((x) => (
            <button key={x.id} className="chip" onClick={() => run(() => api(`/api/projects/${p.id}/members`, { method: 'PUT', body: { user_id: x.id, role: 'member' } }), `${x.name} added`)}>
              + {x.name}
            </button>
          ))}
        </div>
      )}

      {isAdmin && (
        <div className="sheet-actions split">
          <button className="btn ghost" onClick={() => run(() => api(`/api/projects/${p.id}`, {
            method: 'PATCH', body: { status: p.status === 'active' ? 'archived' : 'active' } }), p.status === 'active' ? 'Project archived' : 'Project restored')}>
            {p.status === 'active' ? 'Archive project' : 'Restore project'}
          </button>
          <button className="btn danger ghost" onClick={async () => {
            if (!confirm(`Delete “${p.name}” and all its tasks? This can’t be undone.`)) return
            try { await api(`/api/projects/${p.id}`, { method: 'DELETE' }); toast('Project deleted'); onDeleted() } catch (e) { toast((e as Error).message) }
          }}>Delete project</button>
        </div>
      )}
    </Sheet>
  )
}

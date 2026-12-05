import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, type ProjectDetail, type Status, type Task } from '../api'
import { Avatar, I, Sheet, SheetNav, Spinner, TaskRow } from '../components'
import { TaskSheet } from '../TaskSheet'
import { useApp } from '../store'
import { STATUSES, STATUS_COLOR, STATUS_LABEL, daysLeft, dueState, shortDate, fromLocalInput, shortAgo, toLocalInput } from '../util'

interface Act { id: number; user_id: number | null; task_id: number | null; action: string; detail: string; created_at: string }

export default function ProjectBoard() {
  const { id } = useParams()
  const pid = Number(id)
  const [search, setSearch] = useSearchParams()
  const nav = useNavigate()
  const { me, toast, team, people, refreshTeam } = useApp()
  const [data, setData] = useState<ProjectDetail | null>(null)
  const [acts, setActs] = useState<Act[]>([])
  const [mineOnly, setMineOnly] = useState(false)
  const [stage, setStage] = useState<Status | null>(null)
  const [sheetTask, setSheetTask] = useState<Task | null>(null)
  const [sheetOpen, setSheetOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const load = useCallback(async () => {
    try {
      const [d, a] = await Promise.all([api<ProjectDetail>(`/api/projects/${pid}`), api<Act[]>(`/api/projects/${pid}/activity`)])
      setData(d); setActs(a)
    } catch (e) { toast((e as Error).message); nav('/projects') }
  }, [pid, toast, nav])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    const tid = Number(search.get('task'))
    if (!tid || !data) return
    const t = data.tasks.find((x) => x.id === tid)
    if (t) { setSheetTask(t); setSheetOpen(true) }
    search.delete('task')
    setSearch(search, { replace: true })
  }, [data, search, setSearch])

  const visible = useMemo(() => (data?.tasks || []).filter((t) => !mineOnly || t.assignee_id === me?.id), [data, mineOnly, me])
  const byStage = useMemo(() => {
    const out: Record<Status, Task[]> = { backlog: [], todo: [], in_progress: [], review: [], done: [] }
    visible.forEach((t) => out[t.status].push(t))
    return out
  }, [visible])
  const current: Status = stage || (['in_progress', 'todo', 'review', 'backlog', 'done'] as Status[]).find((s) => byStage[s].length) || 'todo'

  if (!data) return <main className="page"><Spinner /></main>
  const { project, members, tasks } = data
  const isAdmin = project.my_role === 'admin'
  const titleOf = (tid: number | null) => tasks.find((t) => t.id === tid)?.title
  const blocksCount = (t: Task) => tasks.filter((x) => x.depends_on.includes(t.id) && x.status !== 'done').length
  const overdue = tasks.filter((t) => dueState(t.due_at, t.status === 'done') === 'overdue').length
  const waiting = tasks.filter((t) => t.blocked && t.status !== 'done')
  const left = daysLeft(project.deadline)
  const counts = STATUSES.map((s) => ({ s, n: tasks.filter((t) => t.status === s).length }))

  async function toggle(t: Task) {
    try {
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status: t.status === 'done' ? 'todo' : 'done' } })
      load(); refreshTeam()
    } catch (e) { toast((e as Error).message) }
  }
  const openTask = (t: Task | null) => { setSheetTask(t); setSheetOpen(true) }

  const actText = (a: Act) => {
    const who = a.user_id === me?.id ? 'You' : (people[a.user_id || 0]?.name || 'Someone').split(' ')[0]
    const t = titleOf(a.task_id) ? `“${titleOf(a.task_id)}”` : 'a task'
    if (a.action === 'task_moved') {
      const to = a.detail.split('->')[1] as Status
      return to === 'done' ? `${who} finished ${t}` : `${who} moved ${t} to ${STATUS_LABEL[to]}`
    }
    if (a.action === 'task_created') return `${who} added ${t}`
    if (a.action === 'task_assigned') return `${who} reassigned ${t}`
    if (a.action === 'task_deleted') return `${who} deleted “${a.detail}”`
    if (a.action === 'project_created') return `${who} created the project`
    return `${who} updated the project`
  }

  return (
    <main className="page">
      <div className="topbar">
        <button className="pill-back" onClick={() => nav('/projects')} aria-label="Back to Projects"><I.back /><span>Projects</span></button>
        <div className="right"><button className="round-btn" onClick={() => setSettingsOpen(true)} aria-label="Project settings"><I.more /></button></div>
      </div>

      <div className="proj-head">
        <span className="ic" style={{ background: project.color }}>{project.name.trim()[0]?.toUpperCase()}</span>
        <div style={{ minWidth: 0 }}>
          <h1 dir="auto">{project.name}</h1>
          <p>{isAdmin ? 'You’re the admin' : 'Member'} · {members.length} {members.length === 1 ? 'person' : 'people'}</p>
        </div>
      </div>

      <div className="tiles">
        <div className="tile">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#34C759" /><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="num">{counts[4].n}</span><span className="cap">Done</span>
        </div>
        <div className="tile">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#FF9500" /><path d="M12 7v5l3 2" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" /></svg>
          <span className="num">{counts[2].n}</span><span className="cap">In progress</span>
        </div>
        <div className="tile">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#FF3B30" /><path d="M12 7v6M12 16.5v.5" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" /></svg>
          <span className="num">{overdue}</span><span className="cap">Overdue</span>
        </div>
      </div>

      <div className="card" style={{ borderRadius: 14 }}>
        <div className="row-between">
          <span style={{ fontWeight: 600 }}>{project.deadline ? `Deadline ${shortDate(project.deadline)}` : 'No deadline'}</span>
          {left !== null && <span style={{ fontSize: 15, fontWeight: 600, color: left <= 3 ? '#D70015' : '#6C6C70' }}>
            {left < 0 ? 'Passed' : left === 0 ? 'Today' : `${left} ${left === 1 ? 'day' : 'days'} left`}</span>}
        </div>
        <div className="stack-bar" role="img" aria-label={counts.map((c) => `${c.n} ${STATUS_LABEL[c.s]}`).join(', ')}>
          {[...counts].reverse().map((c) => c.n > 0 && <span key={c.s} style={{ flex: c.n, background: STATUS_COLOR[c.s] }} />)}
        </div>
        <div className="legend">{[...counts].reverse().map((c) => <span key={c.s}><i style={{ background: STATUS_COLOR[c.s] }} />{STATUS_LABEL[c.s]} {c.n}</span>)}</div>
        <div className="hairline" />
        <div className="row-between">
          <span className="avatars">{members.map((m) => <Avatar key={m.id} id={m.id} name={m.name} size={30} />)}</span>
          <div className="seg" role="radiogroup" aria-label="Show" style={{ width: 130 }}>
            <button role="radio" aria-checked={!mineOnly} className={!mineOnly ? 'on' : ''} onClick={() => setMineOnly(false)}>All</button>
            <button role="radio" aria-checked={mineOnly} className={mineOnly ? 'on' : ''} onClick={() => setMineOnly(true)}>Mine</button>
          </div>
        </div>
      </div>

      <div className="pills" role="tablist" aria-label="Stage">
        {STATUSES.map((s) => (
          <button key={s} role="tab" aria-selected={current === s} className={`pill ${current === s ? 'on' : ''}`} onClick={() => setStage(s)}>
            {STATUS_LABEL[s]} <span className="c">{byStage[s].length}</span>
          </button>
        ))}
      </div>

      <div className="list">
        {byStage[current].map((t) => (
          <TaskRow key={t.id} task={t} rich showAssignee blocks={blocksCount(t)} onOpen={() => openTask(t)} onToggle={() => toggle(t)} />
        ))}
        {byStage[current].length === 0 && <p className="empty-row">Nothing in {STATUS_LABEL[current]}{mineOnly ? ' for you' : ''}.</p>}
        {current !== 'done' && (
          <button className="row link" onClick={() => openTask(null)} style={{ minHeight: 48 }}>
            <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#0066DB" /><path d="M12 7v10M7 12h10" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" /></svg>
            New Task
          </button>
        )}
      </div>

      {waiting.length > 0 && (
        <section className="section" style={{ gap: 6 }}>
          <h3 className="group-header">Waiting on other tasks</h3>
          <div className="list icons">
            {waiting.map((t) => (
              <button key={t.id} className="row" style={{ padding: '10px 16px' }} onClick={() => openTask(t)}>
                <span className="row-icon" style={{ width: 28, height: 28, background: '#AF52DE' }}><I.lock size={16} /></span>
                <span className="grow" style={{ display: 'flex', flexDirection: 'column' }}>
                  <span dir="auto">{t.title}</span>
                  <span style={{ fontSize: 15, color: '#6C6C70' }}>Starts when {t.depends_on.map(titleOf).filter(Boolean).join(' and ')} {t.depends_on.length > 1 ? 'are' : 'is'} done</span>
                </span>
                <Avatar id={t.assignee_id} name={people[t.assignee_id || 0]?.name} size={28} />
              </button>
            ))}
          </div>
        </section>
      )}

      {acts.length > 0 && (
        <section className="section" style={{ gap: 6 }}>
          <h3 className="group-header">Activity</h3>
          <div className="card" style={{ borderRadius: 12, gap: 12 }}>
            {acts.slice(0, 5).map((a) => (
              <div key={a.id} style={{ display: 'flex', gap: 10, fontSize: 15, lineHeight: '20px' }}>
                <span style={{ flex: 'none', width: 8, height: 8, marginTop: 6, borderRadius: 4, background: a.action === 'task_moved' ? STATUS_COLOR[(a.detail.split('->')[1] as Status)] || '#C7C7CC' : '#5856D6' }} />
                <span style={{ flex: 1 }} dir="auto">{actText(a)}</span>
                <span style={{ fontSize: 13, color: '#6C6C70' }}>{shortAgo(a.created_at)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <TaskSheet open={sheetOpen} onClose={() => setSheetOpen(false)} projectId={pid} task={sheetTask}
        members={members} tasks={tasks} isAdmin={isAdmin} defaultStatus={current === 'done' ? 'todo' : current} onChanged={() => { load(); refreshTeam() }} />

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
    <Sheet open={open} onClose={onClose}>
      <SheetNav title="Project" onCancel={onClose}
        onDone={isAdmin ? () => run(() => api(`/api/projects/${p.id}`, { method: 'PATCH', body: { name, deadline: fromLocalInput(deadline) } }), 'Saved').then(onClose) : undefined} />
      <div className="sheet-body">
        {isAdmin ? (
          <div className="list">
            <label style={{ display: 'block', padding: '0 16px' }}><span className="sr">Name</span>
              <input className="title-input" value={name} onChange={(e) => setName(e.target.value)} dir="auto" />
            </label>
            <label className="row"><span className="grow">Deadline</span>
              <input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} aria-label="Deadline" />
            </label>
          </div>
        ) : <p className="footnote">Only admins can edit the project and manage people.</p>}

        <div className="section" style={{ gap: 6 }}>
          <h3 className="group-header">People</h3>
          <div className="list">
            {data.members.map((m) => (
              <div key={m.id} className="row" style={{ '--inset': '58px' } as React.CSSProperties}>
                <Avatar id={m.id} name={m.name} size={30} />
                <span className="grow">{m.name}{m.id === me?.id ? ' (you)' : ''}</span>
                {isAdmin ? (
                  <>
                    <select value={m.role} aria-label={`Role for ${m.name}`}
                      onChange={(e) => run(() => api(`/api/projects/${p.id}/members`, { method: 'PUT', body: { user_id: m.id, role: e.target.value } }), 'Updated')}>
                      <option value="admin">Admin</option><option value="member">Member</option>
                    </select>
                    {m.id !== me?.id && (
                      <button className="round-btn gray plain" style={{ width: 32, height: 32 }} aria-label={`Remove ${m.name}`}
                        onClick={() => confirm(`Remove ${m.name} from this project?`) && run(() => api(`/api/projects/${p.id}/members/${m.id}`, { method: 'DELETE' }), 'Removed')}>
                        <I.close size={14} />
                      </button>
                    )}
                  </>
                ) : <span className="value">{m.role === 'admin' ? 'Admin' : 'Member'}</span>}
              </div>
            ))}
            {isAdmin && outside.map((x) => (
              <button key={x.id} className="row link"
                onClick={() => run(() => api(`/api/projects/${p.id}/members`, { method: 'PUT', body: { user_id: x.id, role: 'member' } }), `${x.name} added`)}>
                <I.plus size={20} />Add {x.name}
              </button>
            ))}
          </div>
        </div>

        {isAdmin && (
          <div className="list">
            <button className="row link" onClick={() => run(() => api(`/api/projects/${p.id}`, {
              method: 'PATCH', body: { status: p.status === 'active' ? 'archived' : 'active' } }), p.status === 'active' ? 'Project archived' : 'Project restored')}>
              {p.status === 'active' ? 'Archive Project' : 'Restore Project'}
            </button>
            <button className="row danger" onClick={async () => {
              if (!confirm(`Delete “${p.name}” and all its tasks? This can’t be undone.`)) return
              try { await api(`/api/projects/${p.id}`, { method: 'DELETE' }); toast('Project deleted'); onDeleted() } catch (e) { toast((e as Error).message) }
            }}>Delete Project</button>
          </div>
        )}
      </div>
    </Sheet>
  )
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, type ProjectDetail, type Status, type Task } from '../api'
import { Avatar, AvatarStack, I, ProjectIcon, Sheet, SheetNav, Spinner, TaskRow, assigneesOf, isDoneFor, uploadPhoto, viewStatus } from '../components'
import { TaskSheet } from '../TaskSheet'
import { Timeline } from '../Timeline'
import { useApp } from '../store'
import { STATUSES, STATUS_COLOR, STATUS_LABEL, daysLeft, dueState, shortDate, fromLocalInput, shortAgo, toLocalInput } from '../util'

type View = 'list' | 'board' | 'timeline'
const VIEW_KEY = 'khotta.projectView'
const readView = (): View => { try { return (localStorage.getItem(VIEW_KEY) as View) || 'list' } catch { return 'list' } }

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
  const [view, setViewState] = useState<View>(readView)
  const [version, setVersion] = useState(0)
  const boardRef = useRef<HTMLDivElement>(null)
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v) } catch { /* private mode */ } }

  const load = useCallback(async () => {
    try {
      const [d, a] = await Promise.all([api<ProjectDetail>(`/api/projects/${pid}`), api<Act[]>(`/api/projects/${pid}/activity`)])
      setData(d); setActs(a); setVersion((v) => v + 1)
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

  const visible = useMemo(() => (data?.tasks || []).filter((t) => !mineOnly || (!!me && assigneesOf(t).includes(me.id))), [data, mineOnly, me])
  const byStage = useMemo(() => {
    const out: Record<Status, Task[]> = { backlog: [], todo: [], in_progress: [], review: [], done: [] }
    visible.forEach((t) => out[viewStatus(t, me?.id)].push(t))  // a shared task you finished sits in your Done
    return out
  }, [visible, me])

  // Open the board on the first stage that has something in it.
  const hasData = !!data
  useEffect(() => {
    const el = boardRef.current
    if (view !== 'board' || !el) return
    const first = STATUSES.findIndex((s) => byStage[s].length > 0)
    const col = el.children[Math.max(0, first)] as HTMLElement | undefined
    if (col) el.scrollLeft += col.getBoundingClientRect().left - el.getBoundingClientRect().left - 16
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, hasData])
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
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status: isDoneFor(t, me?.id) ? 'todo' : 'done' } })
      load(); refreshTeam()
    } catch (e) { toast((e as Error).message) }
  }
  const openTask = (t: Task | null) => { setSheetTask(t); setSheetOpen(true) }
  const openById = (tid: number) => { const t = tasks.find((x) => x.id === tid); if (t) openTask(t) }
  async function move(t: Task, to: Status) {
    try { await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status: to } }); load(); refreshTeam() } catch (e) { toast((e as Error).message) }
  }

  const actText = (a: Act) => {
    const who = a.user_id === me?.id ? 'You' : (people[a.user_id || 0]?.name || 'Someone').split(' ')[0]
    const t = titleOf(a.task_id) ? `“${titleOf(a.task_id)}”` : 'a task'
    if (a.action === 'task_moved') {
      const to = a.detail.split('->')[1] as Status
      return to === 'done' ? `${who} finished ${t}` : `${who} moved ${t} to ${STATUS_LABEL[to]}`
    }
    if (a.action === 'part_done') return `${who} finished ${a.user_id === me?.id ? 'your' : 'their'} part of ${t}`
    if (a.action === 'part_reopened') return `${who} reopened ${a.user_id === me?.id ? 'your' : 'their'} part of ${t}`
    if (a.action === 'task_closed_for_all') return `${who} closed ${t} for everyone`
    if (a.action === 'task_created') return `${who} added ${t}`
    if (a.action === 'task_assigned') return `${who} reassigned ${t}`
    if (a.action === 'task_deleted') return `${who} deleted “${a.detail}”`
    if (a.action === 'project_created') return `${who} created the project`
    if (a.action === 'project_photo') return `${who} changed the project photo`
    if (a.action === 'project_photo_removed') return `${who} removed the project photo`
    return `${who} updated the project`
  }

  return (
    <main className="page">
      <div className="topbar">
        <button className="pill-back" onClick={() => nav('/projects')} aria-label="Back to Projects"><I.back /><span>Projects</span></button>
        <div className="right"><button className="round-btn" onClick={() => setSettingsOpen(true)} aria-label="Project settings"><I.more /></button></div>
      </div>

      {project.photo_url && <div className="cover"><img src={project.photo_url} alt="" /></div>}

      <div className="proj-head">
        <ProjectIcon project={project} size={52} className="ic" />
        <div style={{ minWidth: 0 }}>
          <h1 dir="auto">{project.name}</h1>
          <p>{isAdmin ? 'You’re the admin' : 'Member'} · {members.length} {members.length === 1 ? 'person' : 'people'}</p>
        </div>
      </div>

      <div className="tiles">
        <div className="tile">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#2F9E64" /><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <span className="num">{counts[4].n}</span><span className="cap">Done</span>
        </div>
        <div className="tile">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#E8912D" /><path d="M12 7v5l3 2" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" /></svg>
          <span className="num">{counts[2].n}</span><span className="cap">In progress</span>
        </div>
        <div className="tile">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#E5484D" /><path d="M12 7v6M12 16.5v.5" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" /></svg>
          <span className="num">{overdue}</span><span className="cap">Overdue</span>
        </div>
      </div>

      <div className="card" style={{ borderRadius: 14 }}>
        <div className="row-between">
          <span style={{ fontWeight: 600 }}>{project.deadline ? `Deadline ${shortDate(project.deadline)}` : 'No deadline'}</span>
          {left !== null && <span style={{ fontSize: 15, fontWeight: 600, color: left <= 3 ? 'var(--red-text)' : 'var(--label2)' }}>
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

      {project.brief && <Brief text={project.brief} />}

      <div className="seg tall view-switch" role="radiogroup" aria-label="View">
        {(['list', 'board', 'timeline'] as View[]).map((v) => (
          <button key={v} role="radio" aria-checked={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
            {v === 'list' ? 'List' : v === 'board' ? 'Board' : 'Timeline'}
          </button>
        ))}
      </div>

      {view === 'timeline' && <Timeline projectId={pid} projectName={project.name} version={version} mineOnly={mineOnly} onOpen={openById} />}

      {view === 'board' && (
        <div className="board" aria-label="Board" ref={boardRef}>
          {STATUSES.map((s, i) => (
            <section key={s} className="col" aria-label={STATUS_LABEL[s]}>
              <div className="col-head"><i style={{ background: STATUS_COLOR[s] }} />{STATUS_LABEL[s]} <span className="n">{byStage[s].length}</span></div>
              {byStage[s].map((t) => {
                const state = dueState(t.due_at, t.status === 'done')
                return (
                  <div key={t.id} className="card-task">
                    <button style={{ border: 0, background: 'none', padding: 0, textAlign: 'left', display: 'flex', flexDirection: 'column', gap: 8, color: 'inherit' }} onClick={() => openTask(t)}>
                      <span className="t" dir="auto">{t.title}</span>
                      <span className="meta">
                        <AvatarStack ids={assigneesOf(t)} size={22} doneIds={t.status === 'done' ? [] : t.done_ids} />
                        {t.due_at && <span className={`tag ${state === 'overdue' ? 'red' : state === 'today' ? 'orange' : ''}`}>{shortDate(t.due_at)}</span>}
                        {t.blocked && t.status !== 'done' && <span className="tag purple">Waiting</span>}
                        {t.checklist_total > 0 && <span className="tag">☑ {t.checklist_done}/{t.checklist_total}</span>}
                        {t.comment_count > 0 && <span className="tag">💬 {t.comment_count}</span>}
                      </span>
                    </button>
                    <div className="move">
                      {i > 0 && <button onClick={() => move(t, STATUSES[i - 1])} aria-label={`Move “${t.title}” back to ${STATUS_LABEL[STATUSES[i - 1]]}`}>← {STATUS_LABEL[STATUSES[i - 1]]}</button>}
                      {i < STATUSES.length - 1 && <button onClick={() => move(t, STATUSES[i + 1])} aria-label={`Move “${t.title}” to ${STATUS_LABEL[STATUSES[i + 1]]}`}>{STATUS_LABEL[STATUSES[i + 1]]} →</button>}
                    </div>
                  </div>
                )
              })}
              {byStage[s].length === 0 && <div className="empty-col">Nothing here</div>}
              {s !== 'done' && <button className="text-btn" style={{ alignSelf: 'flex-start', fontSize: 15 }} onClick={() => { setStage(s); openTask(null) }}>+ New Task</button>}
            </section>
          ))}
        </div>
      )}

      {view === 'list' && <>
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
              <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="#4A63A8" /><path d="M12 7v10M7 12h10" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" /></svg>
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
                  <span className="row-icon" style={{ width: 28, height: 28, background: '#8E6CC0' }}><I.lock size={16} /></span>
                  <span className="grow" style={{ display: 'flex', flexDirection: 'column' }}>
                    <span dir="auto">{t.title}</span>
                    <span style={{ fontSize: 15, color: 'var(--label2)' }}>Starts when {t.depends_on.map(titleOf).filter(Boolean).join(' and ')} {t.depends_on.length > 1 ? 'are' : 'is'} done</span>
                  </span>
                  <AvatarStack ids={assigneesOf(t)} size={28} doneIds={t.status === 'done' ? [] : t.done_ids} />
                </button>
              ))}
            </div>
          </section>
        )}
      </>}

      {acts.length > 0 && (
        <section className="section" style={{ gap: 6 }}>
          <h3 className="group-header">Activity</h3>
          <div className="card" style={{ borderRadius: 12, gap: 12 }}>
            {acts.slice(0, 5).map((a) => (
              <div key={a.id} style={{ display: 'flex', gap: 10, fontSize: 15, lineHeight: '20px' }}>
                <span style={{ flex: 'none', width: 8, height: 8, marginTop: 6, borderRadius: 4, background: a.action === 'task_moved' ? STATUS_COLOR[(a.detail.split('->')[1] as Status)] || '#A39A8B' : '#4A63A8' }} />
                <span style={{ flex: 1 }} dir="auto">{actText(a)}</span>
                <span style={{ fontSize: 13, color: 'var(--label2)' }}>{shortAgo(a.created_at)}</span>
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
          <h3 className="group-header">Photo</h3>
          <div className="list">
            <label className="row link" style={{ '--inset': '72px' } as React.CSSProperties}>
              <ProjectIcon project={p} size={40} />
              <span className="grow">{p.thumb_url ? 'Change Photo' : 'Add a Photo'}</span>
              <input type="file" accept="image/*" className="sr" onChange={(e) => {
                const f = e.target.files?.[0]; e.target.value = ''
                if (f) run(() => uploadPhoto(`/api/projects/${p.id}/photo`, f), 'Photo updated')
              }} />
            </label>
            {p.thumb_url && (
              <button className="row danger" onClick={() => run(() => api(`/api/projects/${p.id}/photo`, { method: 'DELETE' }), 'Photo removed')}>
                Remove Photo
              </button>
            )}
          </div>
          <p className="footnote">Anyone in the project can change it. It shows on the project page and in your lists.</p>
        </div>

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


/** The planner's design for the project: goal, scope, architecture, risks. Collapsed by default. */
function Brief({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const lines = text.split('\n')
  const goal = lines.find((l) => l.trim() && !l.startsWith('#'))
  return (
    <div className="card brief">
      <button className="brief-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="row-icon" style={{ width: 26, height: 26, borderRadius: 7, background: 'var(--hero)' }}><I.sparkle size={15} color="#fff" /></span>
        <span style={{ flex: 1, textAlign: 'left' }}>
          <b>Project brief</b>
          {!open && goal && <span className="brief-goal" dir="auto">{goal}</span>}
        </span>
        <span className={`chev ${open ? 'up' : ''}`} aria-hidden="true">›</span>
      </button>
      {open && (
        <div className="brief-body" dir="auto">
          {lines.map((l, i) => {
            if (l.startsWith('# ')) return null
            if (l.startsWith('## ')) return <h4 key={i}>{l.slice(3)}</h4>
            if (l.startsWith('- ')) return <p key={i} className="li">{l.slice(2)}</p>
            return l.trim() ? <p key={i}>{l}</p> : null
          })}
        </div>
      )}
    </div>
  )
}

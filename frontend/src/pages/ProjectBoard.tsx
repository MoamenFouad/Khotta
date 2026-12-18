import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, type ChatListItem, type ProjectDetail, type Status, type Task, type Timeline as TimelineData } from '../api'
import { Avatar, AvatarStack, I, ProjectIcon, Sheet, SheetNav, Spinner, TaskRow, assigneesOf, isDoneFor, uploadPhoto, useRefreshOnReturn, viewStatus } from '../components'
import { TaskSheet } from '../TaskSheet'
import { Timeline } from '../Timeline'
import { useApp } from '../store'
import { STATUSES, STATUS_LABEL, daysLeft, dueLabel, dueState, fromLocalInput, shortAgo, timeLabel, toLocalInput } from '../util'

type View = 'list' | 'board' | 'timeline'
const VIEW_KEY = 'khotta.projectView'
const readView = (): View => { try { return (localStorage.getItem(VIEW_KEY) as View) || 'list' } catch { return 'list' } }

interface Act { id: number; user_id: number | null; task_id: number | null; action: string; detail: string; created_at: string }

const RANK: Record<Status, number> = { in_progress: 0, todo: 1, review: 2, backlog: 3, done: 4 }
const rank = (t: Task) => (t.blocked ? 1.5 : RANK[t.status])

/** "Thu 10 December, 11:59 PM" */
function longDate(iso: string) {
  const d = new Date(iso)
  return `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${d.getDate()} ${d.toLocaleDateString('en-GB', { month: 'long' })}, ${timeLabel(d)}`
}

/** The status card: "On track / Finishes Wed, 1 day early", from the timeline forecast. */
function projectHealth(tl: TimelineData | null, overdue: number): { title: string; note: string; bad: boolean } {
  if (!tl || !tl.forecast_end) return { title: overdue ? `${overdue} late` : 'Progress', note: '', bad: overdue > 0 }
  const end = new Date(tl.forecast_end)
  const day = end.toLocaleDateString('en-GB', { weekday: 'short' })
  if (!tl.deadline) return { title: overdue ? 'Behind' : 'On track', note: `Finishes ${day}`, bad: overdue > 0 }
  const dl = new Date(tl.deadline)
  const days = Math.round((new Date(dl.getFullYear(), dl.getMonth(), dl.getDate()).getTime() - new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime()) / 86400000)
  if (end > dl) return { title: 'Behind', note: `Finishes ${day}, ${Math.max(1, -days)} ${Math.max(1, -days) === 1 ? 'day' : 'days'} late`, bad: true }
  if (overdue) return { title: 'At risk', note: `${overdue} ${overdue === 1 ? 'task' : 'tasks'} late`, bad: true }
  return { title: 'On track', note: days > 0 ? `Finishes ${day}, ${days} ${days === 1 ? 'day' : 'days'} early` : `Finishes ${day}, just in time`, bad: false }
}

export default function ProjectBoard() {
  const { id } = useParams()
  const pid = Number(id)
  const [search, setSearch] = useSearchParams()
  const nav = useNavigate()
  const { me, toast, team, people, refreshTeam } = useApp()
  const [data, setData] = useState<ProjectDetail | null>(null)
  const [acts, setActs] = useState<Act[]>([])
  const [chatNew, setChatNew] = useState(0)
  useEffect(() => {
    api<ChatListItem[]>('/api/chats').then((l) => setChatNew(l.find((c) => c.project_id === pid)?.unread || 0)).catch(() => {})
  }, [pid])
  const [tl, setTl] = useState<TimelineData | null>(null)
  const mineOnly = false  // "only mine" lives on the Assigned to me page now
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
      api<TimelineData>(`/api/projects/${pid}/timeline`).then(setTl).catch(() => setTl(null))
    } catch (e) { toast((e as Error).message); nav('/projects') }
  }, [pid, toast, nav])
  useEffect(() => { load() }, [load])
  useRefreshOnReturn(load)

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
  const overdue = tasks.filter((t) => dueState(t.due_at, t.status === 'done') === 'overdue').length
  const left = daysLeft(project.deadline)
  const counts = STATUSES.map((s) => ({ s, n: tasks.filter((t) => t.status === s).length }))

  async function toggle(t: Task) {
    try {
      const before = viewStatus(t, me?.id), done = isDoneFor(t, me?.id)
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status: done ? 'todo' : 'done' } })
      if (!done) toast(assigneesOf(t).length > 1 ? 'Your part is done' : `Done: ${t.title}`, { label: 'Undo', run: () => move(t, before) })
      load(); refreshTeam()
    } catch (e) { toast((e as Error).message) }
  }
  const openTask = (t: Task | null) => { setSheetTask(t); setSheetOpen(true) }
  const openById = (tid: number) => { const t = tasks.find((x) => x.id === tid); if (t) openTask(t) }
  async function move(t: Task, to: Status) {
    try { await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status: to } }); load(); refreshTeam() } catch (e) { toast((e as Error).message) }
  }

  // "You added 5 tasks" instead of five "You added X" rows: one person adding tasks within 30 minutes.
  const groupActs = (list: Act[]) => {
    const out: { a: Act; more: Act[] }[] = []
    for (const a of list) {
      const last = out[out.length - 1]
      if (last && a.action === 'task_created' && last.a.action === 'task_created' && a.user_id === last.a.user_id
        && Math.abs(Date.parse(last.a.created_at) - Date.parse(a.created_at)) < 30 * 60000) last.more.push(a)
      else out.push({ a, more: [] })
    }
    return out
  }
  const addedText = (a: Act, more: Act[]) => {
    const who = a.user_id === me?.id ? 'You' : (people[a.user_id || 0]?.name || 'Someone').split(' ')[0]
    const names = [a, ...more].map((x) => titleOf(x.task_id)).filter(Boolean)
    const shown = names.slice(0, 2).map((n) => `“${n}”`).join(', ')
    return `${who} added ${more.length + 1} tasks${shown ? `: ${shown}${names.length > 2 ? ` and ${names.length - 2} more` : ''}` : ''}`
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

  const others = members.filter((m) => m.id !== me?.id)
  const here = others.filter((m) => { const la = (people[m.id] as { last_active?: string | null } | undefined)?.last_active; return !!la && Date.now() - new Date(la).getTime() < 5 * 60 * 1000 })
  const hereText = here.length === 0 ? `${members.length} ${members.length === 1 ? 'person' : 'people'}`
    : here.length === 1 ? `${here[0].name.split(' ')[0]} is here` : `${here.slice(0, -1).map((m) => m.name.split(' ')[0]).join(', ')} and ${here[here.length - 1].name.split(' ')[0]} are here`
  const openTasks = visible.filter((t) => !isDoneFor(t, me?.id)).sort((a, b) => rank(a) - rank(b) || (+new Date(a.due_at || 8.64e15) - +new Date(b.due_at || 8.64e15)))
  const doneTasks = visible.filter((t) => isDoneFor(t, me?.id))
  const critical = new Set(tl?.critical_path || [])
  const waitsFor = (t: Task) => t.depends_on.map(titleOf).filter(Boolean)[0]
  const health = projectHealth(tl, overdue)

  return (
    <main className="page">
      <div className="top-actions">
        <button className="pill-back" onClick={() => nav('/projects')} aria-label="Back to Projects"><I.back /><span>Projects</span></button>
        <button className="round-btn" onClick={() => setSettingsOpen(true)} aria-label="Project settings"><I.more /></button>
      </div>

      <div className="proj-head">
        <label className="photo-pick" aria-label={project.thumb_url ? 'Change project photo' : 'Add project photo'}>
          <ProjectIcon project={project} size={64} className="ic" />
          <span className="edit" aria-hidden="true"><I.camera size={12} /></span>
          <input type="file" accept="image/*" className="sr" onChange={async (e) => {
            const f = e.target.files?.[0]; e.target.value = ''
            if (!f) return
            try { await uploadPhoto(`/api/projects/${project.id}/photo`, f); toast('Photo updated'); load() } catch (err) { toast((err as Error).message) }
          }} />
        </label>
        <div style={{ minWidth: 0 }}>
          <h1 dir="auto">{project.name}</h1>
          <p>{project.deadline ? `Due ${longDate(project.deadline)}` : 'No deadline'}{left !== null && left < 0 ? ', passed' : ''}</p>
        </div>
      </div>

      <div className="here-row">
        <span className="face-stack on-bg">
          {members.slice(0, 5).map((m) => <span key={m.id} className={here.some((h) => h.id === m.id) ? 'av-on' : undefined}><Avatar id={m.id} name={m.name} size={28} /></span>)}
        </span>
        <span className="s grow">{hereText}</span>
        <button className="round-btn ring" onClick={() => openTask(null)} aria-label="New task"><I.plus size={20} /></button>
      </div>

      <div className="proj-links">
        <button className="proj-link" onClick={() => nav(`/chats/${pid}`)}>
          <I.bubble size={20} /><span className="grow">Chat</span>{chatNew > 0 && <span className="count-badge">{chatNew}</span>}<I.chev />
        </button>
        <button className="proj-link" onClick={() => nav(`/projects/${pid}/study`)}>
          <I.book size={20} /><span className="grow">Study</span><I.chev />
        </button>
      </div>

      <div className="seg tall view-switch" role="radiogroup" aria-label="View">
        {(['list', 'board', 'timeline'] as View[]).map((v) => (
          <button key={v} role="radio" aria-checked={view === v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
            {v === 'list' ? 'List' : v === 'board' ? 'Board' : 'Timeline'}
          </button>
        ))}
      </div>

      {view === 'list' && <>
        {tasks.length > 0 && (
          <div className="card status-card">
            <div className="row-between">
              <span className={`t ${health.bad ? 'bad' : ''}`} style={{ fontWeight: 600 }}>{health.title}</span>
              {health.note && <span className={`s ${health.bad ? 'late' : ''}`}>{health.note}</span>}
            </div>
            <div className="seg-bar" role="img" aria-label={counts.map((c) => `${c.n} ${STATUS_LABEL[c.s]}`).join(', ')}>
              {(['done', 'in_progress', 'review', 'todo', 'backlog'] as Status[]).map((st) => {
                const n = tasks.filter((t) => t.status === st).length
                return n > 0 && <i key={st} className={st} style={{ flex: n }} />
              })}
            </div>
            <div className="s seg-legend">
              {(['done', 'in_progress', 'review', 'todo', 'backlog'] as Status[]).map((st) => {
                const n = tasks.filter((t) => t.status === st).length
                return (n > 0 || st !== 'backlog') && <span key={st}>{STATUS_LABEL[st]} {n}</span>
              })}
            </div>
          </div>
        )}

        <div className="list">
          {openTasks.map((t) => (
            <TaskRow key={t.id} task={t} showAssignee waitsFor={waitsFor(t)} noSlack={critical.has(t.id) && !t.blocked}
              onOpen={() => openTask(t)} onToggle={() => toggle(t)} />
          ))}
          {openTasks.length === 0 && <p className="empty-row">{tasks.length ? 'Everything here is done.' : 'No tasks yet. Tap + or ask Khotta to plan it.'}</p>}
        </div>

        {doneTasks.length > 0 && (
          <section className="section">
            <p className="lbl">Done</p>
            <div className="list">
              {doneTasks.map((t) => <TaskRow key={t.id} task={t} showAssignee onOpen={() => openTask(t)} onToggle={() => toggle(t)} />)}
            </div>
          </section>
        )}
      </>}

      {view === 'timeline' && <Timeline projectId={pid} projectName={project.name} version={version} mineOnly={mineOnly} onOpen={openById} />}

      {view === 'board' && (
        <div className="board" aria-label="Board" ref={boardRef}>
          {STATUSES.map((s, i) => (
            <section key={s} className="col" aria-label={STATUS_LABEL[s]}>
              <div className="col-head">{STATUS_LABEL[s]} <span className="n">{byStage[s].length}</span></div>
              {byStage[s].map((t) => {
                const state = dueState(t.due_at, t.status === 'done')
                const ids = assigneesOf(t)
                return (
                  <div key={t.id} className="card-task">
                    <button className="card-open" onClick={() => openTask(t)}>
                      <span className="t" dir="auto">{t.title}</span>
                      {t.blocked && t.status !== 'done' && waitsFor(t) && <span className="s icon-line"><I.lock size={12} />After {waitsFor(t)}</span>}
                      {!t.blocked && (t.estimate_hours || critical.has(t.id)) && <span className="s">{[t.estimate_hours ? `${t.estimate_hours} h` : '', critical.has(t.id) ? 'no slack' : ''].filter(Boolean).join(', ')}</span>}
                      {ids.length > 1 && t.status !== 'done' && (
                        <span className="parts" aria-label={`${t.done_ids.length} of ${ids.length} done`}>{ids.map((id) => <i key={id} className={t.done_ids.includes(id) ? 'on' : ''} />)}</span>
                      )}
                      <span className="meta">
                        <AvatarStack ids={ids} size={22} doneIds={t.status === 'done' ? [] : t.done_ids} />
                        {t.due_at && <span className={`s ${state === 'overdue' ? 'late' : ''}`}>{dueLabel(t.due_at)}</span>}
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
              {s !== 'done' && <button className="text-btn" style={{ alignSelf: 'flex-start', fontSize: 13, color: 'var(--label2)' }} onClick={() => { setStage(s); openTask(null) }}>+ New task</button>}
            </section>
          ))}
        </div>
      )}

      {project.brief && <Brief text={project.brief} />}

      {acts.length > 0 && (
        <section className="section">
          <p className="lbl">Activity</p>
          <div className="list">
            {groupActs(acts).slice(0, 5).map(({ a, more }) => (
              <div key={a.id} className="row" style={{ minHeight: 48, '--inset': '52px' } as React.CSSProperties}>
                <Avatar id={a.user_id} name={people[a.user_id || 0]?.name || 'Someone'} size={24} />
                <span className="grow" style={{ fontSize: 14, lineHeight: '19px', padding: '8px 0' }} dir="auto">{more.length ? addedText(a, more) : actText(a)}</span>
                <span className="s" style={{ flex: 'none' }}>{shortAgo(a.created_at)}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      <TaskSheet open={sheetOpen} onClose={() => setSheetOpen(false)} projectId={pid} task={sheetTask ? tasks.find((x) => x.id === sheetTask.id) || sheetTask : null} projectName={project.name}
        members={members} tasks={tasks} isAdmin={isAdmin} defaultStatus={view !== 'board' || current === 'done' ? 'todo' : current} onChanged={() => { load(); refreshTeam() }} />

      <ProjectSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} data={data} isAdmin={isAdmin}
        teamPeople={team?.people || []} onChanged={load} onDeleted={() => nav('/projects')} />
    </main>
  )
}

function ProjectSettings({ open, onClose, data, isAdmin, teamPeople, onChanged, onDeleted }: {
  open: boolean; onClose: () => void; data: ProjectDetail; isAdmin: boolean
  teamPeople: { id: number; name: string }[]; onChanged: () => void; onDeleted: () => void
}) {
  const { toast, me, people } = useApp()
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
      <SheetNav title="Project info" onCancel={onClose}
        onDone={isAdmin ? () => run(() => api(`/api/projects/${p.id}`, { method: 'PATCH', body: { name, deadline: fromLocalInput(deadline) } }), 'Saved').then(onClose) : undefined} />
      <div className="sheet-body np">
        <div className="pi-head">
          <label className="photo-pick" aria-label={p.thumb_url ? 'Change project photo' : 'Add project photo'}>
            <ProjectIcon project={p} size={72} className="ic" />
            <span className="edit" aria-hidden="true"><I.camera size={12} /></span>
            <input type="file" accept="image/*" className="sr" onChange={(e) => {
              const f = e.target.files?.[0]; e.target.value = ''
              if (f) run(() => uploadPhoto(`/api/projects/${p.id}/photo`, f), 'Photo updated')
            }} />
          </label>
          <div style={{ minWidth: 0, flex: 1 }}>
            {isAdmin
              ? <label><span className="sr">Name</span><input className="pi-name" value={name} onChange={(e) => setName(e.target.value)} dir="auto" /></label>
              : <h2 className="pi-name" dir="auto">{p.name}</h2>}
            <p className="s">Anyone in the project can change the photo{p.thumb_url && <>{', or '}<button className="link-btn" style={{ fontSize: 13 }}
              onClick={() => run(() => api(`/api/projects/${p.id}/photo`, { method: 'DELETE' }), 'Photo removed')}>remove it</button></>}</p>
          </div>
        </div>

        <div className="np-field">
          <span className="lbl">Deadline</span>
          {isAdmin
            ? <input className="field2" type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} aria-label="Deadline" />
            : <span className="field2 static">{p.deadline ? new Date(p.deadline).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' }) : 'No deadline'}</span>}
        </div>

        <div className="np-field">
          <span className="lbl">People</span>
          <div className="list">
            {data.members.map((m) => {
              const hours = (people[m.id] as { hours?: number } | undefined)?.hours
              return (
                <div key={m.id} className="row" style={{ minHeight: 60, '--inset': '64px' } as React.CSSProperties}>
                  <Avatar id={m.id} name={m.name} size={36} />
                  <span className="grow" style={{ display: 'flex', flexDirection: 'column' }}>
                    <span className="t">{m.name.split(' ')[0]}{m.id === me?.id ? ' (you)' : ''}</span>
                    <span className="s">{m.role === 'admin' ? 'Admin' : 'Member'}{hours ? `, ${Math.round(hours)} h due` : ''}</span>
                  </span>
                  {isAdmin && (
                    <>
                      <span className="pick">
                        <select value={m.role} aria-label={`Role for ${m.name}`}
                          onChange={(e) => run(() => api(`/api/projects/${p.id}/members`, { method: 'PUT', body: { user_id: m.id, role: e.target.value } }), 'Updated')}>
                          <option value="admin">Admin</option><option value="member">Member</option>
                        </select>
                      </span>
                      {m.id !== me?.id && (
                        <button className="round-btn" style={{ width: 32, height: 32, color: 'var(--label2)' }} aria-label={`Remove ${m.name}`}
                          onClick={() => confirm(`Remove ${m.name} from this project?`) && run(() => api(`/api/projects/${p.id}/members/${m.id}`, { method: 'DELETE' }), 'Removed')}>
                          <I.close size={14} />
                        </button>
                      )}
                    </>
                  )}
                </div>
              )
            })}
            {isAdmin && outside.map((x) => (
              <button key={x.id} className="row" style={{ color: 'var(--link)' }}
                onClick={() => run(() => api(`/api/projects/${p.id}/members`, { method: 'PUT', body: { user_id: x.id, role: 'member' } }), `${x.name} added`)}>
                <I.plus size={18} />Add {x.name.split(' ')[0]}
              </button>
            ))}
          </div>
          {!isAdmin && <p className="footnote">Only admins can rename the project, move the deadline and manage people.</p>}
        </div>

        {isAdmin && (
          <div className="review-btns" style={{ marginTop: 4 }}>
            <button className="btn" onClick={() => run(() => api(`/api/projects/${p.id}`, {
              method: 'PATCH', body: { status: p.status === 'active' ? 'archived' : 'active' } }), p.status === 'active' ? 'Project archived' : 'Project restored')}>
              {p.status === 'active' ? 'Archive' : 'Restore'}
            </button>
            <button className="btn danger" onClick={async () => {
              if (!confirm(`Delete “${p.name}” and all its tasks? This can’t be undone.`)) return
              try { await api(`/api/projects/${p.id}`, { method: 'DELETE' }); toast('Project deleted'); onDeleted() } catch (e) { toast((e as Error).message) }
            }}>Delete project</button>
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

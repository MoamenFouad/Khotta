import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, type Summary, type Task } from '../api'
import { AvatarStack, Empty, I, Ring, Spinner, TaskRow, assigneesOf, isDoneFor } from '../components'
import { useApp } from '../store'
import { dueLabel, plural } from '../util'

/** A task as the tile pages get it: with its project, and when I finished my part. */
type ListTask = Task & { project_name: string; project_color: string; my_done_at: string | null }
type View = 'today' | 'overdue' | 'mine' | 'review'

const PAGES: Record<View, { title: string; color: string }> = {
  today: { title: 'Due Today', color: '#4A63A8' },
  overdue: { title: 'Overdue', color: '#E5484D' },
  mine: { title: 'Assigned to Me', color: '#E8912D' },
  review: { title: 'Needs Review', color: '#8E6CC0' },
}

function lateBy(iso: string | null) {
  if (!iso) return ''
  const h = Math.floor((Date.now() - new Date(iso).getTime()) / 3_600_000)
  if (h < 1) return 'Just now'
  if (h < 24) return `${h} h late`
  const d = Math.floor(h / 24)
  return `${d} ${d === 1 ? 'day' : 'days'} late`
}

/** Same time of day, tomorrow. */
function tomorrowAt(iso: string | null) {
  const t = iso ? new Date(iso) : new Date(new Date().setHours(21, 0, 0, 0))
  const n = new Date()
  return new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1, t.getHours(), t.getMinutes()).toISOString()
}

function bucket(iso: string | null) {
  if (!iso) return 'No due date'
  const d = new Date(iso)
  const start = new Date(); start.setHours(0, 0, 0, 0)
  const days = Math.floor((d.getTime() - start.getTime()) / 86_400_000)
  if (d.getTime() < Date.now()) return 'Overdue'
  if (days === 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  if (days < 7) return 'This week'
  return 'Later'
}
const BUCKETS = ['Overdue', 'Today', 'Tomorrow', 'This week', 'Later', 'No due date']

export default function TaskList() {
  const { view: raw } = useParams()
  const view = (raw && raw in PAGES ? raw : 'mine') as View
  const page = PAGES[view]
  const nav = useNavigate()
  const { me, toast, refreshTeam } = useApp()
  const [tasks, setTasks] = useState<ListTask[] | null>(null)
  const [doneToday, setDoneToday] = useState<ListTask[]>([])
  const [summary, setSummary] = useState<Summary | null>(null)
  const [project, setProject] = useState<number | null>(null)
  const [busy, setBusy] = useState<number | null>(null)

  const load = useCallback(async () => {
    try {
      const [r, s] = await Promise.all([
        api<{ tasks: ListTask[]; done_today: ListTask[] }>(`/api/team/tasks/${view}`),
        api<Summary>('/api/team/summary'),
      ])
      setTasks(r.tasks); setDoneToday(r.done_today); setSummary(s)
    } catch (e) { toast((e as Error).message) }
  }, [view, toast])
  useEffect(() => { setTasks(null); setProject(null); load() }, [load])

  async function patch(t: ListTask, body: Record<string, unknown>, said?: string) {
    setBusy(t.id)
    try {
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', body })
      if (said) toast(said)
      await load(); refreshTeam()
    } catch (e) { toast((e as Error).message) }
    setBusy(null)
  }
  const toggle = (t: ListTask) => patch(t, { status: isDoneFor(t, me?.id) ? 'todo' : 'done' },
    isDoneFor(t, me?.id) ? undefined : `Done: ${t.title}`)
  const open = (t: ListTask) => nav(`/projects/${t.project_id}?task=${t.id}`)
  const row = (t: ListTask) => (
    <TaskRow key={t.id} task={t} projectName={t.project_name} onOpen={() => open(t)} onToggle={() => toggle(t)} />
  )

  const projects = useMemo(() => {
    const seen = new Map<number, { id: number; name: string; color: string; n: number }>()
    for (const t of tasks || []) {
      const p = seen.get(t.project_id) || { id: t.project_id, name: t.project_name, color: t.project_color, n: 0 }
      p.n += 1; seen.set(t.project_id, p)
    }
    return [...seen.values()]
  }, [tasks])
  const shown = (tasks || []).filter((t) => project === null || t.project_id === project)

  return (
    <main className="page">
      <div className="topbar">
        <button className="pill-back" onClick={() => nav('/projects')} aria-label="Back to Projects"><I.back /><span>Projects</span></button>
      </div>
      <h1 className="large-title" style={{ marginTop: -12 }}>{page.title}</h1>

      {!tasks && <Spinner />}

      {tasks && view === 'today' && (() => {
        const total = tasks.length + doneToday.length
        const streak = summary?.my.streak || 0
        return (
          <>
            <div className="list-hero">
              <Ring value={doneToday.length} total={total || 1} size={84} stroke={9} color={page.color}
                label={`${doneToday.length} of ${total} done today`} />
              <div className="hero-text">
                <b>{total === 0 ? 'Nothing due today' : tasks.length === 0 ? 'All done for today' : `${doneToday.length} of ${total} done`}</b>
                <span>{total === 0 ? 'Enjoy it, or get ahead on what’s coming up.'
                  : tasks.length === 0 ? 'Everything due today is finished.' : `${plural(tasks.length, 'task')} left for today`}</span>
                {streak > 1 && <span className="streak">{streak}-day on-time streak</span>}
              </div>
            </div>
            {tasks.length > 0 && <section className="section"><h2 className="group-header">To do</h2><div className="list">{tasks.map(row)}</div></section>}
            {doneToday.length > 0 && <section className="section"><h2 className="group-header">Finished today</h2><div className="list">{doneToday.map(row)}</div></section>}
          </>
        )
      })()}

      {tasks && view === 'overdue' && (
        <>
          <div className={`list-hero ${tasks.length ? 'warn' : 'good'}`}>
            <span className="hero-num" style={{ color: tasks.length ? page.color : '#2F9E64' }}>{tasks.length || <I.check size={34} color="#2F9E64" />}</span>
            <div className="hero-text">
              <b>{tasks.length ? `${plural(tasks.length, 'task')} overdue` : 'All caught up'}</b>
              <span>{tasks.length ? `The oldest is ${lateBy(tasks[0].due_at)}. Finish it, or move it to tomorrow if you need more time.`
                : 'Nothing is late. Nice work.'}</span>
            </div>
          </div>
          <div className="act-list">
            {tasks.map((t) => (
              <div key={t.id} className="act-card">
                <button className="act-main" onClick={() => open(t)}>
                  <span className="act-title" dir="auto">{t.title}</span>
                  <span className="act-sub"><i style={{ background: t.project_color }} />{t.project_name} · <b className="late">{lateBy(t.due_at)}</b></span>
                </button>
                <AvatarStack ids={assigneesOf(t)} size={26} doneIds={t.done_ids} />
                <div className="act-btns">
                  <button disabled={busy === t.id} onClick={() => patch(t, { due_at: tomorrowAt(t.due_at) }, `Moved to ${dueLabel(tomorrowAt(t.due_at))}`)}>Tomorrow</button>
                  <button className="primary" disabled={busy === t.id} onClick={() => toggle(t)}>
                    {assigneesOf(t).length > 1 ? 'My Part Done' : 'Done'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {tasks && view === 'mine' && (
        <>
          <div className="list-hero">
            <span className="hero-num" style={{ color: page.color }}>{tasks.length}</span>
            <div className="hero-text">
              <b>{tasks.length ? `${plural(tasks.length, 'task')} on your plate` : 'Nothing assigned to you'}</b>
              <span>{summary ? `${summary.my.due_today} due today${summary.my.overdue ? `, ${summary.my.overdue} overdue` : ''}` : ''}</span>
            </div>
          </div>
          {projects.length > 1 && (
            <div className="fchips" role="group" aria-label="Filter by project">
              <button className={project === null ? 'on' : ''} aria-pressed={project === null} onClick={() => setProject(null)}>All {tasks.length}</button>
              {projects.map((p) => (
                <button key={p.id} className={project === p.id ? 'on' : ''} aria-pressed={project === p.id} onClick={() => setProject(p.id)}>
                  <i style={{ background: p.color }} />{p.name} {p.n}
                </button>
              ))}
            </div>
          )}
          {BUCKETS.map((b) => {
            const items = shown.filter((t) => bucket(t.due_at) === b)
            return items.length ? (
              <section key={b} className="section">
                <h2 className={`group-header ${b === 'Overdue' ? 'red' : ''}`}>{b}<span>{items.length}</span></h2>
                <div className="list">{items.map(row)}</div>
              </section>
            ) : null
          })}
        </>
      )}

      {tasks && view === 'review' && (
        <>
          <div className="list-hero">
            <span className="hero-num" style={{ color: page.color }}>{tasks.length}</span>
            <div className="hero-text">
              <b>{tasks.length ? `${plural(tasks.length, 'task')} waiting for you` : 'Nothing to review'}</b>
              <span>{tasks.length ? 'Your team finished these in projects you run. Approve them, or send them back with a comment.'
                : 'When someone moves a task to Review in a project you run, it shows up here.'}</span>
            </div>
          </div>
          <div className="act-list">
            {tasks.map((t) => (
              <div key={t.id} className="act-card">
                <button className="act-main" onClick={() => open(t)}>
                  <span className="act-title" dir="auto">{t.title}</span>
                  <span className="act-sub"><i style={{ background: t.project_color }} />{t.project_name}{t.due_at ? ` · due ${dueLabel(t.due_at)}` : ''}</span>
                </button>
                <AvatarStack ids={assigneesOf(t)} size={26} />
                <div className="act-btns">
                  <button disabled={busy === t.id} onClick={() => patch(t, { status: 'in_progress' }, 'Sent back')}>Send Back</button>
                  <button className="primary" disabled={busy === t.id}
                    onClick={() => patch(t, { status: 'done', ...(assigneesOf(t).length > 1 ? { for_everyone: true } : {}) }, 'Approved')}>Approve</button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {tasks && tasks.length === 0 && view === 'mine' && (
        <Empty title="You’re free">Ask the assistant to plan something, or pick up an unassigned task.</Empty>
      )}
    </main>
  )
}

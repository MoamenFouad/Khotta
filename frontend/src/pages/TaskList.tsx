import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, type Summary, type Task } from '../api'
import { Avatar, AvatarStack, Empty, I, ProjectIcon, Spinner, TaskRow, assigneesOf, isDoneFor, useRefreshOnReturn } from '../components'
import { useApp } from '../store'
import { dueLabel, plural } from '../util'

/** A task as the tile pages get it: with its project, and when I finished my part. */
type ListTask = Task & { project_name: string; project_color: string; my_done_at: string | null }
type View = 'today' | 'overdue' | 'mine' | 'review'

const PAGES: Record<View, { title: string }> = {
  today: { title: 'Due today' },
  overdue: { title: 'Overdue' },
  mine: { title: 'Assigned to me' },
  review: { title: 'Needs review' },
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
  const { me, people, toast, refreshTeam } = useApp()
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
  useRefreshOnReturn(load)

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

  const who = (id: number | null | undefined) => (id === me?.id ? 'you' : (people[id || 0]?.name || 'someone').split(' ')[0])
  const reviewBy = (t: ListTask) => {
    const ids = assigneesOf(t)
    return ids.length ? `from ${ids.length > 1 ? `${who(ids[0])} and ${ids.length - 1} more` : who(ids[0])[0].toUpperCase() + who(ids[0]).slice(1)}` : ''
  }
  const sub = !tasks ? '' : view === 'overdue' ? (tasks.length ? 'Move it, finish it, or let Khotta re-plan' : 'Nothing is late. Nice work.')
    : view === 'review' ? 'In projects where you are an admin'
    : view === 'today' ? `${doneToday.length} of ${tasks.length + doneToday.length} done today`
    : `${plural(tasks.length, 'task')}${summary ? `, ${summary.my.due_today} due today` : ''}`
  const otherNames = (t: ListTask) => assigneesOf(t).filter((id) => id !== me?.id).map((id) => who(id))
  const replanQ = () => {
    const names = [...new Set((tasks || []).flatMap(otherNames))]
    return `These tasks are overdue: ${(tasks || []).map((t) => `"${t.title}" in ${t.project_name}`).join(', ')}. Re-plan them so they fit, move what needs moving to tomorrow${names.length ? ` and tell ${names.join(' and ')}` : ''}.`
  }

  return (
    <main className="page">
      <div className="top-actions">
        <button className="pill-back" onClick={() => nav('/projects')} aria-label="Back to Projects"><I.back /><span>Projects</span></button>
      </div>
      <div>
        <h1 className="large-title">{page.title}</h1>
        {sub && <p className="eyebrow" style={{ marginTop: 4 }}>{sub}</p>}
      </div>

      {!tasks && <Spinner />}

      {tasks && view === 'today' && (
        <>
          {tasks.length > 0 && <section className="section"><p className="lbl">To do</p><div className="list">{tasks.map(row)}</div></section>}
          {doneToday.length > 0 && <section className="section"><p className="lbl">Finished today</p><div className="list">{doneToday.map(row)}</div></section>}
          {tasks.length + doneToday.length === 0 && <Empty title="Nothing due today">Enjoy it, or get ahead on what’s coming up.</Empty>}
        </>
      )}

      {tasks && view === 'overdue' && tasks.length > 0 && (
        <>
          <section className="section">
            <p className="lbl">Your part is still open</p>
            <div className="list">
              {tasks.map((t) => (
                <div key={t.id} className="row late-row">
                  <ProjectIcon project={{ id: t.project_id, name: t.project_name }} size={36} />
                  <button className="grow late-main" onClick={() => open(t)}>
                    <span className="t one-line" dir="auto">{t.title}</span>
                    <span className="s late icon-line">{lateBy(t.due_at)}{assigneesOf(t).length > 0 && <AvatarStack ids={assigneesOf(t)} size={16} doneIds={t.done_ids} />}</span>
                  </button>
                  <button className="btn small" disabled={busy === t.id}
                    onClick={() => patch(t, { due_at: tomorrowAt(t.due_at) }, `Moved to ${dueLabel(tomorrowAt(t.due_at))}`)}>Tomorrow</button>
                </div>
              ))}
            </div>
          </section>
          <div className="card suggest">
            <span className="khotta-mark sm32" aria-hidden="true"><i /><i /><i /><b /></span>
            <span className="grow" style={{ fontSize: 14, lineHeight: '20px' }}>
              {tasks.length === 1 ? 'Push it to tomorrow' : `Push ${tasks.length === 2 ? 'both' : `all ${tasks.length}`} to tomorrow`}
              {(() => { const n = [...new Set(tasks.flatMap(otherNames))]; return n.length ? ` and tell ${n.join(' and ')}?` : '?' })()}
            </span>
            <button className="btn primary small" onClick={() => nav(`/assistant?q=${encodeURIComponent(replanQ())}`)}>Do it</button>
          </div>
        </>
      )}

      {tasks && view === 'mine' && (
        <>
          {projects.length > 1 && (
            <div className="fchips" role="group" aria-label="Filter by project">
              <button className={project === null ? 'on' : ''} aria-pressed={project === null} onClick={() => setProject(null)}>All {tasks.length}</button>
              {projects.map((p) => (
                <button key={p.id} className={project === p.id ? 'on' : ''} aria-pressed={project === p.id} onClick={() => setProject(p.id)}>
                  {p.name} {p.n}
                </button>
              ))}
            </div>
          )}
          {BUCKETS.map((b) => {
            const items = shown.filter((t) => bucket(t.due_at) === b)
            return items.length ? (
              <section key={b} className="section">
                <p className={`lbl ${b === 'Overdue' ? 'late' : ''}`}>{b}</p>
                <div className="list">{items.map(row)}</div>
              </section>
            ) : null
          })}
          {tasks.length === 0 && <Empty title="You’re free">Ask Khotta to plan something, or pick up an unassigned task.</Empty>}
        </>
      )}

      {tasks && view === 'review' && (
        <>
          {tasks.map((t) => (
            <div key={t.id} className="card review-card">
              <button className="review-main" onClick={() => open(t)}>
                <Avatar id={assigneesOf(t)[0]} name={people[assigneesOf(t)[0] || 0]?.name} size={32} />
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="t one-line" style={{ fontWeight: 600 }} dir="auto">{t.title}</span>
                  <span className="s icon-line"><ProjectIcon project={{ id: t.project_id, name: t.project_name }} size={16} className="pdot" /><span className="one-line">{t.project_name}{reviewBy(t) ? `, ${reviewBy(t)}` : ''}</span></span>
                </span>
              </button>
              <div className="review-btns">
                <button className="btn" disabled={busy === t.id} onClick={() => patch(t, { status: 'in_progress' }, 'Sent back')}>Send back</button>
                <button className="btn primary" disabled={busy === t.id}
                  onClick={() => patch(t, { status: 'done', ...(assigneesOf(t).length > 1 ? { for_everyone: true } : {}) }, 'Approved')}>Approve</button>
              </div>
            </div>
          ))}
          {tasks.length === 0 && <Empty title="Nothing to review">When someone moves a task to Review in a project you run, it shows up here.</Empty>}
          {doneToday.length > 0 && (
            <section className="section">
              <p className="lbl">Finished today</p>
              <div className="list">
                {doneToday.map((t) => (
                  <button key={t.id} className="row" style={{ minHeight: 60, '--inset': '60px' } as React.CSSProperties} onClick={() => open(t)}>
                    <Avatar id={assigneesOf(t)[0]} name={people[assigneesOf(t)[0] || 0]?.name} size={28} />
                    <span className="grow"><span className="t one-line" dir="auto">{t.title}</span><span className="s">{t.project_name}</span></span>
                    <I.check size={16} color="var(--green-text)" />
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </main>
  )
}

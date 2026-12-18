import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, type ActivityItem, type Project, type Summary, type Task } from '../api'
import { QuickAdd } from '../QuickAdd'
import { WeekStrip, agendaGroups, dayStart, type AgendaGroup } from '../Agenda'
import { coverColor, projectCover } from '../covers'
import { Avatar, Empty, I, ProjectIcon, Spinner, TaskRow, LoadError, assigneesOf, isDoneFor, useNudges, useRefreshOnReturn, viewStatus } from '../components'
import { enablePush, pushPermission } from '../push'
import { useApp } from '../store'
import { describeActivity, dueHeadline, dueState, isIOS, isStandalone, sameLocalDay, timeLabel } from '../util'

const ONLINE_MS = 5 * 60 * 1000
const PUSH_LATER_KEY = 'khotta.pushLater'

/** Big countdown: "7:59" with ":12" quieter, or "2d 4h" with " 10m" quieter. */
function Countdown({ iso }: { iso: string }) {
  let s = Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000))
  const d = Math.floor(s / 86400); s -= d * 86400
  const h = Math.floor(s / 3600); s -= h * 3600
  const m = Math.floor(s / 60); s -= m * 60
  const p = (n: number) => String(n).padStart(2, '0')
  return d > 0
    ? <p className="hero-clock" aria-label={`${d} days ${h} hours left`}>{d}d {h}h<span> {p(m)}m</span></p>
    : <p className="hero-clock" aria-label={`${h} hours ${m} minutes left`}>{h}:{p(m)}<span>:{p(s)}</span></p>
}

export default function Today() {
  const { me, team, people, toast, unread, refreshTeam } = useApp()
  const nav = useNavigate()
  const [tasks, setTasks] = useState<Task[] | null>(null)
  const [loadErr, setLoadErr] = useState<string | null>(null)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [adding, setAdding] = useState(false)
  const [day, setDay] = useState<number | null>(null)  // week strip: 0 is today
  const loaded = useRef(false)  // after the first load, a failed refresh is a toast, not an error screen
  const [projects, setProjects] = useState<Record<number, Project>>({})
  const [feed, setFeed] = useState<ActivityItem[]>([])
  const [perm, setPerm] = useState(pushPermission())
  const [, tick] = useState(0)

  const load = useCallback(async () => {
    try {
      const [t, p, f] = await Promise.all([
        api<Task[]>('/api/team/my-tasks'), api<Project[]>('/api/projects'), api<ActivityItem[]>('/api/team/activity'),
      ])
      setTasks(t)
      setProjects(Object.fromEntries(p.map((x) => [x.id, x])))
      setFeed(f); setLoadErr(null); loaded.current = true
      api<Summary>('/api/team/summary').then(setSummary).catch(() => {})
    } catch (e) { if (loaded.current) toast((e as Error).message); else setLoadErr((e as Error).message) }
  }, [toast])

  useEffect(() => { load() }, [load])
  useRefreshOnReturn(load)
  useEffect(() => { const id = window.setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(id) }, [])

  async function setStatus(t: Task, status: Task['status']) {
    try {
      const before = viewStatus(t, me?.id)
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status } })
      if (status === 'done') toast(assigneesOf(t).length > 1 ? 'Your part is done' : `Done: ${t.title}`, { label: 'Undo', run: () => setStatus(t, before === 'done' ? 'todo' : before) })
      load(); refreshTeam()
    } catch (e) { toast((e as Error).message) }
  }

  // "Not now" hides the notifications card on this phone for a week.
  const [pushLater, setPushLater] = useState(() => Number(localStorage.getItem(PUSH_LATER_KEY) || 0) > Date.now())
  function notNow() {
    try { localStorage.setItem(PUSH_LATER_KEY, String(Date.now() + 7 * 86400000)) } catch { /* private mode */ }
    setPushLater(true)
  }

  async function turnOnPush() {
    try { toast(await enablePush()) } catch (e) { toast((e as Error).message) }
    setPerm(pushPermission())
  }

  const open = (t: Task) => nav(`/projects/${t.project_id}?task=${t.id}`)
  const today = new Date()
  const others = (team?.people || []).filter((p) => p.id !== me?.id)
  const online = (id: number) => { const p = people[id] as { last_active?: string | null } | undefined; return !!p?.last_active && Date.now() - new Date(p.last_active).getTime() < ONLINE_MS }

  const hero = tasks?.find((t) => t.due_at && dueState(t.due_at) !== 'overdue') || tasks?.find((t) => t.due_at)
  const rest = (tasks || []).filter((t) => t.id !== hero?.id)
  const shared = !!hero && assigneesOf(hero).length > 1
  const { nudged, nudge } = useNudges(shared ? hero!.id : null)
  // A day picked on the week strip shows only that day (the countdown card steps aside); otherwise the agenda.
  const picked = day === null ? null : dayStart(day)
  const groups: AgendaGroup[] = picked
    ? [{ key: 'day', title: day === 0 ? 'Today' : picked.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }), items: (tasks || []).filter((t) => sameLocalDay(t.due_at, picked)) }]
    : agendaGroups(rest)

  // Short lines like the design: "Amr finished his part", task and time underneath.
  const happeningTitle = (a: ActivityItem) => {
    const who = a.user_name.split(' ')[0]
    if (a.action === 'part_done') return `${who} finished their part`
    if (a.action === 'task_moved' && a.detail.endsWith('done')) return `${who} finished a task`
    if (a.action === 'task_moved' && a.detail.endsWith('in_progress')) return `${who} started working`
    if (a.action === 'task_commented') return `${who} left a comment`
    if (a.action === 'task_created') return `${who} added a task`
    return describeActivity(a, me?.id)
  }
  const happening = feed.filter((a) => a.user_id && a.user_id !== me?.id && Date.now() - new Date(a.created_at).getTime() < 24 * 3600 * 1000).slice(0, 2)

  return (
    <main className="page today">
      <header className="today-head">
        <div className="title-row">
          <h1 className="large-title">Today</h1>
          <span className="head-btns">
            <Link to="/inbox" className="round-btn" aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'}>
              <I.bell />{unread > 0 && <span className="dot-badge" />}
            </Link>
            <button className="round-btn" onClick={() => setAdding(true)} aria-label="New task"><I.plus /></button>
            <Link to="/profile" aria-label="Your profile" className="head-photo"><Avatar id={me?.id} name={me?.name} size={32} /></Link>
          </span>
        </div>
        <div className="title-row sub">
          <p className="eyebrow">{today.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          {others.length > 0 && (
            <Link to="/team" className="face-stack" aria-label="Your team">
              {others.slice(0, 4).map((p) => <span key={p.id} className={online(p.id) ? 'av-on' : undefined}><Avatar id={p.id} name={p.name} size={26} /></span>)}
            </Link>
          )}
        </div>
      </header>

      {isIOS() && !isStandalone() && (
        <div className="card note">Open Khotta from your Home Screen so notifications and the mic work: tap Share, then “Add to Home Screen”.</div>
      )}
      {perm === 'default' && (isStandalone() || !isIOS()) && !pushLater && (
        <div className="card note push-note">
          <span className="push-ic" aria-hidden="true"><I.bell size={20} /></span>
          <span className="grow">
            <span>Turn on notifications to hear when you get a task or a deadline gets close.</span>
            <span className="push-btns">
              <button className="btn primary small" onClick={turnOnPush}>Turn on</button>
              <button className="btn small plain" onClick={notNow}>Not now</button>
            </span>
          </span>
        </div>
      )}

      {/* Your lists, one tap away (they were tiles on Projects). Counts come from the same place as the pages. */}
      {summary && (summary.my.open + summary.team.review_waiting) > 0 && (
        <nav className="sum-chips" aria-label="Your lists">
          {summary.my.overdue > 0 && <Link to="/tasks/overdue" className="sum-chip late"><b>{summary.my.overdue}</b> overdue</Link>}
          {summary.my.due_today > 0 && <Link to="/tasks/today" className="sum-chip"><b>{summary.my.due_today}</b> due today</Link>}
          {summary.team.review_waiting > 0 && <Link to="/tasks/review" className="sum-chip"><b>{summary.team.review_waiting}</b> to review</Link>}
          <Link to="/tasks/mine" className="sum-chip"><b>{summary.my.open}</b> mine</Link>
        </nav>
      )}

      {tasks && tasks.length > 0 && <WeekStrip tasks={tasks} day={day} onPick={setDay} />}

      {!tasks && (loadErr ? <LoadError message={loadErr} onRetry={() => { setLoadErr(null); load() }} /> : <Spinner />)}
      {tasks && tasks.length === 0 && (
        <Empty title="Nothing on your plate" icon={<I.check size={26} color="currentColor" />}
          action={<Link to="/assistant" className="btn primary small">Plan with Khotta</Link>}>
          Tap the mic and talk through what’s coming up, or tap + to add a task.
        </Empty>
      )}

      {hero && hero.due_at && day === null && (
        <section className="hero-card with-art">
          <img className="hero-art" src={projects[hero.project_id]?.thumb_url || projectCover(hero.project_id)} alt="" aria-hidden="true" />
          <div className="hero-top">
            <span className={new Date(hero.due_at).getTime() - Date.now() < 24 * 3600 * 1000 ? 'soon' : undefined}>{dueHeadline(hero.due_at)}</span>
            {projects[hero.project_id] && (
              <span className="hero-proj"><ProjectIcon project={projects[hero.project_id]} size={16} className="pdot" />{projects[hero.project_id].name}</span>
            )}
          </div>
          <button className="hero-title" onClick={() => open(hero)} dir="auto">{hero.title}</button>
          {dueState(hero.due_at) === 'overdue' ? <p className="hero-clock late-clock">Late</p> : <Countdown iso={hero.due_at} />}
          {assigneesOf(hero).length <= 1 ? (
            <p className="hero-solo">{[hero.estimate_hours ? `About ${hero.estimate_hours} h of work` : '', hero.status === 'in_progress' ? 'You started it' : '', hero.checklist_total ? `${hero.checklist_done} of ${hero.checklist_total} steps` : ''].filter(Boolean).join(', ') || 'Just you on this one'}</p>
          ) : (
          <div className="hero-people">
            {[...assigneesOf(hero)].sort((a, b) => Number(!!hero.parts?.find((x) => x.user_id === b)?.done_at) - Number(!!hero.parts?.find((x) => x.user_id === a)?.done_at)).slice(0, 4).map((id) => {
              const part = hero.parts?.find((x) => x.user_id === id)
              const done = assigneesOf(hero).length > 1 ? !!part?.done_at : isDoneFor(hero, id)
              const name = id === me?.id ? 'You' : (people[id]?.name || 'Someone').split(' ')[0]
              return (
                <div key={id} className={`hp ${done ? 'done' : ''}`}>
                  <span className="ring"><Avatar id={id} name={people[id]?.name || name} size={36} />{done && <span className="tick"><I.check size={10} color="#fff" /></span>}</span>
                  <span className="n">{name}</span>
                  {!done && id !== me?.id
                    ? (nudged.includes(id) ? <span className="w">Nudged</span> : <button className="hp-nudge" onClick={() => nudge(id, name)} aria-label={`Nudge ${name}`}>Nudge</button>)
                    : <span className="w">{done && part?.done_at ? timeLabel(new Date(part.done_at)) : done ? 'Done' : hero.status === 'in_progress' ? 'On it' : 'Not yet'}</span>}
                </div>
              )
            })}
          </div>
          )}
          <button className="btn white" style={{ width: '100%' }} onClick={() => setStatus(hero, 'done')}>
            {assigneesOf(hero).length > 1 ? 'Mark my part done' : 'Mark done'}
          </button>
        </section>
      )}

      {groups.map((g) => (
        <section key={g.key} className="section">
          <p className={`lbl ${g.key === 'late' ? 'late' : ''} ${picked ? 'lbl-row' : ''}`}>
            {g.title}{picked && <button className="link-btn" onClick={() => setDay(null)}>Show all</button>}
          </p>
          {g.items.length === 0 ? (
            <p className="day-empty">Nothing due {day === 0 ? 'today' : `on ${picked!.toLocaleDateString('en-GB', { weekday: 'long' })}`}. Tap + to add something.</p>
          ) : (
          <div className="list">
            {g.items.map((t) => (
              <TaskRow key={t.id} task={t} onOpen={() => open(t)} onToggle={() => setStatus(t, isDoneFor(t, me?.id) ? 'todo' : 'done')}
                projectName={projects[t.project_id]?.name} agenda={{ color: coverColor(t.project_id) }} />
            ))}
          </div>
          )}
        </section>
      ))}

      {happening.length > 0 && (
        <section className="section">
          <p className="lbl livedot">Happening now</p>
          <div className="list sky">
            {happening.map((a) => (
              <button key={a.id} className="row" style={{ minHeight: 56, '--inset': '60px' } as React.CSSProperties}
                onClick={() => nav(a.task_id ? `/projects/${a.project_id}?task=${a.task_id}` : `/projects/${a.project_id}`)}>
                <span className={online(a.user_id!) ? 'av-on' : undefined}><Avatar id={a.user_id} name={a.user_name} size={32} /></span>
                <span className="grow">
                  <span className="t one-line" dir="auto">{happeningTitle(a)}</span>
                  <span className="s one-line" dir="auto">{a.task_title || a.project_name}, {timeLabel(new Date(a.created_at))}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <QuickAdd open={adding} onClose={() => setAdding(false)} projects={Object.values(projects)} onAdded={() => { load(); refreshTeam() }} />
    </main>
  )
}

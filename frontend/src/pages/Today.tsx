import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, type ActivityItem, type Project, type Summary, type Task } from '../api'
import { Avatar, Empty, I, Spinner, TaskRow, isDoneFor } from '../components'
import { enablePush, pushPermission } from '../push'
import { useApp } from '../store'
import { countdown, describeActivity, dueState, isIOS, isStandalone, sameLocalDay, shortAgo, PRIORITY_LABEL } from '../util'

const DAY = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

function weekDays() {
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 1) % 7)) // Saturday
  return Array.from({ length: 7 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i))
}

export default function Today() {
  const { me, toast, unread, refreshTeam } = useApp()
  const nav = useNavigate()
  const [tasks, setTasks] = useState<Task[] | null>(null)
  const [projects, setProjects] = useState<Record<number, Project>>({})
  const [summary, setSummary] = useState<Summary | null>(null)
  const [feed, setFeed] = useState<ActivityItem[]>([])
  const [perm, setPerm] = useState(pushPermission())
  const [tips, setTips] = useState<string | null>(null)
  const [tipsBusy, setTipsBusy] = useState(false)
  const [picked, setPicked] = useState<Date | null>(null)
  const [, tick] = useState(0)

  const load = useCallback(async () => {
    try {
      const [t, p, s, f] = await Promise.all([
        api<Task[]>('/api/team/my-tasks'), api<Project[]>('/api/projects'),
        api<Summary>('/api/team/summary'), api<ActivityItem[]>('/api/team/activity'),
      ])
      setTasks(t)
      setProjects(Object.fromEntries(p.map((x) => [x.id, x])))
      setSummary(s)
      setFeed(f)
    } catch (e) { toast((e as Error).message) }
  }, [toast])

  useEffect(() => { load() }, [load])
  useEffect(() => { const id = window.setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(id) }, [])

  const days = useMemo(weekDays, [])
  const today = new Date()

  async function setStatus(t: Task, status: Task['status']) {
    try {
      await api(`/api/tasks/${t.id}`, { method: 'PATCH', body: { status } })
      if (status === 'done') toast(`Done: ${t.title}`)
      load(); refreshTeam()
    } catch (e) { toast((e as Error).message) }
  }

  async function turnOnPush() {
    try { toast(await enablePush()) } catch (e) { toast((e as Error).message) }
    setPerm(pushPermission())
  }

  async function getTips() {
    setTipsBusy(true)
    try { setTips((await api<{ text: string }>('/api/ai/suggestions')).text) } catch (e) { toast((e as Error).message) }
    setTipsBusy(false)
  }

  const open = (t: Task) => nav(`/projects/${t.project_id}?task=${t.id}`)
  const pname = (t: Task) => projects[t.project_id]?.name
  const row = (t: Task) => (
    <TaskRow key={t.id} task={t} onOpen={() => open(t)} onToggle={() => setStatus(t, isDoneFor(t, me?.id) ? 'todo' : 'done')} projectName={pname(t)} />
  )

  const groups: { key: string; title: string; red?: boolean; items: Task[] }[] = []
  if (tasks && !picked) {
    const late = tasks.filter((t) => dueState(t.due_at) === 'overdue')
    const now = tasks.filter((t) => dueState(t.due_at) === 'today')
    const soon = tasks.filter((t) => ['soon', 'later'].includes(dueState(t.due_at)))
    const none = tasks.filter((t) => !t.due_at)
    if (late.length) groups.push({ key: 'late', title: 'Overdue', red: true, items: late })
    if (now.length) groups.push({ key: 'today', title: 'Today', items: now })
    if (soon.length) groups.push({ key: 'soon', title: 'Coming Up', items: soon })
    if (none.length) groups.push({ key: 'none', title: 'No Due Date', items: none })
  }
  const dayTasks = picked && tasks ? tasks.filter((t) => sameLocalDay(t.due_at, picked)) : []

  const upNext = tasks?.find((t) => t.due_at && new Date(t.due_at) > new Date()) || tasks?.find((t) => t.due_at)
  const greeting = today.getHours() < 12 ? 'Good morning' : today.getHours() < 18 ? 'Good afternoon' : 'Good evening'
  const my = summary?.my
  const team = summary?.team

  return (
    <main className="page">
      <div className="topbar">
        <div className="right">
          <Link to="/inbox" className="round-btn plain" aria-label={unread ? `Notifications, ${unread} new` : 'Notifications'}>
            <I.bell />{unread > 0 && <span className="dot-badge" />}
          </Link>
          <Link to="/settings" aria-label="Your settings"><Avatar id={me?.id} name={me?.name} size={44} /></Link>
        </div>
      </div>

      <header>
        <p className="eyebrow">{today.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <h1 className="large-title">{picked ? DAY[picked.getDay()][0] + DAY[picked.getDay()].slice(1).toLowerCase() + ' ' + picked.getDate() : 'Today'}</h1>
        {!picked && <p className="lede">{greeting}, {me?.name.split(' ')[0]}</p>}
      </header>

      <div className="week" role="tablist" aria-label="This week">
        {days.map((d) => {
          const isToday = sameLocalDay(d.toISOString(), today)
          const on = picked ? sameLocalDay(d.toISOString(), picked) : isToday
          const due = tasks?.filter((t) => sameLocalDay(t.due_at, d)) || []
          const late = due.some((t) => dueState(t.due_at) === 'overdue')
          return (
            <button key={d.toISOString()} role="tab" aria-selected={on} className={`${on ? 'on' : ''} ${isToday ? 'today' : ''}`}
              onClick={() => setPicked(isToday ? null : d)}>
              <span className="d">{DAY[d.getDay()]}</span><span className="n">{d.getDate()}</span>
              <span className={`dot ${late ? 'late' : due.length ? 'has' : ''}`} />
            </button>
          )
        })}
      </div>

      {isIOS() && !isStandalone() && (
        <div className="banner">Open Khotta from your Home Screen so notifications and the mic work: tap Share, then “Add to Home Screen”.</div>
      )}
      {perm === 'default' && (isStandalone() || !isIOS()) && (
        <div className="banner">
          <span>Turn on notifications to hear when you get a task or a deadline gets close.</span>
          <button className="btn primary small" style={{ alignSelf: 'flex-start' }} onClick={turnOnPush}>Turn On Notifications</button>
        </div>
      )}

      {picked ? (
        <section className="section">
          <div className="list">
            {dayTasks.length ? dayTasks.map(row) : <p className="empty-row">Nothing due this day.</p>}
          </div>
        </section>
      ) : (
        <>
          {my && team && (
            <div className="card rings">
              <div className="ring-wrap">
                <svg viewBox="0 0 100 100" width="92" height="92" aria-hidden="true">
                  <circle cx="50" cy="50" r="42" fill="none" style={{ stroke: 'var(--track)' }} strokeWidth="12" />
                  {my.done_today > 0 && <circle cx="50" cy="50" r="42" fill="none" style={{ stroke: 'var(--green)' }} strokeWidth="12" strokeLinecap="round"
                    strokeDasharray={`${264 * Math.min(1, my.done_today / Math.max(1, my.planned_today))} 264`} />}
                  <circle cx="50" cy="50" r="27" fill="none" style={{ stroke: 'var(--track)' }} strokeWidth="10" />
                  {team.due_week_done > 0 && <circle cx="50" cy="50" r="27" fill="none" style={{ stroke: 'var(--link)' }} strokeWidth="10" strokeLinecap="round"
                    strokeDasharray={`${170 * Math.min(1, team.due_week_done / Math.max(1, team.due_week_total))} 170`} />}
                </svg>
                <span className="mid">{my.done_today}/{my.planned_today}</span>
              </div>
              <div className="ring-stats">
                <div><p className="k">Done today</p><p className="v" style={{ color: 'var(--green-text)' }}>{my.done_today} of {my.planned_today}</p></div>
                <div><p className="k">Team this week</p><p className="v" style={{ color: 'var(--link)' }}>{team.due_week_done} of {team.due_week_total}</p></div>
              </div>
              <div className="streak">
                <span className="s"><I.flame />{my.streak ? `${my.streak} ${my.streak === 1 ? 'day' : 'days'}` : 'None yet'}</span>
                <span className="t">on-time<br />streak</span>
              </div>
            </div>
          )}

          {upNext && (
            <section className="section">
              <h2 className="section-title">Up Next</h2>
              <div className="upnext">
                <svg className="rings-bg" viewBox="0 0 200 200" width="200" height="200" aria-hidden="true"><circle cx="100" cy="100" r="90" fill="none" stroke="#fff" strokeWidth="2" /><circle cx="100" cy="100" r="60" fill="none" stroke="#fff" strokeWidth="2" /><circle cx="100" cy="100" r="30" fill="none" stroke="#fff" strokeWidth="2" /></svg>
                <div className="chips">
                  {pname(upNext) && <span className="p">{pname(upNext)}</span>}
                  {(upNext.priority === 'high' || upNext.priority === 'urgent') && <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}><I.flag size={14} color="#FFB340" />{PRIORITY_LABEL[upNext.priority]}</span>}
                </div>
                <div>
                  <h3 dir="auto">{upNext.title}</h3>
                  {upNext.description && <p className="desc" dir="auto">{upNext.description.slice(0, 120)}</p>}
                </div>
                <div className="due">
                  <div>
                    <p className="k">{dueState(upNext.due_at) === 'overdue' ? 'Overdue since' : 'Due in'}</p>
                    <p className="clock">{dueState(upNext.due_at) === 'overdue' ? new Date(upNext.due_at!).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit' }) : countdown(upNext.due_at)}</p>
                  </div>
                  {upNext.estimate_hours ? <span className="k">About {upNext.estimate_hours} h of work</span> : null}
                </div>
                <div className="actions">
                  {upNext.status === 'in_progress'
                    ? <button className="btn white" onClick={() => setStatus(upNext, 'done')}><I.check size={16} />Mark Done</button>
                    : <button className="btn white" onClick={() => setStatus(upNext, 'in_progress')}><I.play />Start</button>}
                  <button className="btn glass" onClick={() => open(upNext)}>Open</button>
                </div>
              </div>
            </section>
          )}

          <div className="card">
            <div className="suggest-head">
              <span className="row-icon" style={{ width: 26, height: 26, background: 'var(--hero)', color: '#FFFDF8' }}><I.sparkle size={15} /></span>
              Ask Khotta
            </div>
            {tips ? <p className="suggest-text" dir="auto">{tips}</p> : <p className="suggest-text">Not sure where to start? Get three suggestions based on everyone’s load and deadlines.</p>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn primary small" onClick={getTips} disabled={tipsBusy}>{tipsBusy ? 'Thinking…' : tips ? 'Ask Again' : 'What Should I Focus On?'}</button>
              {tips && <button className="btn small" onClick={() => setTips(null)}>Got It</button>}
            </div>
          </div>

          {!tasks && <Spinner />}
          {tasks && tasks.length === 0 && (
            <Empty title="Nothing on your plate">Tap the mic and talk through what’s coming up, or open a project and add a task.</Empty>
          )}
          {groups.map((g) => (
            <section key={g.key} className="section">
              <h2 className={`section-title ${g.red ? 'red' : ''}`}>{g.title}</h2>
              <div className="list">{g.items.map(row)}</div>
            </section>
          ))}

          {feed.length > 0 && (
            <section className="section">
              <h2 className="section-title">Team Activity</h2>
              <div className="list">
                {feed.slice(0, 4).map((a) => (
                  <div key={a.id} className="feed-row">
                    <Avatar id={a.user_id} name={a.user_name} size={32} />
                    <span style={{ flex: 1 }} dir="auto">{describeActivity(a, me?.id)}</span>
                    <span className="when">{shortAgo(a.created_at)}</span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </main>
  )
}

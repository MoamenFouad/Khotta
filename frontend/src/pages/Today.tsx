import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Project, type Task } from '../api'
import { Empty, Spinner, TaskCard } from '../components'
import { enablePush, pushPermission } from '../push'
import { useApp } from '../store'
import { dueState, isIOS, isStandalone } from '../util'

function greeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 18) return 'Good afternoon'
  return 'Good evening'
}

export default function Today() {
  const { me, toast } = useApp()
  const nav = useNavigate()
  const [tasks, setTasks] = useState<Task[] | null>(null)
  const [projects, setProjects] = useState<Record<number, Project>>({})
  const [perm, setPerm] = useState(pushPermission())
  const [tips, setTips] = useState<string | null>(null)
  const [tipsBusy, setTipsBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const [t, p] = await Promise.all([api<Task[]>('/api/team/my-tasks'), api<Project[]>('/api/projects')])
      setTasks(t)
      setProjects(Object.fromEntries(p.map((x) => [x.id, x])))
    } catch (e) { toast((e as Error).message) }
  }, [toast])

  useEffect(() => { load() }, [load])

  async function turnOnPush() {
    try { toast(await enablePush()) } catch (e) { toast((e as Error).message) }
    setPerm(pushPermission())
  }

  async function getTips() {
    setTipsBusy(true)
    try { setTips((await api<{ text: string }>('/api/ai/suggestions')).text) } catch (e) { toast((e as Error).message) }
    setTipsBusy(false)
  }

  const groups: { key: string; title: string; items: Task[] }[] = []
  if (tasks) {
    const late = tasks.filter((t) => dueState(t.due_at) === 'overdue')
    const today = tasks.filter((t) => dueState(t.due_at) === 'today')
    const soon = tasks.filter((t) => dueState(t.due_at) === 'soon' || dueState(t.due_at) === 'later')
    const none = tasks.filter((t) => !t.due_at)
    if (late.length) groups.push({ key: 'late', title: 'Overdue', items: late })
    if (today.length) groups.push({ key: 'today', title: 'Today', items: today })
    if (soon.length) groups.push({ key: 'soon', title: 'Coming up', items: soon })
    if (none.length) groups.push({ key: 'none', title: 'No due date', items: none })
  }

  const open = (t: Task) => nav(`/projects/${t.project_id}?task=${t.id}`)
  const firstName = me?.name.split(' ')[0]

  return (
    <main className="page">
      <header className="page-head with-bell">
        <p className="eyebrow-date">{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <h1>{greeting()}, {firstName}</h1>
      </header>

      {isIOS() && !isStandalone() && (
        <div className="banner">
          <p>Open Khotta from your Home Screen so notifications and the mic work: tap Share, then “Add to Home Screen”.</p>
        </div>
      )}
      {perm === 'default' && (isStandalone() || !isIOS()) && (
        <div className="banner">
          <p>Turn on notifications to hear when you get a task or a deadline gets close.</p>
          <button className="btn primary small" onClick={turnOnPush}>Turn on notifications</button>
        </div>
      )}

      <section className="tips">
        {tips ? (
          <div className="tips-box">
            <p className="tips-text" dir="auto">{tips}</p>
            <button className="link-btn" onClick={() => setTips(null)}>Got it</button>
          </div>
        ) : (
          <button className="btn ghost wide" onClick={getTips} disabled={tipsBusy}>
            {tipsBusy ? 'Thinking…' : 'What should I focus on today?'}
          </button>
        )}
      </section>

      {!tasks && <Spinner />}
      {tasks && tasks.length === 0 && (
        <Empty title="Nothing on your plate">
          <p>Tap the mic and talk through what’s coming up, or open a project and add a task.</p>
        </Empty>
      )}
      {groups.map((g) => (
        <section key={g.key} className={`group group-${g.key}`}>
          <h2 className="group-title">{g.title} <span className="count">{g.items.length}</span></h2>
          <div className="stack">
            {g.items.map((t) => (
              <TaskCard key={t.id} task={t} onOpen={() => open(t)}
                showProject={projects[t.project_id] && { name: projects[t.project_id].name, color: projects[t.project_id].color }} />
            ))}
          </div>
        </section>
      ))}
    </main>
  )
}

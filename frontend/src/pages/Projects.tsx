import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, type Project, type Summary } from '../api'
import { Empty, I, Ring, Sheet, SheetNav, Spinner } from '../components'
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
  const { toast, team, me } = useApp()
  const nav = useNavigate()
  const [list, setList] = useState<Project[] | null>(null)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [archived, setArchived] = useState(false)
  const [q, setQ] = useState('')
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [deadline, setDeadline] = useState('')
  const [color, setColor] = useState(PROJECT_COLORS[0])
  const [members, setMembers] = useState<number[]>([])

  const load = useCallback(async () => {
    try {
      const [p, s] = await Promise.all([api<Project[]>(`/api/projects${archived ? '?archived=true' : ''}`), api<Summary>('/api/team/summary')])
      setList(p); setSummary(s)
    } catch (e) { toast((e as Error).message) }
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

  const shown = (list || []).filter((p) => (archived || p.status === 'active') && p.name.toLowerCase().includes(q.trim().toLowerCase()))
  const withDeadline = shown.filter((p) => p.deadline && (daysLeft(p.deadline) ?? -1) >= 0).sort((a, b) => +new Date(a.deadline!) - +new Date(b.deadline!))
  const my = summary?.my

  const tiles = [
    { name: 'Today', num: my?.due_today ?? 0, color: '#4A63A8', to: '/tasks/today', icon: <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M7 3v3M17 3v3M4 9h16M5 5h14v15H5z" /></svg> },
    { name: 'Overdue', num: my?.overdue ?? 0, color: '#E5484D', to: '/tasks/overdue', icon: <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" strokeWidth="2.8" strokeLinecap="round" aria-hidden="true"><path d="M12 6v7M12 17v.5" /></svg> },
    { name: 'Assigned to Me', num: my?.open ?? 0, color: '#E8912D', to: '/tasks/mine', icon: <svg viewBox="0 0 24 24" width="16" height="16" fill="#fff" aria-hidden="true"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0H5Z" /></svg> },
    { name: 'Needs Review', num: summary?.team.review_waiting ?? 0, color: '#8E6CC0', to: '/tasks/review', icon: <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="2.5" /></svg> },
  ]

  return (
    <main className="page">
      <div className="topbar">
        <div className="right"><button className="round-btn" onClick={openCreate} aria-label="New project"><I.plus /></button></div>
      </div>
      <h1 className="large-title" style={{ marginTop: -12 }}>Projects</h1>

      <label className="search">
        <I.search /><span className="sr">Search projects</span>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search projects" />
        <Link to="/assistant" aria-label="Ask the assistant" style={{ color: 'inherit', display: 'flex' }}><I.mic size={17} /></Link>
      </label>

      <div className="tiles two">
        {tiles.map((t) => (
          <Link key={t.name} to={t.to} className="smart-tile">
            <span className="top"><span className="ic" style={{ background: t.color }}>{t.icon}</span><span className="num">{t.num}</span></span>
            <span className="name">{t.name}</span>
          </Link>
        ))}
      </div>

      <section className="section">
        <h2 className="section-title">{archived ? 'All Projects' : 'Active'}</h2>
        {!list && <Spinner />}
        {list && shown.length === 0 && (
          <Empty title={q ? 'No matches' : 'No projects yet'}>{q ? 'Try another name.' : 'Tap + to make one, or tell the assistant what it is and when it’s due.'}</Empty>
        )}
        {shown.length > 0 && (
          <div className="list">
            {shown.map((p) => {
              const left = daysLeft(p.deadline)
              return (
                <Link key={p.id} to={`/projects/${p.id}`} className="proj-row" style={p.status === 'archived' ? { opacity: 0.55 } : undefined}>
                  <span className="proj-ic" style={{ background: p.color }}>{p.name.trim()[0]?.toUpperCase()}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block' }} dir="auto">{p.name}</span>
                    <span className={`sub ${left !== null && left <= 3 ? 'late' : ''}`}>{deadlineText(p.deadline)}</span>
                  </span>
                  <Ring value={p.done_count} total={p.task_count} color={p.color} />
                  <span className="count">{p.task_count - p.done_count}</span>
                  <I.chev />
                </Link>
              )
            })}
          </div>
        )}
      </section>

      {withDeadline.length > 0 && (
        <section className="section">
          <h2 className="section-title">Deadlines</h2>
          <div className="list dl-list">
            {withDeadline.slice(0, 6).map((p) => {
              const left = daysLeft(p.deadline) ?? 0
              const d = new Date(p.deadline!)
              const tone = left <= 2 ? 'red' : left <= 7 ? 'orange' : 'calm'
              const pct = p.task_count ? Math.round((p.done_count / p.task_count) * 100) : 0
              return (
                <Link key={p.id} to={`/projects/${p.id}`} className="dl-row">
                  <span className={`dl-date ${tone}`} aria-hidden="true">
                    <small>{d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase()}</small>
                    <b>{d.getDate()}</b>
                  </span>
                  <span className="dl-main">
                    <span className="dl-top">
                      <span className="dl-name" dir="auto">{p.name}</span>
                      <span className={`dl-left ${tone}`}>{countdown(left)}</span>
                    </span>
                    <span className="dl-bar" aria-hidden="true"><i style={{ width: `${p.task_count ? Math.max(pct, 2) : 0}%`, background: p.color }} /></span>
                    <span className="dl-sub">{p.task_count ? `${p.done_count} of ${p.task_count} done` : 'No tasks yet'} · {d.toLocaleDateString('en-US', { weekday: 'short' })} {d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span>
                  </span>
                </Link>
              )
            })}
          </div>
        </section>
      )}

      <button className="text-btn" style={{ alignSelf: 'center' }} onClick={() => setArchived(!archived)}>
        {archived ? 'Hide Archived Projects' : 'Show Archived Projects'}
      </button>

      <Sheet open={creating} onClose={() => setCreating(false)}>
        <SheetNav title="New Project" onCancel={() => setCreating(false)} onDone={create} />
        <div className="sheet-body">
          <div className="card" style={{ alignItems: 'center', borderRadius: 12 }}>
            <span className="proj-ic" style={{ width: 72, height: 72, fontSize: 32, background: color }}>{name.trim()[0]?.toUpperCase() || '?'}</span>
            <label style={{ width: '100%' }}><span className="sr">Project name</span>
              <input className="title-input" style={{ textAlign: 'center', background: 'var(--fill)', borderRadius: 10 }} value={name} onChange={(e) => setName(e.target.value)} placeholder="Project name" autoFocus />
            </label>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
              {PROJECT_COLORS.map((c) => (
                <button key={c} type="button" aria-label={`Color ${c}`} aria-pressed={c === color} onClick={() => setColor(c)}
                  style={{ width: 36, height: 36, borderRadius: 18, border: 0, background: c, boxShadow: c === color ? '0 0 0 3px var(--card), 0 0 0 5px #A39A8B' : 'none' }} />
              ))}
            </div>
          </div>
          <div className="list">
            <label className="row"><span className="grow">Deadline</span>
              <input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} aria-label="Deadline" />
            </label>
          </div>
          <div className="section" style={{ gap: 6 }}>
            <h3 className="group-header">People</h3>
            <div className="list">
              {(team?.people || []).filter((p) => p.id !== me?.id).map((p) => (
                <button key={p.id} className="row" role="checkbox" aria-checked={members.includes(p.id)}
                  onClick={() => setMembers((m) => (m.includes(p.id) ? m.filter((x) => x !== p.id) : [...m, p.id]))}>
                  <span className="grow">{p.name}</span>
                  {members.includes(p.id) && <I.check color="var(--link)" />}
                </button>
              ))}
            </div>
            <p className="footnote">You’ll be the admin. You can make others admins later.</p>
          </div>
        </div>
      </Sheet>
    </main>
  )
}


/** "Today", "Tomorrow", "In 5 days", "In 3 weeks", "In 9 months" */
function countdown(days: number): string {
  if (days <= 0) return 'Today'
  if (days === 1) return 'Tomorrow'
  if (days < 14) return `In ${days} days`
  if (days < 60) return `In ${Math.round(days / 7)} weeks`
  return `In ${Math.round(days / 30)} months`
}

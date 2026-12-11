import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Timeline as TL, type TimelineTask } from './api'
import { AvatarStack, I, Spinner, assigneesOf, personColor } from './components'
import { useApp } from './store'

const DAY = 86400000
const ROW = 40
const HEAD = 44
const WEEKDAY = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']

const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }

interface Props { projectId: number; projectName: string; version: number; mineOnly: boolean; onOpen: (taskId: number) => void }

export function Timeline({ projectId, projectName, version, mineOnly, onOpen }: Props) {
  const { me, people, toast } = useApp()
  const nav = useNavigate()
  const [data, setData] = useState<TL | null>(null)
  const [zoom, setZoom] = useState<'week' | 'month'>('week')
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api<TL>(`/api/projects/${projectId}/timeline`).then(setData).catch((e) => toast((e as Error).message))
  }, [projectId, version, toast])

  const tasks = useMemo(() => (data?.tasks || []).filter((t) => !mineOnly || (!!me && assigneesOf(t).includes(me.id))), [data, mineOnly, me])
  const dw = zoom === 'week' ? 46 : 18

  const range = useMemo(() => {
    const now = Date.now()
    const times = tasks.flatMap((t) => [Date.parse(t.start), Date.parse(t.end)])
    if (data?.deadline) times.push(Date.parse(data.deadline))
    const lo = startOfDay(Math.min(now - DAY, ...times))
    const hi = startOfDay(Math.max(now + 6 * DAY, ...times)) + 2 * DAY
    const days = Math.min(120, Math.round((hi - lo) / DAY))
    return { lo, days }
  }, [tasks, data])

  // Open on yesterday so today is in view.
  useEffect(() => {
    const el = scroller.current
    if (!el || !data) return
    el.scrollLeft = Math.max(0, ((startOfDay(Date.now()) - range.lo) / DAY - 1) * dw)
  }, [data, range.lo, dw])

  if (!data) return <Spinner />
  const x = (iso: string | number) => ((typeof iso === 'number' ? iso : Date.parse(iso)) - range.lo) / DAY * dw
  const width = range.days * dw
  const height = HEAD + Math.max(tasks.length, 3) * ROW + 28
  const rowOf = new Map(tasks.map((t, i) => [t.id, i]))
  const todayX = x(Date.now())
  const deadlineX = data.deadline ? x(data.deadline) : null
  const owners = [...new Set(tasks.flatMap((t) => assigneesOf(t)))]

  const barStyle = (t: TimelineTask) => {
    const left = x(t.start)
    const w = Math.max(dw * 0.7, x(t.end) - left)
    const ids = assigneesOf(t)
    // A shared task shows each person's colour side by side.
    const base = ids.length > 1
      ? `linear-gradient(90deg, ${ids.map((id, i) => `${personColor(id)} ${(i * 100) / ids.length}% ${((i + 1) * 100) / ids.length}%`).join(', ')})`
      : ids.length ? personColor(ids[0]) : '#8A93A8'
    const bg = t.status === 'done' ? 'rgba(47,158,100,0.18)' : t.late ? '#E5484D' : base
    return { left, width: w, top: HEAD + (rowOf.get(t.id) || 0) * ROW + 6, background: bg }
  }

  const protect = () => {
    const chain = data.critical_path.map((id) => data.tasks.find((t) => t.id === id)?.title).filter(Boolean).join(' → ')
    const q = `In ${projectName}, the critical path is ${chain}. ${data.summary} What should we change so we finish on time? Suggest concrete moves.`
    nav(`/assistant?q=${encodeURIComponent(q)}`)
  }

  return (
    <div className="section" style={{ gap: 10 }}>
      <div className="row-between" style={{ padding: '0 4px' }}>
        <span className="group-header" style={{ margin: 0 }}>{tasks.length} task{tasks.length === 1 ? '' : 's'}</span>
        <div className="seg" role="radiogroup" aria-label="Zoom" style={{ width: 140 }}>
          <button role="radio" aria-checked={zoom === 'week'} className={zoom === 'week' ? 'on' : ''} onClick={() => setZoom('week')}>Days</button>
          <button role="radio" aria-checked={zoom === 'month'} className={zoom === 'month' ? 'on' : ''} onClick={() => setZoom('month')}>Weeks</button>
        </div>
      </div>

      <div className="tl-card">
        {tasks.length === 0 ? <p className="empty-row">No tasks to place yet.</p> : (
          <div className="tl-scroll" ref={scroller}>
            <div className="tl-canvas" style={{ width, height }}>
              {Array.from({ length: range.days }, (_, i) => {
                const d = new Date(range.lo + i * DAY)
                const today = startOfDay(Date.now()) === d.getTime()
                const show = zoom === 'week' || d.getDay() === 6 || i === 0
                return (
                  <div key={i} className={`tl-day ${d.getDay() === 5 ? 'fri' : ''}`} style={{ left: i * dw, width: dw }}>
                    {show && <span className={`tl-label ${today ? 'today' : ''}`}>
                      {zoom === 'week' ? <>{WEEKDAY[d.getDay()]}<b>{d.getDate()}</b></> : <b>{d.getDate()}/{d.getMonth() + 1}</b>}
                    </span>}
                  </div>
                )
              })}

              {deadlineX !== null && <div className="tl-deadline" style={{ left: deadlineX - dw / 2, width: dw }} />}

              <svg className="tl-links" width={width} height={height} aria-hidden="true">
                {tasks.flatMap((t) => t.depends_on.filter((d) => rowOf.has(d)).map((d) => {
                  const dep = tasks.find((z) => z.id === d)!
                  const a = barStyle(dep); const b = barStyle(t)
                  const x1 = a.left + a.width; const y1 = a.top + 14
                  const x2 = b.left; const y2 = b.top + 14
                  const mid = Math.max(x1 + 6, Math.min(x2 - 6, x1 + 10))
                  const crit = t.critical && dep.critical
                  return <path key={`${d}-${t.id}`} d={`M${x1} ${y1} H${mid} V${y2} H${x2}`} fill="none"
                    style={{ stroke: crit ? 'var(--label)' : 'var(--gray3)' }} strokeWidth={crit ? 1.6 : 1.2} />
                }))}
              </svg>

              <div className="tl-today" style={{ left: todayX }}><i /></div>

              {tasks.map((t) => {
                const st = barStyle(t)
                const inside = st.width > ((t.late || t.at_risk) ? 130 : 90)
                const done = t.status === 'done'
                return (
                  <button key={t.id} className={`tl-bar ${done ? 'done' : ''} ${t.critical ? 'crit' : ''} ${t.estimated ? 'est' : ''}`}
                    style={{ left: st.left, width: st.width, top: st.top, background: st.background }}
                    onClick={() => onOpen(t.id)}
                    aria-label={`${t.title}${assigneesOf(t).length ? `, ${assigneesOf(t).map((id) => (people[id]?.name || '').split(' ')[0]).join(' and ')}` : ''}, ${done ? 'done' : t.late ? 'overdue' : t.at_risk ? 'at risk' : ''}${t.critical ? ', on the critical path' : ''}`}>
                    {done ? <I.check size={14} color="#2F9E64" /> : inside && <span dir="auto">{t.title}</span>}
                    {!inside && !done && <span className="tl-out" dir="auto">{t.title}{t.late ? ' · overdue' : t.at_risk ? ' · at risk' : ''}</span>}
                    {done && <span className="tl-out done" dir="auto">{t.title}</span>}
                    {inside && (t.late || t.at_risk) && <span className="tl-flag">{t.late ? 'late' : 'risk'}</span>}
                  </button>
                )
              })}

              {deadlineX !== null && (
                <div className="tl-diamond" style={{ left: deadlineX - 9, top: height - 30 }}>
                  <i /><span>Deadline</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="legend" style={{ padding: '0 4px' }}>
        {owners.map((id) => <span key={id}><i style={{ background: personColor(id) }} />{(people[id]?.name || 'Someone').split(' ')[0]}</span>)}
        <span><i style={{ background: '#E5484D' }} />Overdue</span>
        <span><i className="ring" />Critical path</span>
        <span><i className="line" />Waits for</span>
      </div>

      {data.critical_path.length > 0 && (
        <div className="card crit-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className="row-icon" style={{ width: 26, height: 26, borderRadius: 7, background: '#E8912D' }}><I.sparkle size={15} color="#fff" /></span>
            <h3 style={{ fontSize: 17, fontWeight: 600 }}>Critical path</h3>
            {data.slack_hours !== null && (
              <span className={`tag ${data.slack_hours < 0 ? 'red' : data.slack_hours < 24 ? 'orange' : 'green'}`} style={{ marginLeft: 'auto' }}>
                {data.slack_hours < 0 ? `${Math.ceil(-data.slack_hours / 24)}d late` : data.slack_hours < 24 ? `${Math.round(data.slack_hours)}h spare` : `${Math.floor(data.slack_hours / 24)}d spare`}
              </span>
            )}
          </div>
          <div className="crit-chain">
            {data.critical_path.map((id, i) => {
              const t = data.tasks.find((z) => z.id === id)
              if (!t) return null
              return (
                <span key={id} style={{ display: 'contents' }}>
                  {i > 0 && <span className="arrow" aria-hidden="true">→</span>}
                  <button className={`chip ${t.late ? 'late' : ''}`} onClick={() => onOpen(id)}>
                    <AvatarStack ids={assigneesOf(t)} size={18} />
                    <span dir="auto">{t.title}</span>
                  </button>
                </span>
              )
            })}
          </div>
          <p style={{ fontSize: 15, lineHeight: '21px', color: 'var(--label)' }}>{data.summary}</p>
          <button className="btn primary small" style={{ alignSelf: 'flex-start' }} onClick={protect}>
            <I.sparkle size={14} color="#fff" /> Ask the Assistant to protect it
          </button>
        </div>
      )}
    </div>
  )
}

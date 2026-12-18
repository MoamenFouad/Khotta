import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Timeline as TL, type TimelineTask } from './api'
import { Avatar, I, Spinner, assigneesOf } from './components'
import { useApp } from './store'

const DAY = 86400000
const ROW = 40
const HEAD = 32
const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime() }

interface Props { projectId: number; projectName: string; version: number; mineOnly: boolean; onOpen: (taskId: number) => void }

export function Timeline({ projectId, projectName, version, mineOnly, onOpen }: Props) {
  const { me, people, toast } = useApp()
  const nav = useNavigate()
  const [data, setData] = useState<TL | null>(null)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api<TL>(`/api/projects/${projectId}/timeline`).then(setData).catch((e) => toast((e as Error).message))
  }, [projectId, version, toast])

  const tasks = useMemo(() => (data?.tasks || []).filter((t) => !mineOnly || (!!me && assigneesOf(t).includes(me.id))), [data, mineOnly, me])
  const dw = 36

  const range = useMemo(() => {
    const now = Date.now()
    const times = tasks.flatMap((t) => [Date.parse(t.start), Date.parse(t.end)])
    if (data?.deadline) times.push(Date.parse(data.deadline))
    const lo = startOfDay(Math.min(now, ...times))
    const hi = startOfDay(Math.max(now + 6 * DAY, ...times)) + DAY
    const days = Math.min(120, Math.max(7, Math.round((hi - lo) / DAY)))
    return { lo, days }
  }, [tasks, data])

  // Open with today near the left edge, or a little earlier (up to 3 days) so late bars show.
  useEffect(() => {
    const el = scroller.current
    if (!el || !data) return
    const today = startOfDay(Date.now())
    const late = tasks.filter((t) => t.late && t.status !== 'done').map((t) => startOfDay(Date.parse(t.start)))
    const from = late.length ? Math.max(today - 3 * DAY, Math.min(today, ...late)) : today
    el.scrollLeft = Math.max(0, ((from - range.lo) / DAY) * dw - 4)
  }, [data, range.lo, tasks])

  if (!data) return <Spinner />
  const x = (iso: string | number) => ((typeof iso === 'number' ? iso : Date.parse(iso)) - range.lo) / DAY * dw
  const width = range.days * dw
  const height = HEAD + Math.max(tasks.length, 1) * ROW + 8
  const rowOf = new Map(tasks.map((t, i) => [t.id, i]))
  const todayX = x(Date.now())
  const deadlineX = data.deadline ? x(data.deadline) : null
  const anyLate = tasks.some((t) => t.late && t.status !== 'done')

  const bar = (t: TimelineTask) => {
    const left = x(t.start)
    const w = Math.max(10, x(t.end) - left)
    return { left, width: w, top: HEAD + (rowOf.get(t.id) || 0) * ROW + (ROW - 14) / 2 }
  }
  const kind = (t: TimelineTask) => (t.status === 'done' ? 'done' : t.late ? 'late' : t.critical ? 'crit' : 'calm')
  const who = (t: TimelineTask) => assigneesOf(t)

  const protect = () => {
    const chain = data.critical_path.map((id) => data.tasks.find((t) => t.id === id)?.title).filter(Boolean).join(' then ')
    const q = `In ${projectName}, the tasks with no slack are ${chain}. ${data.summary} What should we change so we finish on time? Suggest concrete moves.`
    nav(`/assistant?q=${encodeURIComponent(q)}`)
  }

  return (
    <div className="section" style={{ gap: 10 }}>
      <div className="card tl2">
        {tasks.length === 0 ? <p className="empty-row">No tasks to place yet.</p> : (
          <div className="tl2-grid">
            <div className="tl2-names" style={{ paddingTop: HEAD }}>
              {tasks.map((t) => (
                <button key={t.id} className="tl2-name" style={{ height: ROW }} onClick={() => onOpen(t.id)}>
                  {who(t).length > 0 && <Avatar id={who(t)[0]} name={people[who(t)[0]]?.name} size={18} />}
                  <span className={`clamp2 ${t.late && t.status !== 'done' ? 'late' : ''}`} dir="auto">{t.title}</span>
                </button>
              ))}
            </div>
            <div className="tl2-scroll" ref={scroller}>
              <div className="tl2-canvas" style={{ width, height }}>
                {Array.from({ length: range.days }, (_, i) => {
                  const d = new Date(range.lo + i * DAY)
                  const today = startOfDay(Date.now()) === d.getTime()
                  return <span key={i} className={`tl2-day ${today ? 'today' : ''}`} style={{ left: i * dw, width: dw }}>{WEEKDAY[d.getDay()]}</span>
                })}
                <svg className="tl-links" width={width} height={height} aria-hidden="true">
                  {tasks.flatMap((t) => t.depends_on.filter((d) => rowOf.has(d)).map((d) => {
                    const a = bar(tasks.find((z) => z.id === d)!); const b = bar(t)
                    const x1 = a.left + a.width; const y1 = a.top + 7
                    const x2 = b.left; const y2 = b.top + 7
                    const mid = Math.max(x1 + 4, Math.min(x2 - 4, x1 + 8))
                    return <path key={`${d}-${t.id}`} d={`M${x1} ${y1} H${mid} V${y2} H${x2}`} fill="none" style={{ stroke: 'var(--line3)' }} strokeWidth={1} />
                  }))}
                </svg>
                <div className="tl2-today" style={{ left: todayX, top: HEAD - 8 }} />
                {deadlineX !== null && <div className="tl2-deadline" style={{ left: deadlineX, top: HEAD - 8 }} title="Deadline" />}
                {tasks.map((t) => {
                  const b = bar(t)
                  return (
                    <button key={t.id} className={`tl2-bar ${kind(t)}`} style={{ left: b.left, width: b.width, top: b.top }} onClick={() => onOpen(t.id)}
                      aria-label={`${t.title}${who(t).length ? `, ${who(t).map((id) => (people[id]?.name || '').split(' ')[0]).join(' and ')}` : ''}${t.status === 'done' ? ', done' : t.late ? ', late' : t.critical ? ', no slack' : ''}`} />
                  )
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="legend2" style={{ padding: '0 2px' }}>
        <span><i className="tl2-key crit" />No slack: a delay here moves the deadline</span>
        <span><i className="tl2-key done" />Done</span>
        {anyLate && <span><i className="tl2-key late" />Late</span>}
      </div>

      {data.critical_path.length > 0 && data.summary && (
        <div className="card" style={{ gap: 10 }}>
          <p style={{ fontSize: 14, lineHeight: '20px' }}>{data.summary}</p>
          <button className="btn small" style={{ alignSelf: 'flex-start' }} onClick={protect}>
            <I.sparkle size={14} color="currentColor" />Ask Khotta to protect the deadline
          </button>
        </div>
      )}
    </div>
  )
}

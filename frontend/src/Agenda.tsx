import type { Task } from './api'
import { sameLocalDay } from './util'

/** Midnight today plus n days, local time. */
export function dayStart(n = 0, now = new Date()) {
  const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + n)
  return d
}

/** Today's week strip: the next 7 days, a dot per task due (up to 3). Tap a day to see only it; tap again for all. */
export function WeekStrip({ tasks, day, onPick }: { tasks: Task[]; day: number | null; onPick: (n: number | null) => void }) {
  const days = Array.from({ length: 7 }, (_, i) => dayStart(i))
  return (
    <nav className="week" aria-label="Your next 7 days">
      {days.map((d, i) => {
        const n = tasks.filter((t) => sameLocalDay(t.due_at, d)).length
        const name = i === 0 ? 'Today' : d.toLocaleDateString('en-GB', { weekday: 'short' })
        return (
          <button key={i} className={`wk ${day === i ? 'on' : ''}`} onClick={() => onPick(day === i ? null : i)} aria-pressed={day === i}
            aria-label={`${i === 0 ? 'Today' : d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}, ${n === 0 ? 'nothing' : n} due`}>
            <span className="wk-d">{name}</span>
            <span className="wk-n">{d.getDate()}</span>
            <span className="wk-dots" aria-hidden="true">{Array.from({ length: Math.min(n, 3) }, (_, k) => <i key={k} />)}</span>
          </button>
        )
      })}
    </nav>
  )
}

export type AgendaGroup = { key: string; title: string; items: Task[] }

/** Overdue, Today, Tomorrow, the next weekdays by name, Later, No due date. Each list keeps its order. */
export function agendaGroups(list: Task[], now = new Date()): AgendaGroup[] {
  const today = dayStart(0, now).getTime()
  const out: AgendaGroup[] = []
  const rank: Record<string, number> = {}
  for (const t of list) {
    let key = 'none', title = 'No due date', r = 99
    if (t.due_at) {
      const due = new Date(t.due_at)
      const diff = Math.round((dayStart(0, due).getTime() - today) / 86400000)
      if (due.getTime() < now.getTime()) { key = 'late'; title = 'Overdue'; r = -1 }
      else if (diff === 0) { key = 'd0'; title = 'Today'; r = 0 }
      else if (diff === 1) { key = 'd1'; title = `Tomorrow, ${due.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}`; r = 1 }
      else if (diff < 7) { key = `d${diff}`; title = due.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short' }); r = diff }
      else { key = 'later'; title = 'Later'; r = 98 }
    }
    let g = out.find((x) => x.key === key)
    if (!g) { g = { key, title, items: [] }; out.push(g); rank[key] = r }
    g.items.push(t)
  }
  return out.sort((a, b) => rank[a.key] - rank[b.key])
}

/** The left column of an agenda row: "8:30 PM", "5h late", "3 Jan" for later, or "Any time". */
export function agendaTime(iso: string | null, now = new Date()): { big: string; small: string; tone: '' | 'late' | 'muted' } {
  if (!iso) return { big: '', small: 'Any time', tone: 'muted' }
  const d = new Date(iso)
  const late = now.getTime() - d.getTime()
  if (late > 0) {
    const h = Math.floor(late / 3600000)
    return { big: h < 24 ? `${Math.max(1, h)}h` : `${Math.floor(h / 24)}d`, small: 'late', tone: 'late' }
  }
  if (dayStart(0, d).getTime() - dayStart(0, now).getTime() >= 7 * 86400000) {
    return { big: String(d.getDate()), small: d.toLocaleDateString('en-GB', { month: 'short' }), tone: '' }
  }
  const [hm, ap] = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).split(' ')
  return { big: hm, small: ap || '', tone: '' }
}

import type { Priority, Status } from './api'

export const STATUSES: Status[] = ['backlog', 'todo', 'in_progress', 'review', 'done']

export const STATUS_LABEL: Record<Status, string> = {
  backlog: 'Backlog',
  todo: 'To do',
  in_progress: 'In progress',
  review: 'Review',
  done: 'Done',
}

export const PRIORITY_LABEL: Record<Priority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export function timeLabel(d: Date) {
  const h = d.getHours() % 12 || 12
  const m = d.getMinutes()
  return `${h}${m ? ':' + String(m).padStart(2, '0') : ''} ${d.getHours() < 12 ? 'AM' : 'PM'}`
}

/** Short due label: "Today 6 PM", "Tomorrow", "Thu 2 PM", "Dec 12" */
export function dueLabel(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const days = Math.round((startOfDay(d).getTime() - startOfDay(new Date()).getTime()) / 86400000)
  const t = d.getHours() === 23 && d.getMinutes() === 59 ? '' : ' ' + timeLabel(d)
  if (days === 0) return 'Today' + t
  if (days === 1) return 'Tomorrow' + t
  if (days === -1) return 'Yesterday' + t
  if (days > 1 && days < 7) return DAYS[d.getDay()] + t
  return `${MONTHS[d.getMonth()]} ${d.getDate()}` + t
}

/** "Due tonight, 10:59 PM", "Due tomorrow, 2 PM", "Due Mon 14 Dec, 2 PM", "Overdue since 3 PM" */
export function dueHeadline(iso: string) {
  const d = new Date(iso)
  const t = timeLabel(d)
  const k = Math.round((startOfDay(d).getTime() - startOfDay(new Date()).getTime()) / 86400000)
  if (d < new Date()) return k === 0 ? `Overdue since ${t}` : `Overdue since ${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
  if (k === 0) return d.getHours() >= 17 ? `Due tonight, ${t}` : `Due today, ${t}`
  if (k === 1) return `Due tomorrow, ${t}`
  return `Due ${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}, ${t}`
}

/** Compact, for the right edge of a task row: "4 PM" today, "Sat 4 PM" this week, "14 Dec" later. */
export function rowDue(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const days = Math.round((startOfDay(d).getTime() - startOfDay(new Date()).getTime()) / 86400000)
  if (days === 0) return timeLabel(d)
  if (days === -1) return 'Yesterday'
  if (days > 0 && days < 7) return `${DAYS[d.getDay()]} ${timeLabel(d)}`
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`
}

export type DueState = 'none' | 'overdue' | 'today' | 'soon' | 'later'

export function dueState(iso: string | null, done = false): DueState {
  if (!iso || done) return 'none'
  const d = new Date(iso)
  const now = new Date()
  if (d < now) return 'overdue'
  const days = Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / 86400000)
  if (days === 0) return 'today'
  if (days <= 2) return 'soon'
  return 'later'
}

export function daysLeft(iso: string | null): number | null {
  if (!iso) return null
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000)
}

/** ISO (UTC) -> value for <input type="datetime-local"> in the device's zone */
export function toLocalInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`
}

export function fromLocalInput(v: string): string | null {
  return v ? new Date(v).toISOString() : null
}

export function initials(name: string) {
  return (name.trim()[0] || '?').toUpperCase()  // one letter, like the design
}

export function ago(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'Just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  return dueLabel(iso)
}

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as unknown as { standalone?: boolean }).standalone === true

export const PROJECT_COLORS = ['#4A63A8', '#2F9E64', '#E8912D', '#8E6CC0', '#E5484D', '#4A63A8', '#8A93A8']

export const STATUS_COLOR: Record<Status, string> = {
  backlog: '#A39A8B', todo: '#4A63A8', in_progress: '#E8912D', review: '#8E6CC0', done: '#2F9E64',
}

export function shortDate(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  return `${DAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]}`
}

export function countdown(iso: string | null): string {
  if (!iso) return ''
  let s = Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 1000))
  const d = Math.floor(s / 86400); s -= d * 86400
  const h = Math.floor(s / 3600); s -= h * 3600
  const m = Math.floor(s / 60); s -= m * 60
  const p = (n: number) => String(n).padStart(2, '0')
  return d > 0 ? `${d}d ${h}h ${p(m)}m` : `${h}:${p(m)}:${p(s)}`
}

export function sameLocalDay(iso: string | null, day: Date) {
  if (!iso) return false
  const d = new Date(iso)
  return d.getFullYear() === day.getFullYear() && d.getMonth() === day.getMonth() && d.getDate() === day.getDate()
}

export function describeActivity(a: { action: string; detail: string; user_id: number | null; user_name: string; task_title: string | null; project_name: string }, meId?: number) {
  const who = a.user_id && a.user_id === meId ? 'You' : a.user_name.split(' ')[0]
  const t = a.task_title ? `“${a.task_title}”` : 'a task'
  switch (a.action) {
    case 'task_created': return `${who} added ${t}`
    case 'task_moved': {
      const to = (a.detail.split('->')[1] || '') as Status
      return to === 'done' ? `${who} finished ${t}` : `${who} moved ${t} to ${STATUS_LABEL[to] || to}`
    }
    case 'task_assigned': return `${who} reassigned ${t}`
    case 'part_done': return who === 'You' ? `You finished your part of ${t}` : `${who} finished their part of ${t}`
    case 'part_reopened': return `${who} reopened their part of ${t}`
    case 'task_closed_for_all': return `${who} closed ${t} for everyone`
    case 'task_commented': return `${who} commented on ${t}`
    case 'step_done': return `${who} ticked a step in ${t}`
    case 'task_deleted': return `${who} deleted “${a.detail}”`
    case 'project_created': return `${who} created ${a.project_name}`
    case 'project_updated': return `${who} edited ${a.project_name}`
    case 'project_photo': return `${who} changed the photo of ${a.project_name}`
    case 'project_photo_removed': return `${who} removed the photo of ${a.project_name}`
    case 'member_set': case 'member_removed': return `${who} changed who’s on ${a.project_name}`
    default: return `${who} made a change in ${a.project_name}`
  }
}

export function shortAgo(iso: string) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

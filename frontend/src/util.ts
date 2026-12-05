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
  return name.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()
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

export const PROJECT_COLORS = ['#2D5BFF', '#1E9E6A', '#E08A00', '#8B5CF6', '#E5484D', '#0E9AA7']

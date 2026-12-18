import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Task } from './api'
import { projectCover } from './covers'
import { useApp } from './store'
import { agendaTime } from './Agenda'
import { PRIORITY_LABEL, dueState, initials, rowDue } from './util'
import { sourceBits } from './Source'

const AVATAR_TONES = ['#2F9E64', '#4A63A8', '#C9822B', '#B4546A', '#8E6CC0', '#3D8EA0']
export const personColor = (id: number) => AVATAR_TONES[(Math.max(id, 1) - 1) % AVATAR_TONES.length]

/* ---------- icons (stroke SVG, SF Symbols in spirit) ---------- */
type IconProps = { size?: number; color?: string }
const sv = (size: number, children: ReactNode, fill = false, color = 'currentColor') => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" style={color === 'currentColor' ? undefined : { color }}
    fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
)
export const I = {
  back: ({ size = 20 }: IconProps) => sv(size, <path d="M15 5l-7 7 7 7" strokeWidth="1.8" />),
  /* design set: 1.6 stroke, used by the tab bar and page tops */
  home: ({ size = 22 }: IconProps) => sv(size, <path d="M4 11l8-7 8 7v9H4z" strokeWidth="1.6" />),
  grid: ({ size = 22 }: IconProps) => sv(size, <><rect x="4" y="4" width="16" height="16" rx="3" strokeWidth="1.6" /><path d="M4 10h16M10 10v10" strokeWidth="1.6" /></>),
  bubble: ({ size = 22 }: IconProps) => sv(size, <path d="M5 18l-1 3 4-1.5A8 8 0 1 0 5 18z" strokeWidth="1.6" />),
  people: ({ size = 22 }: IconProps) => sv(size, <><circle cx="9" cy="8" r="3.5" strokeWidth="1.6" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 4 6" strokeWidth="1.6" /></>),
  micLine: ({ size = 24 }: IconProps) => sv(size, <><rect x="9" y="3" width="6" height="11" rx="3" strokeWidth="1.8" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" strokeWidth="1.8" /></>),
  lock: ({ size = 14 }: IconProps) => sv(size, <><rect x="5" y="11" width="14" height="9" rx="2" strokeWidth="1.8" /><path d="M8 11V8a4 4 0 0 1 8 0v3" strokeWidth="1.8" /></>),
  clock: ({ size = 16 }: IconProps) => sv(size, <><circle cx="12" cy="12" r="8.5" strokeWidth="1.6" /><path d="M12 7.5V12l3 2" strokeWidth="1.6" /></>),
  search: ({ size = 16 }: IconProps) => sv(size, <><circle cx="11" cy="11" r="6.5" strokeWidth="1.8" /><path d="M16 16l4 4" strokeWidth="1.8" /></>),
  chev: ({ size = 13 }: IconProps) => sv(size, <path d="M9 5l7 7-7 7" strokeWidth="2.8" />, false, '#A39A8B'),
  updown: ({ size = 13 }: IconProps) => sv(size, <path d="M8 9l4-4 4 4M8 15l4 4 4-4" strokeWidth="2.6" />, false, '#A39A8B'),
  close: ({ size = 18 }: IconProps) => sv(size, <path d="M6 6l12 12M18 6L6 18" strokeWidth="2.4" />),
  check: ({ size = 20, color }: IconProps) => sv(size, <path d="M5 12l5 5 9-10" strokeWidth="2.6" />, false, color),
  cloudOff: ({ size = 26 }: IconProps) => sv(size, <><path d="M7 18h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.3 9.1 4.5 4.5 0 0 0 7 18Z" strokeWidth="1.7" /><path d="M4 4l16 16" strokeWidth="1.7" /></>),
  plus: ({ size = 22 }: IconProps) => sv(size, <path d="M12 5v14M5 12h14" strokeWidth="1.6" />),
  bell: ({ size = 22 }: IconProps) => sv(size, <path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" strokeWidth="1.6" />),
  more: ({ size = 20 }: IconProps) => sv(size, <><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></>, true),
  trash: ({ size = 20 }: IconProps) => sv(size, <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />),
  mic: ({ size = 26, color }: IconProps) => sv(size, <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12h-2Z" />, true, color),
  clip: ({ size = 22 }: IconProps) => sv(size, <path d="M20 11.5l-7.8 7.8a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.4 8.4a1.7 1.7 0 0 1-2.4-2.4l7.6-7.6" strokeWidth="1.6" />),
  reply: ({ size = 18 }: IconProps) => sv(size, <path d="M9 7L4 12l5 5M4 12h10a6 6 0 0 1 6 6" strokeWidth="1.8" />),
  pause: ({ size = 16 }: IconProps) => sv(size, <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />, true),
  doc: ({ size = 22 }: IconProps) => sv(size, <><path d="M6 3h8l4 4v14H6z" strokeWidth="1.6" /><path d="M14 3v4h4M9 12h6M9 16h6" strokeWidth="1.6" /></>),
  book: ({ size = 22 }: IconProps) => sv(size, <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5zM4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" strokeWidth="1.6" />),
  copy: ({ size = 18 }: IconProps) => sv(size, <><rect x="8" y="8" width="12" height="12" rx="2" strokeWidth="1.8" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" strokeWidth="1.8" /></>),
  camera: ({ size = 18 }: IconProps) => sv(size, <><path d="M4 8h3l2-3h6l2 3h3v11H4Z" /><circle cx="12" cy="13" r="3.5" /></>),
  sparkle: ({ size = 18, color = '#fff' }: IconProps) => sv(size, <path d="M12 2l1.8 5.2L19 9l-5.2 1.8L12 16l-1.8-5.2L5 9l5.2-1.8L12 2Zm6 12 .9 2.1L21 17l-2.1.9L18 20l-.9-2.1L15 17l2.1-.9L18 14Z" />, true, color),
  flag: ({ size = 18, color = '#E8912D' }: IconProps) => sv(size, <path d="M5 3h2v18H5zM7 4h11l-2.5 4L18 12H7z" />, true, color),
  flame: ({ size = 15 }: IconProps) => sv(size, <path d="M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-6 1-9.5Z" />, true, '#E8912D'),
  play: ({ size = 16 }: IconProps) => sv(size, <path d="M7 4v16l13-8z" />, true),
  share: ({ size = 20 }: IconProps) => sv(size, <path d="M12 3v12M7 8l5-5 5 5M5 13v7h14v-7" />),
  personAdd: ({ size = 22 }: IconProps) => sv(size, <path d="M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 9a6 6 0 0 1 12 0M19 8v6M16 11h6" />),
  today: ({ size = 24, fill }: IconProps & { fill?: boolean }) => fill
    ? sv(size, <path d="M7 2h2v2h6V2h2v2h2a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2V2Zm-2 7v10h14V9H5Zm3.3 4.7 1.4-1.4 1.8 1.8 3.8-3.8 1.4 1.4-5.2 5.2-3.2-3.2Z" />, true)
    : sv(size, <path d="M7 3v2M17 3v2M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm4 9 2 2 4-4" strokeWidth="1.8" />),
  folder: ({ size = 24, fill }: IconProps & { fill?: boolean }) => sv(size, <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" strokeWidth="1.8" />, !!fill),
  team: ({ size = 24, fill }: IconProps & { fill?: boolean }) => fill
    ? sv(size, <path d="M9 12a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm-6 8a6 6 0 0 1 12 0H3Zm13-8a3 3 0 1 0 0-6v6Zm1 2.2A5 5 0 0 1 21 20h-4.5a7.5 7.5 0 0 0-1.6-5.4 5 5 0 0 1 2.1-.4Z" />, true)
    : sv(size, <path d="M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-5 8a5 5 0 0 1 10 0M16 11a2.5 2.5 0 1 0 0-5M17 14a4 4 0 0 1 3 5" strokeWidth="1.8" />),
  chat: ({ size = 24, fill }: IconProps & { fill?: boolean }) => sv(size, <path d="M5 18.5 4 21.5l3.8-1.3A8.5 8.5 0 1 0 5 18.5Z" strokeWidth="1.8" />, !!fill),
  gear: ({ size = 24 }: IconProps) => sv(size, <g strokeWidth="1.6"><circle cx="12" cy="12" r="3" /><path d="M19.4 12a7.4 7.4 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-2-1.2L14.5 3h-4l-.4 2.6a7.6 7.6 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 0 0 0 2.4l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 2 1.2l.4 2.6h4l.4-2.6a7.6 7.6 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z" /></g>),
}

/** A person: their photo once they add one, otherwise their initials on a soft tint. */
export function Avatar({ id, name, size = 30, photo }: { id?: number | null; name?: string; size?: number; photo?: string | null }) {
  const { people } = useApp()
  const src = photo !== undefined ? photo : id ? people[id]?.photo_url : null
  const [broken, setBroken] = useState<string | null>(null)
  if (!id || !name) {
    return <span className="avatar empty" style={{ width: size, height: size, fontSize: size * 0.4 }} aria-label="Unassigned">?</span>
  }
  const showPhoto = !!src && broken !== src
  return (
    <span className={showPhoto ? 'avatar photo' : 'avatar'} title={name} role="img" aria-label={name}
      style={{ width: size, height: size, fontSize: size * 0.4 }}>
      {showPhoto ? <img src={src!} alt="" loading="lazy" decoding="async" onError={() => setBroken(src!)} /> : initials(name)}
    </span>
  )
}

/** Upload a photo from a file input to a PUT endpoint. Returns the server's reply. */
export async function uploadPhoto<T>(path: string, file: File): Promise<T> {
  const { api } = await import('./api')
  const form = new FormData()
  const small = await shrinkPhoto(file)
  form.append('file', small, small === file ? file.name : 'photo.jpg')
  return api<T>(path, { method: 'PUT', form })
}

/** Phone photos are several MB; send at most 1600 px so uploads are quick. The server crops and resizes again. */
export async function shrinkPhoto(file: File, max = 1600): Promise<Blob> {
  try {
    if (!('createImageBitmap' in window) || file.size < 400_000) return file
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height))
    if (scale === 1 && file.size < 2_000_000) { bmp.close(); return file }
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bmp.width * scale)
    canvas.height = Math.round(bmp.height * scale)
    const ctx = canvas.getContext('2d')
    if (!ctx) return file
    ctx.fillStyle = '#FBF5EC'  // transparent parts become cream, as on the server
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    bmp.close()
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.9))
    return blob && blob.size < file.size ? blob : file
  } catch {
    return file  // the server can still handle the original
  }
}

/** Nudging teammates about a task: who was already nudged today, and a nudge function. */
export function useNudges(taskId: number | null | undefined) {
  const { toast } = useApp()
  const [nudged, setNudged] = useState<number[]>([])
  useEffect(() => {
    if (!taskId) { setNudged([]); return }
    import('./api').then(({ api }) => api<{ nudged: number[] }>(`/api/tasks/${taskId}/nudges`).then((r) => setNudged(r.nudged)).catch(() => {}))
  }, [taskId])
  const nudge = async (userId: number, name: string) => {
    const { api } = await import('./api')
    try {
      const r = await api<{ nudged: number[] }>(`/api/tasks/${taskId}/nudge`, { body: { user_id: userId } })
      setNudged(r.nudged); toast(`Nudged ${name}`)
    } catch (e) { toast((e as Error).message) }
  }
  return { nudged, nudge }
}

/** A project: its photo once someone adds one, otherwise its first letter. */
export function ProjectIcon({ project, size = 36, className = 'proj-ic' }: {
  project: { id?: number; name: string; thumb_url?: string | null }; size?: number; className?: string
}) {
  const [broken, setBroken] = useState<string | null>(null)
  const src = project.thumb_url && broken !== project.thumb_url ? project.thumb_url : project.id ? projectCover(project.id) : null
  const showPhoto = !!src && broken !== src
  return (
    <span className={showPhoto ? `${className} photo` : className} aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}>
      {showPhoto ? <img src={src!} alt="" loading="lazy" decoding="async" onError={() => setBroken(src!)} /> : project.name.trim()[0]?.toUpperCase()}
    </span>
  )
}

/** Everyone on a task, lead first. Falls back to the single field for older data. */
export function assigneesOf(t: { assignee_id: number | null; assignee_ids?: number[] }): number[] {
  if (t.assignee_ids && t.assignee_ids.length) return t.assignee_ids
  return t.assignee_id ? [t.assignee_id] : []
}

/** On a shared task, done means done for you: your view shows it done once your part is. */
export function isDoneFor(t: { status: string; done_ids?: number[] }, meId?: number): boolean {
  return t.status === 'done' || (!!meId && !!t.done_ids?.includes(meId))
}
export function viewStatus<S extends string>(t: { status: S; done_ids?: number[] }, meId?: number): S | 'done' {
  return isDoneFor(t, meId) ? 'done' : t.status
}

export function AvatarStack({ ids, size = 30, max = 3, doneIds = [] }: { ids: number[]; size?: number; max?: number; doneIds?: number[] }) {
  const { people } = useApp()
  if (ids.length <= 1) return <Avatar id={ids[0]} name={people[ids[0] || 0]?.name} size={size} />
  const shown = ids.slice(0, ids.length > max ? max - 1 : max)
  const extra = ids.length - shown.length
  const names = ids.map((i) => `${people[i]?.name?.split(' ')[0] || ''}${doneIds.includes(i) ? ' (done)' : ''}`).filter(Boolean).join(', ')
  return (
    <span className="avatars" role="img" aria-label={names} title={names}>
      {shown.map((i) => <span key={i} className={doneIds.includes(i) ? 'av-done' : undefined}><Avatar id={i} name={people[i]?.name} size={size} /></span>)}
      {extra > 0 && <span className="avatar more" style={{ width: size, height: size, fontSize: size * 0.36 }}>+{extra}</span>}
    </span>
  )
}

export function Ring({ value, total, size = 30, color = 'var(--link)', stroke = 4, label }: {
  value: number; total: number; size?: number; color?: string; stroke?: number; label?: string
}) {
  const r = (size - stroke) / 2
  const c = 2 * Math.PI * r
  const pct = total ? Math.min(1, value / total) : 0
  return (
    <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} role="img" aria-label={label || `${Math.round(pct * 100)}% done`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: 'var(--track)' }} strokeWidth={stroke} />
      {pct > 0 && <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: color }} strokeWidth={stroke} strokeLinecap="round"
        // Round caps add half a stroke at each end, so trim the arc to keep its length true to the value.
        strokeDasharray={pct >= 1 ? `${c} ${c}` : `${Math.max(0.01, c * pct - stroke)} ${c}`}
        strokeDashoffset={pct >= 1 ? 0 : -stroke / 2} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
    </svg>
  )
}

interface TaskRowProps {
  task: Task
  onOpen: () => void
  onToggle: () => void
  projectName?: string
  showAssignee?: boolean
  blocks?: number
  noSlack?: boolean   // on the critical path: a delay moves the deadline
  waitsFor?: string
  rich?: boolean
  agenda?: { color: string }  // Today: time in a column on the left, the project's color, the circle on the right
}

export function TaskRow({ task, onOpen, onToggle, projectName, showAssignee, blocks = 0, waitsFor, rich, noSlack, agenda }: TaskRowProps) {
  const { me, people } = useApp()
  const done = isDoneFor(task, me?.id)
  const ids = assigneesOf(task)
  const shared = ids.length > 1
  const state = dueState(task.due_at, done)
  const hot = task.priority === 'high' || task.priority === 'urgent'
  const dueText = task.due_at ? rowDue(task.due_at) : ''
  const locked = task.blocked && !done
  const name = (id: number) => (id === me?.id ? 'You' : (people[id]?.name || 'Someone').split(' ')[0])
  const src = sourceBits(task)
  const bits: string[] = []
  if (src && !locked) bits.push(src.text)
  if (locked) bits.push(waitsFor ? `After ${waitsFor}` : 'Waiting on another task')
  else {
    if ((showAssignee || rich) && !(src && !shared)) bits.push(ids.length === 0 ? 'No one yet' : shared ? `${task.done_ids?.length || 0} of ${ids.length} done` : name(ids[0]))
    if (projectName && task.source !== 'github') bits.push(projectName)
    if (task.status === 'in_progress' && !done) bits.push('in progress')
    if (task.status === 'review' && !done) bits.push('in review')
    if (shared && !showAssignee && !rich && task.status !== 'done') bits.push(`${task.done_ids?.length || 0} of ${ids.length} done`)
    if ((rich || showAssignee) && task.estimate_hours && !done && !shared) bits.push(`${task.estimate_hours} h`)
    if (noSlack && !done) bits.push('no slack')
    if (rich && task.checklist_total > 0) bits.push(`${task.checklist_done} of ${task.checklist_total} steps`)
    if (rich && blocks > 0) bits.push(`blocks ${blocks}`)
  }
  const sub = bits.join(', ')
  const check = locked ? (
    <span className="check locked" role="img" aria-label="Waiting on another task"><I.lock size={15} /></span>
  ) : (
    <button className={`check ${done ? 'on' : ''}`} onClick={onToggle}
      aria-label={done ? `Mark “${task.title}” not done${shared && task.status !== 'done' ? ' for you' : ''}`
        : shared ? `Mark your part of “${task.title}” done` : `Complete “${task.title}”`}>
      {done && <I.check size={13} color="currentColor" />}
    </button>
  )
  const main = (
    <button className="task-main" onClick={onOpen}>
      <span className="task-title" dir="auto">{task.title}{hot && !done && <span className="hot" aria-label={`${PRIORITY_LABEL[task.priority]} priority`}> !</span>}</span>
      {sub && (
        <span className="task-sub">
          {src && !locked && src.icon}
          {(showAssignee || rich) && !locked && ids.length > 0 && !(src && !shared) && <AvatarStack ids={ids} size={18} max={3} doneIds={task.status === 'done' ? [] : task.done_ids} />}
          {locked && <I.lock size={12} />}
          <span className="sub-text" dir="auto">{sub.charAt(0).toUpperCase() + sub.slice(1)}</span>
        </span>
      )}
    </button>
  )
  if (agenda) {
    const at = agendaTime(task.due_at)
    return (
      <div className={`task-row agenda-row ${done ? 'done' : ''}`}>
        <span className={`ag-time ${at.tone}`} aria-label={at.tone === 'late' ? `${at.big} late` : undefined}>{at.big}<small>{at.small}</small></span>
        <span className="ag-bar" style={{ background: agenda.color }} aria-hidden="true" />
        {main}
        {check}
      </div>
    )
  }
  return (
    <div className={`task-row ${done ? 'done' : ''}`}>
      {check}
      {main}
      {dueText && <span className={`task-due ${state === 'overdue' ? 'late' : ''}`}>{dueText}</span>}
    </div>
  )
}

export function Sheet({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const sheetRef = useRef<HTMLElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = '' }
  }, [open, onClose])
  useEffect(() => {
    const sheet = sheetRef.current
    if (!open || !sheet || !sheet.parentElement) return
    return dragToClose(sheet, sheet.parentElement, () => closeRef.current())
  }, [open])
  if (!open) return null
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <section ref={sheetRef} className="sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>{children}</section>
    </div>
  )
}

/** Like an iPhone sheet: drag it down to close. The sheet follows the finger and closes when it is
 * pulled past a third of its height (at most 200 px) or flicked down; otherwise it springs back.
 * The drag only starts when the content under the finger is scrolled to the top, so scrolling up
 * through a long sheet still scrolls it. Returns a function that removes the listeners. */
export function dragToClose(sheet: HTMLElement, backdrop: HTMLElement, close: () => void) {
  let mode: 'idle' | 'maybe' | 'drag' | 'closing' = 'idle'
  let startX = 0, startY = 0, dy = 0, atTop = true
  let moves: { y: number; t: number }[] = []

  const scrollerAt = (node: EventTarget | null) => {
    for (let n = node instanceof Element ? node : null; n && n !== sheet; n = n.parentElement) {
      const o = getComputedStyle(n).overflowY
      if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n
    }
    return null
  }
  const place = (y: number, ms: number, ease = 'cubic-bezier(.2, .8, .2, 1)') => {
    const shade = Math.max(0, 1 - y / Math.max(sheet.offsetHeight, 1))
    sheet.style.transition = ms ? `transform ${ms}ms ${ease}` : 'none'
    backdrop.style.transition = ms ? `background-color ${ms}ms ${ease}` : 'none'
    sheet.style.transform = y ? `translateY(${y}px)` : ''
    backdrop.style.setProperty('--shade', String(shade))
  }

  const onStart = (e: TouchEvent) => {
    if (mode === 'closing') return
    if (e.touches.length !== 1) { if (mode === 'drag') settle(); mode = 'idle'; return }
    const t = e.touches[0]
    startX = t.clientX; startY = t.clientY; dy = 0
    const scroller = scrollerAt(e.target)
    atTop = !scroller || scroller.scrollTop <= 0
    moves = [{ y: t.clientY, t: e.timeStamp }]
    mode = 'maybe'
  }
  const onMove = (e: TouchEvent) => {
    if (mode !== 'maybe' && mode !== 'drag') return
    const t = e.touches[0]
    const dx = t.clientX - startX
    dy = t.clientY - startY
    if (mode === 'maybe') {
      if (!dx && !dy) return
      // Decide on the first move, while the browser still lets us stop its scrolling.
      if (!atTop || dy <= 0 || Math.abs(dx) > dy) { mode = 'idle'; return }
      mode = 'drag'
      if (document.activeElement instanceof HTMLElement && sheet.contains(document.activeElement)) document.activeElement.blur()
    }
    if (e.cancelable) e.preventDefault()
    moves.push({ y: t.clientY, t: e.timeStamp })
    if (moves.length > 8) moves.shift()
    place(Math.max(0, dy), 0)
  }
  const settle = () => {
    place(0, 320)
    window.setTimeout(() => { if (mode !== 'drag') { sheet.style.transition = ''; backdrop.style.transition = '' } }, 340)
  }
  const onEnd = (e: TouchEvent) => {
    if (mode !== 'drag') { if (mode === 'maybe') mode = 'idle'; return }
    // Speed over the last 100 ms of movement; a finger that stopped before letting go is not a flick.
    const last = moves[moves.length - 1]
    const first = moves.find((m) => last.t - m.t <= 100) ?? last
    const held = e.timeStamp - last.t > 100
    const speed = !held && last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0 // px per ms
    const far = dy > Math.min(sheet.offsetHeight / 3, 200)
    if (e.type === 'touchend' && (speed > 0.5 || (far && speed > -0.1))) {
      mode = 'closing'
      place(sheet.offsetHeight, 240, 'cubic-bezier(.3, .6, .4, 1)')
      window.setTimeout(() => { close(); mode = 'idle'; place(0, 0) }, 240)
    } else {
      mode = 'idle'
      settle()
    }
  }

  sheet.addEventListener('touchstart', onStart, { passive: true })
  sheet.addEventListener('touchmove', onMove, { passive: false })
  sheet.addEventListener('touchend', onEnd)
  sheet.addEventListener('touchcancel', onEnd)
  return () => {
    sheet.removeEventListener('touchstart', onStart)
    sheet.removeEventListener('touchmove', onMove)
    sheet.removeEventListener('touchend', onEnd)
    sheet.removeEventListener('touchcancel', onEnd)
  }
}

export function SheetNav({ title, onCancel, onDone, doneDisabled }: { title: string; onCancel: () => void; onDone?: () => void; doneDisabled?: boolean }) {
  return (
    <div className="sheet-nav">
      <button className="nav-text" onClick={onCancel}>Cancel</button>
      <h2>{title}</h2>
      {onDone ? <button className="nav-text strong" onClick={onDone} disabled={doneDisabled}>Save</button> : <span />}
    </div>
  )
}

// An empty list: an optional icon in a soft circle, a title, a line of help and an optional next step.
export function Empty({ title, children, icon, action }: { title: string; children?: ReactNode; icon?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <span className="empty-ic" aria-hidden="true">{icon}</span>}
      <b>{title}</b>{children}
      {action && <span className="empty-act">{action}</span>}
    </div>
  )
}

// A list that couldn't load: what went wrong and Try again, instead of a spinner that never stops.
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Empty title="Couldn’t load this" icon={<I.cloudOff />}
      action={<button className="btn primary small" onClick={onRetry}>Try again</button>}>
      {message}
    </Empty>
  )
}

// Reload a page's data when the app comes back to the front after a while (an iPhone keeps the
// Home Screen app in memory for hours, and it has no pull to refresh).
export function useRefreshOnReturn(load: () => unknown, afterMs = 30000) {
  useEffect(() => {
    let hiddenAt = 0
    const on = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now()
      else if (hiddenAt && Date.now() - hiddenAt > afterMs) load()
    }
    document.addEventListener('visibilitychange', on)
    return () => document.removeEventListener('visibilitychange', on)
  }, [load, afterMs])
}

export function Spinner() {
  return <div className="spinner" role="status" aria-label="Loading" />
}

import { useEffect, type ReactNode } from 'react'
import type { Task } from './api'
import { useApp } from './store'
import { PRIORITY_LABEL, dueLabel, dueState, initials } from './util'

const AVATAR_TONES = ['#2D5BFF', '#1E9E6A', '#8B5CF6', '#E08A00', '#0E9AA7', '#E5484D']

export function Avatar({ id, name, size = 28 }: { id?: number | null; name?: string; size?: number }) {
  if (!id || !name) {
    return <span className="avatar empty" style={{ width: size, height: size }} aria-label="Unassigned">?</span>
  }
  return (
    <span className="avatar" title={name} aria-label={name}
      style={{ width: size, height: size, background: AVATAR_TONES[id % AVATAR_TONES.length], fontSize: size * 0.42 }}>
      {initials(name)}
    </span>
  )
}

export function TaskCard({ task, onOpen, showProject }: { task: Task; onOpen: () => void; showProject?: { name: string; color: string } }) {
  const { people } = useApp()
  const due = dueState(task.due_at, task.status === 'done')
  const person = task.assignee_id ? people[task.assignee_id] : undefined
  return (
    <button className={`task-card s-${task.status}`} onClick={onOpen}>
      <span className="task-rail" aria-hidden />
      <span className="task-body">
        {showProject && (
          <span className="task-project"><i style={{ background: showProject.color }} />{showProject.name}</span>
        )}
        <span className="task-title" dir="auto">{task.title}</span>
        <span className="task-meta">
          {task.due_at && <span className={`due due-${due}`}>{due === 'overdue' ? 'Overdue: ' : ''}{dueLabel(task.due_at)}</span>}
          {(task.priority === 'high' || task.priority === 'urgent') && (
            <span className={`prio prio-${task.priority}`}>{PRIORITY_LABEL[task.priority]}</span>
          )}
          {task.blocked && <span className="blocked">Waiting on another task</span>}
        </span>
      </span>
      <Avatar id={task.assignee_id} name={person?.name} />
    </button>
  )
}

export function Sheet({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <section className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </header>
        <div className="sheet-body">{children}</div>
      </section>
    </div>
  )
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {children}
    </div>
  )
}

export function Spinner() {
  return <div className="spinner" role="status" aria-label="Loading" />
}

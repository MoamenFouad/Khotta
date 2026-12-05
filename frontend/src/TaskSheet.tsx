import { useEffect, useState } from 'react'
import { api, type Priority, type Status, type Task } from './api'
import { I, Sheet, SheetNav } from './components'
import { useApp } from './store'
import { STATUSES, STATUS_LABEL, fromLocalInput, toLocalInput } from './util'

interface Props {
  open: boolean
  onClose: () => void
  projectId: number
  task: Task | null // null = new task
  members: { id: number; name: string }[]
  tasks: Task[]
  isAdmin: boolean
  defaultStatus?: Status
  onChanged: () => void
}

const PRIORITIES: { v: Priority; label: string; aria: string }[] = [
  { v: 'low', label: '!', aria: 'Low' },
  { v: 'medium', label: '!!', aria: 'Medium' },
  { v: 'high', label: '!!!', aria: 'High' },
  { v: 'urgent', label: 'Now', aria: 'Urgent' },
]

export function TaskSheet({ open, onClose, projectId, task, members, tasks, isAdmin, defaultStatus, onChanged }: Props) {
  const { me, toast } = useApp()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [status, setStatus] = useState<Status>('todo')
  const [priority, setPriority] = useState<Priority>('medium')
  const [assignee, setAssignee] = useState<string>('')
  const [due, setDue] = useState('')
  const [hours, setHours] = useState<number | null>(null)
  const [deps, setDeps] = useState<number[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setTitle(task?.title || '')
    setDescription(task?.description || '')
    setStatus(task?.status || defaultStatus || 'todo')
    setPriority(task?.priority || 'medium')
    setAssignee(task?.assignee_id ? String(task.assignee_id) : '')
    setDue(toLocalInput(task?.due_at || null))
    setHours(task?.estimate_hours ?? null)
    setDeps(task?.depends_on || [])
  }, [open, task, defaultStatus])

  const others = tasks.filter((t) => t.id !== task?.id && (t.status !== 'done' || deps.includes(t.id)))

  async function save() {
    if (!title.trim()) { toast('Give the task a title'); return }
    setBusy(true)
    const body = {
      title: title.trim(), description, status, priority,
      assignee_id: assignee ? Number(assignee) : null,
      due_at: fromLocalInput(due),
      estimate_hours: hours,
    }
    try {
      if (task) {
        await api(`/api/tasks/${task.id}`, { method: 'PATCH', body })
        for (const d of deps.filter((d) => !task.depends_on.includes(d))) await api(`/api/tasks/${task.id}/dependencies`, { body: { depends_on_id: d } })
        for (const d of task.depends_on.filter((d) => !deps.includes(d))) await api(`/api/tasks/${task.id}/dependencies/${d}`, { method: 'DELETE' })
        toast('Saved')
      } else {
        await api(`/api/projects/${projectId}/tasks`, { body: { ...body, depends_on: deps } })
        toast('Task added')
      }
      onChanged()
      onClose()
    } catch (e) {
      toast((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!task || !confirm(`Delete “${task.title}”?`)) return
    try {
      await api(`/api/tasks/${task.id}`, { method: 'DELETE' })
      toast('Deleted')
      onChanged()
      onClose()
    } catch (e) { toast((e as Error).message) }
  }

  const canDelete = task && (isAdmin || task.created_by === me?.id)
  const step = (d: number) => setHours((h) => { const v = Math.max(0, (h ?? 0) + d); return v === 0 ? null : v })

  return (
    <Sheet open={open} onClose={onClose}>
      <SheetNav title={task ? 'Edit Task' : 'New Task'} onCancel={onClose} onDone={save} doneDisabled={busy} />
      <div className="sheet-body">
        <div className="list">
          <label style={{ display: 'block', padding: '0 16px' }}>
            <span className="sr">Title</span>
            <input className="title-input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" dir="auto" autoFocus={!task} />
          </label>
          <div className="hairline" style={{ marginLeft: 16 }} />
          <label style={{ display: 'block', padding: '0 16px' }}>
            <span className="sr">Notes</span>
            <textarea className="notes-input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Notes" dir="auto" />
          </label>
        </div>

        <div className="list icons">
          <label className="row">
            <span className="row-icon" style={{ background: '#007AFF' }}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h10M4 18h6" /></svg></span>
            <span className="grow">Stage</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as Status)} aria-label="Stage">
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </label>
          <label className="row">
            <span className="row-icon" style={{ background: '#5856D6' }}><svg viewBox="0 0 24 24" width="17" height="17" fill="#fff" aria-hidden="true"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0H5Z" /></svg></span>
            <span className="grow">Assignee</span>
            <select value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Assignee">
              <option value="">Nobody yet</option>
              {members.map((m) => <option key={m.id} value={m.id}>{m.id === me?.id ? `${m.name} (you)` : m.name}</option>)}
            </select>
          </label>
          <div className="row">
            <span className="row-icon" style={{ background: '#FF9500' }}><I.flag size={16} color="#fff" /></span>
            <span className="grow">Priority</span>
            <div className="seg" role="radiogroup" aria-label="Priority" style={{ width: 168 }}>
              {PRIORITIES.map((p) => (
                <button key={p.v} type="button" role="radio" aria-checked={priority === p.v} aria-label={p.aria}
                  className={priority === p.v ? 'on' : ''} style={p.v === 'urgent' ? { color: '#D70015' } : undefined}
                  onClick={() => setPriority(p.v)}>{p.label}</button>
              ))}
            </div>
          </div>
          <label className="row">
            <span className="row-icon" style={{ background: '#FF3B30' }}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M7 3v3M17 3v3M4 9h16M5 5h14v15H5z" /></svg></span>
            <span className="grow">Due</span>
            <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due" />
          </label>
          <div className="row">
            <span className="row-icon" style={{ background: '#34C759' }}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></svg></span>
            <span className="grow">Estimate <span className="value">{hours ? `${hours} h` : 'none'}</span></span>
            <div className="stepper">
              <button type="button" aria-label="Less time" onClick={() => step(-0.5)}>−</button>
              <button type="button" aria-label="More time" onClick={() => step(0.5)}>+</button>
            </div>
          </div>
        </div>

        {others.length > 0 && (
          <div className="section" style={{ gap: 6 }}>
            <h3 className="group-header">Starts after</h3>
            <div className="list">
              {others.map((t) => (
                <button key={t.id} className="row" role="checkbox" aria-checked={deps.includes(t.id)}
                  onClick={() => setDeps((d) => (d.includes(t.id) ? d.filter((x) => x !== t.id) : [...d, t.id]))}>
                  <span className="grow" dir="auto">{t.title}</span>
                  {deps.includes(t.id) && <I.check color="#0066DB" />}
                </button>
              ))}
            </div>
            <p className="footnote">Checked tasks must be done before this one starts. Whoever owns this task gets a notification when it’s ready.</p>
          </div>
        )}

        {canDelete && (
          <div className="list"><button className="row danger" onClick={remove}>Delete Task</button></div>
        )}
      </div>
    </Sheet>
  )
}

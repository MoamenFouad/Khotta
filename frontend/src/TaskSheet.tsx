import { useEffect, useState } from 'react'
import { api, type Priority, type Status, type Task } from './api'
import { Sheet } from './components'
import { useApp } from './store'
import { PRIORITY_LABEL, STATUSES, STATUS_LABEL, fromLocalInput, toLocalInput } from './util'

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

export function TaskSheet({ open, onClose, projectId, task, members, tasks, isAdmin, defaultStatus, onChanged }: Props) {
  const { me, toast } = useApp()
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [status, setStatus] = useState<Status>('todo')
  const [priority, setPriority] = useState<Priority>('medium')
  const [assignee, setAssignee] = useState<string>('')
  const [due, setDue] = useState('')
  const [hours, setHours] = useState('')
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
    setHours(task?.estimate_hours != null ? String(task.estimate_hours) : '')
    setDeps(task?.depends_on || [])
  }, [open, task, defaultStatus])

  const others = tasks.filter((t) => t.id !== task?.id)

  async function save() {
    if (!title.trim()) { toast('Give the task a title'); return }
    setBusy(true)
    const body = {
      title: title.trim(), description, status, priority,
      assignee_id: assignee ? Number(assignee) : null,
      due_at: fromLocalInput(due),
      estimate_hours: hours ? Number(hours) : null,
    }
    try {
      if (task) {
        await api(`/api/tasks/${task.id}`, { method: 'PATCH', body })
        const added = deps.filter((d) => !task.depends_on.includes(d))
        const removed = task.depends_on.filter((d) => !deps.includes(d))
        for (const d of added) await api(`/api/tasks/${task.id}/dependencies`, { body: { depends_on_id: d } })
        for (const d of removed) await api(`/api/tasks/${task.id}/dependencies/${d}`, { method: 'DELETE' })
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

  return (
    <Sheet open={open} onClose={onClose} title={task ? 'Edit task' : 'New task'}>
      <label className="field">
        <span>Title</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Draw the ERD" autoFocus={!task} />
      </label>

      <div className="field">
        <span>Stage</span>
        <div className="pipeline-picker" role="radiogroup" aria-label="Stage">
          {STATUSES.map((s) => (
            <button key={s} type="button" role="radio" aria-checked={status === s}
              className={`stage s-${s} ${status === s ? 'on' : ''}`} onClick={() => setStatus(s)}>
              {STATUS_LABEL[s]}
            </button>
          ))}
        </div>
      </div>

      <div className="field-row">
        <label className="field">
          <span>Assignee</span>
          <select value={assignee} onChange={(e) => setAssignee(e.target.value)}>
            <option value="">Nobody yet</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.id === me?.id ? `${m.name} (you)` : m.name}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Priority</span>
          <select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
            {(Object.keys(PRIORITY_LABEL) as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </select>
        </label>
      </div>

      <div className="field-row">
        <label className="field">
          <span>Due</span>
          <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <label className="field narrow">
          <span>Est. hours</span>
          <input type="number" inputMode="decimal" min="0" step="0.5" value={hours} onChange={(e) => setHours(e.target.value)} />
        </label>
      </div>

      {others.length > 0 && (
        <div className="field">
          <span>Waits for</span>
          <div className="chips">
            {others.map((t) => (
              <button key={t.id} type="button" className={`chip ${deps.includes(t.id) ? 'on' : ''}`}
                aria-pressed={deps.includes(t.id)}
                onClick={() => setDeps((d) => (d.includes(t.id) ? d.filter((x) => x !== t.id) : [...d, t.id]))}>
                {t.title}
              </button>
            ))}
          </div>
        </div>
      )}

      <label className="field">
        <span>Notes</span>
        <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Links, details, anything useful" />
      </label>

      <div className="sheet-actions">
        <button className="btn primary" onClick={save} disabled={busy}>{task ? 'Save' : 'Add task'}</button>
        {canDelete && <button className="btn danger ghost" onClick={remove}>Delete</button>}
      </div>
    </Sheet>
  )
}

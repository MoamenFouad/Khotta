import { SourceCard } from './Source'
import { useEffect, useRef, useState } from 'react'
import { api, type ChecklistItem, type Comment, type Priority, type Status, type Task } from './api'
import { Avatar, I, ProjectIcon, Sheet, SheetNav, assigneesOf, isDoneFor, useNudges, viewStatus } from './components'
import { useApp } from './store'
import { STATUSES, STATUS_LABEL, dueHeadline, fromLocalInput, shortAgo, timeLabel, toLocalInput } from './util'

interface Props {
  open: boolean
  onClose: () => void
  projectId: number
  task: Task | null // null = new task
  members: { id: number; name: string }[]
  tasks: Task[]
  isAdmin: boolean
  defaultStatus?: Status
  projectName?: string
  onChanged: () => void
}

const PRIORITIES: { v: Priority; label: string; aria: string }[] = [
  { v: 'low', label: '!', aria: 'Low' },
  { v: 'medium', label: '!!', aria: 'Medium' },
  { v: 'high', label: '!!!', aria: 'High' },
  { v: 'urgent', label: 'Now', aria: 'Urgent' },
]

export function TaskSheet({ open, onClose, projectId, task, members, tasks, isAdmin, defaultStatus, projectName, onChanged }: Props) {
  const { me, toast } = useApp()
  const [editing, setEditing] = useState(false)
  const { nudged, nudge } = useNudges(open && task ? task.id : null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [status, setStatus] = useState<Status>('todo')
  const [priority, setPriority] = useState<Priority>('medium')
  const [assignees, setAssignees] = useState<number[]>([])
  const [due, setDue] = useState('')
  const [start, setStart] = useState('')
  const [hours, setHours] = useState<number | null>(null)
  const [deps, setDeps] = useState<number[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setEditing(!task)  // a new task opens as a form; an existing one opens as a view
    setTitle(task?.title || '')
    setDescription(task?.description || '')
    setStatus(task ? viewStatus(task, me?.id) : defaultStatus || 'todo')  // a shared task shows your own part
    setPriority(task?.priority || 'medium')
    setAssignees(task ? assigneesOf(task) : [])
    setDue(toLocalInput(task?.due_at || null))
    setStart(toLocalInput(task?.start_at || null))
    setHours(task?.estimate_hours ?? null)
    setDeps(task?.depends_on || [])
  }, [open, task, defaultStatus, me?.id])

  const others = tasks.filter((t) => t.id !== task?.id && (t.status !== 'done' || deps.includes(t.id)))

  async function save() {
    if (!title.trim()) { toast('Give the task a title'); return }
    setBusy(true)
    const body = {
      title: title.trim(), description, status, priority,
      assignee_ids: assignees,
      due_at: fromLocalInput(due),
      start_at: fromLocalInput(start),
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

  async function closeForEveryone() {
    if (!task || !confirm(`Close “${task.title}” for everyone? It counts as done even for people who haven’t finished their part.`)) return
    try {
      await api(`/api/tasks/${task.id}`, { method: 'PATCH', body: { status: 'done', for_everyone: true } })
      toast('Closed for everyone')
      onChanged()
      onClose()
    } catch (e) { toast((e as Error).message) }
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
  const everyone = members.length > 1 && members.every((m) => assignees.includes(m.id))
  const toggle = (id: number) => setAssignees((a) => a.includes(id) ? a.filter((x) => x !== id) : [...a, id])
  const toggleAll = () => setAssignees((a) => everyone ? [] : [...a, ...members.map((m) => m.id).filter((id) => !a.includes(id))])
  const firstName = (id: number) => id === me?.id ? 'You' : (members.find((m) => m.id === id)?.name || '').split(' ')[0]
  const who = assignees.length === 0 ? 'Nobody yet' : everyone ? 'Everyone' : assignees.map(firstName).join(', ')
  const step = (d: number) => setHours((h) => { const v = Math.max(0, (h ?? 0) + d); return v === 0 ? null : v })

  async function setStage(s: Status) {
    if (!task) return
    setStatus(s)
    try { await api(`/api/tasks/${task.id}`, { method: 'PATCH', body: { status: s } }); onChanged() } catch (e) { toast((e as Error).message) }
  }

  if (task && !editing) {
    const ids = assigneesOf(task)
    const shared = ids.length > 1
    const mine = ids.includes(me?.id ?? -1)
    const doneForMe = isDoneFor(task, me?.id)
    const each = task.estimate_hours && ids.length ? Math.round((task.estimate_hours / ids.length) * 10) / 10 : null
    const allOn = members.length > 1 && members.every((m) => ids.includes(m.id))
    const summary = ids.length === 0 ? 'No one on it yet'
      : shared ? `${allOn ? 'Everyone submits their own' : `${ids.length} people, each does their part`}${each ? `, ${each} h each` : ''}`
      : `${firstName(ids[0])}${task.estimate_hours ? `, ${task.estimate_hours} h` : ''}`
    const order = [...ids].sort((a, b) => Number(!!task.parts.find((x) => x.user_id === b)?.done_at) - Number(!!task.parts.find((x) => x.user_id === a)?.done_at))
    return (
      <Sheet open={open} onClose={onClose}>
        <div className="sheet-view">
          <button className="grabber" onClick={onClose} aria-label="Close" />
          <div className="sv-top">
            {projectName ? <span className="sv-proj"><ProjectIcon project={{ id: projectId, name: projectName }} size={18} className="pdot" />{projectName}</span> : <span />}
            <button className="round-btn" style={{ width: 36, height: 36 }} onClick={() => setEditing(true)} aria-label="Edit task"><I.more /></button>
          </div>
          <h1 className="sv-title" dir="auto">{task.title}</h1>
          <p className="s" style={{ marginTop: 2 }}>{summary}</p>
          {task.description && <p className="sv-notes" dir="auto">{task.description}</p>}
          {task.external ? <SourceCard task={task} done={doneForMe} late={!doneForMe && !!task.due_at && new Date(task.due_at) < new Date()} /> : task.source === 'classroom' && (
            <p className="s sv-source">From Google Classroom{task.external_url && <>{' · '}<a href={task.external_url} target="_blank" rel="noopener noreferrer">Open in Classroom</a></>}</p>
          )}

          <div className="seg tall" role="radiogroup" aria-label="Stage" style={{ marginTop: 14 }}>
            {(['todo', 'in_progress', 'review', 'done'] as Status[]).map((s) => (
              <button key={s} role="radio" aria-checked={status === s} className={status === s ? 'on' : ''} onClick={() => setStage(s)}>{STATUS_LABEL[s]}</button>
            ))}
          </div>

          <div className="card sv-progress">
            <div className="row-between" style={{ alignItems: 'baseline' }}>
              <span className="t" style={{ fontWeight: 600 }}>{shared ? (task.status === 'done' ? 'All done' : `${task.done_ids.length} of ${ids.length} done`) : task.status === 'done' ? 'Done' : STATUS_LABEL[task.status]}</span>
              <span className="s">{task.due_at ? dueHeadline(task.due_at) : 'No due date'}</span>
            </div>
            {ids.length > 0 && (
              <div className="sv-parts">
                {order.slice(0, 5).map((id) => {
                  const part = task.parts.find((x) => x.user_id === id)
                  const finished = task.status === 'done' || (shared ? !!part?.done_at : false)
                  const m = members.find((x) => x.id === id)
                  return (
                    <div key={id} className="sv-part">
                      <span className={`bar6 ${finished ? 'done' : id === me?.id ? 'me' : ''}`} />
                      <span className="who"><Avatar id={id} name={m?.name} size={22} /><span className="n">{firstName(id)}</span></span>
                      <span className="w">{part?.done_at ? timeLabel(new Date(part.done_at)) : finished ? 'Done' : 'Not yet'}</span>
                      {!finished && id !== me?.id && (nudged.includes(id)
                        ? <span className="nudge done">Nudged</span>
                        : <button className="nudge" onClick={() => nudge(id, firstName(id))} aria-label={`Nudge ${firstName(id)}`}>Nudge</button>)}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <Checklist taskId={task.id} onChanged={onChanged} />
          <Comments taskId={task.id} members={members} onChanged={onChanged} />
          <div style={{ height: 96, flex: 'none' }} />
        </div>
        {(mine || (isAdmin && shared)) && (
          <div className="sv-actions">
            {isAdmin && shared && task.status !== 'done' && <button className="btn" onClick={closeForEveryone}>Close for everyone</button>}
            {mine && (
              <button className="btn primary" style={{ flex: 1 }} onClick={() => setStage(doneForMe ? 'todo' : 'done')}>
                {doneForMe ? (shared ? 'Reopen my part' : 'Mark not done') : shared ? 'Mark my part done' : 'Mark done'}
              </button>
            )}
          </div>
        )}
      </Sheet>
    )
  }

  return (
    <Sheet open={open} onClose={onClose}>
      <SheetNav title={task ? 'Edit task' : 'New task'} onCancel={task ? () => setEditing(false) : onClose} onDone={save} doneDisabled={busy} />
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
            <span className="row-icon" style={{ background: 'var(--hero)' }}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M4 12h10M4 18h6" /></svg></span>
            <span className="grow">Stage</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as Status)} aria-label="Stage">
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </label>
          <div className="row">
            <span className="row-icon" style={{ background: 'var(--hero)' }}><svg viewBox="0 0 24 24" width="17" height="17" fill="#fff" aria-hidden="true"><path d="M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7 7 0 0 1 14 0H5Z" /></svg></span>
            <span className="grow">Assigned to</span>
            <span className="value assign-sum">{who}</span>
          </div>
          <div className="people-picker" role="group" aria-label="Who is on this task">
            {members.length > 1 && (
              <button type="button" className={`pchip ${everyone ? 'on' : ''}`} aria-pressed={everyone} onClick={toggleAll}>
                <span className="pchip-all" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm7.5 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM2.5 19.5a6.5 6.5 0 0 1 13 0h-13Zm14.4 0a8 8 0 0 0-2.2-5.3 5.5 5.5 0 0 1 6.8 5.3h-4.6Z" /></svg>
                </span>
                Everyone
              </button>
            )}
            {members.map((m) => {
              const on = assignees.includes(m.id)
              return (
                <button key={m.id} type="button" className={`pchip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => toggle(m.id)}>
                  <Avatar id={m.id} name={m.name} size={26} />
                  {m.id === me?.id ? 'You' : m.name.split(' ')[0]}
                </button>
              )
            })}
            {assignees.length > 1 && hours ? (
              <p className="picker-note">{hours} h shared, about {Math.round((hours / assignees.length) * 10) / 10} h each</p>
            ) : null}
          </div>
          <div className="row">
            <span className="row-icon" style={{ background: '#E8912D' }}><I.flag size={16} color="#fff" /></span>
            <span className="grow">Priority</span>
            <div className="seg" role="radiogroup" aria-label="Priority" style={{ width: 168 }}>
              {PRIORITIES.map((p) => (
                <button key={p.v} type="button" role="radio" aria-checked={priority === p.v} aria-label={p.aria}
                  className={priority === p.v ? 'on' : ''} style={p.v === 'urgent' ? { color: 'var(--red-text)' } : undefined}
                  onClick={() => setPriority(p.v)}>{p.label}</button>
              ))}
            </div>
          </div>
          <label className="row">
            <span className="row-icon" style={{ background: '#3D8EA0' }}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg></span>
            <span className="grow">Start</span>
            <input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} aria-label="Start" />
          </label>
          <label className="row">
            <span className="row-icon" style={{ background: '#E5484D' }}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M7 3v3M17 3v3M4 9h16M5 5h14v15H5z" /></svg></span>
            <span className="grow">Due</span>
            <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due" />
          </label>
          <div className="row">
            <span className="row-icon" style={{ background: '#2F9E64' }}><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></svg></span>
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
                  {deps.includes(t.id) && <I.check color="var(--link)" />}
                </button>
              ))}
            </div>
            <p className="footnote">Checked tasks must be done before this one starts. Whoever owns this task gets a notification when it’s ready.</p>
          </div>
        )}


        {canDelete && (
          <div className="list"><button className="row danger" onClick={remove}>Delete task</button></div>
        )}
      </div>
    </Sheet>
  )
}


function Checklist({ taskId, onChanged }: { taskId: number; onChanged: () => void }) {
  const { toast } = useApp()
  const [items, setItems] = useState<ChecklistItem[]>([])
  const [text, setText] = useState('')
  useEffect(() => { api<ChecklistItem[]>(`/api/tasks/${taskId}/checklist`).then(setItems).catch(() => setItems([])) }, [taskId])
  const done = items.filter((i) => i.done).length

  const run = async (fn: () => Promise<unknown>) => { try { await fn(); onChanged() } catch (e) { toast((e as Error).message) } }
  const add = () => {
    const lines = text.split('\n').map((x) => x.trim()).filter(Boolean)
    if (!lines.length) return
    run(async () => { setItems(await api<ChecklistItem[]>(`/api/tasks/${taskId}/checklist`, { body: { texts: lines } })); setText('') })
  }
  const toggle = (i: ChecklistItem) => {
    setItems((all) => all.map((x) => (x.id === i.id ? { ...x, done: !x.done } : x)))
    run(() => api(`/api/checklist/${i.id}`, { method: 'PATCH', body: { done: !i.done } }))
  }
  const remove = (i: ChecklistItem) => {
    setItems((all) => all.filter((x) => x.id !== i.id))
    run(() => api(`/api/checklist/${i.id}`, { method: 'DELETE' }))
  }

  return (
    <div className="section" style={{ gap: 6 }}>
      <p className="lbl">{items.length ? `Steps, ${done} of ${items.length}` : 'Steps'}</p>
      <div className="list">
        {items.map((i) => (
          <div key={i.id} className={`check-item ${i.done ? 'done' : ''}`}>
            <button className={`check ${i.done ? 'on' : ''}`} onClick={() => toggle(i)} aria-label={i.done ? `Uncheck “${i.text}”` : `Check “${i.text}”`}>
              {i.done && <I.check size={12} color="#fff" />}
            </button>
            <span className="txt" dir="auto">{i.text}</span>
            <button className="x" onClick={() => remove(i)} aria-label={`Remove “${i.text}”`}><I.close size={14} /></button>
          </div>
        ))}
        <div className="add-line">
          <I.plus size={20} />
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a step" dir="auto" aria-label="New step"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add() } }} enterKeyHint="done" />
          {text.trim() && <button className="text-btn" style={{ fontSize: 15, minHeight: 32 }} onClick={add}>Add</button>}
        </div>
      </div>
    </div>
  )
}

function CommentText({ body, names }: { body: string; names: string[] }) {
  if (!names.length) return <>{body}</>
  const re = new RegExp(`(@(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}))`, 'gi')
  return <>{body.split(re).map((part, i) => (i % 2 ? <span key={i} className="at">{part}</span> : part))}</>
}

function Comments({ taskId, members, onChanged }: { taskId: number; members: { id: number; name: string }[]; onChanged: () => void }) {
  const { me, people, toast } = useApp()
  const [items, setItems] = useState<Comment[]>([])
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [mention, setMention] = useState<{ query: string; start: number } | null>(null)
  const [pick, setPick] = useState(0)
  const box = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { api<Comment[]>(`/api/tasks/${taskId}/comments`).then(setItems).catch(() => setItems([])) }, [taskId])
  const firstNames = members.map((m) => m.name.split(' ')[0])

  // Typing "@" opens a list of the project's people, filtered by what follows it.
  const matches = mention
    ? members.filter((m) => m.name.toLowerCase().split(' ').some((part) => part.startsWith(mention.query.toLowerCase())))
    : []
  function track(value: string, caret: number) {
    const m = /(^|\s)@([\p{L}\d_]*)$/u.exec(value.slice(0, caret))
    setMention(m ? { query: m[2], start: caret - m[2].length - 1 } : null)
    setPick(0)
  }
  function choose(person: { id: number; name: string }) {
    if (!mention) return
    const first = person.name.split(' ')[0]
    const caret = mention.start + 1 + mention.query.length
    const next = `${text.slice(0, mention.start)}@${first} ${text.slice(caret)}`
    setText(next); setMention(null)
    const pos = mention.start + first.length + 2
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(pos, pos) })
  }

  async function send() {
    if (!text.trim()) return
    setBusy(true)
    try {
      const c = await api<Comment>(`/api/tasks/${taskId}/comments`, { body: { body: text.trim() } })
      setItems((all) => [...all, c]); setText(''); onChanged()
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }
  async function remove(c: Comment) {
    try { await api(`/api/comments/${c.id}`, { method: 'DELETE' }); setItems((all) => all.filter((x) => x.id !== c.id)); onChanged() }
    catch (e) { toast((e as Error).message) }
  }

  return (
    <div className="section" style={{ gap: 6 }}>
      <p className="lbl">Comments</p>
      {items.map((c) => (
          <div key={c.id} className="comment2">
            <Avatar id={c.user_id} name={people[c.user_id || 0]?.name} size={28} />
            <div className="bubble-c">
              <span className="who"><b>{c.user_id === me?.id ? 'You' : people[c.user_id || 0]?.name || 'Someone'}</b>
                <span>{shortAgo(c.created_at)}{c.user_id === me?.id && <button className="text-btn red" style={{ fontSize: 13, minHeight: 0, padding: '0 0 0 8px' }} onClick={() => remove(c)}>Delete</button>}</span>
              </span>
              <span className="txt" dir="auto"><CommentText body={c.body} names={firstNames} /></span>
            </div>
          </div>
        ))}
      <div className="list">
        {mention && matches.length === 0 && (
          <p className="mention-empty">
            No one in this project matches “{mention.query}”. Add teammates in the project’s settings (⋯) to mention them.
          </p>
        )}
        {matches.length > 0 && (
          <div className="mention-list" role="listbox" aria-label="Mention someone">
            {matches.map((m, i) => (
              <button key={m.id} role="option" aria-selected={i === pick} className={i === pick ? 'on' : ''}
                onMouseDown={(e) => e.preventDefault()} onClick={() => choose(m)}>
                <Avatar id={m.id} name={m.name} size={28} /><span>{m.name}{m.id === me?.id ? ' (you)' : ''}</span>
              </button>
            ))}
          </div>
        )}
        <div className="add-line" style={{ alignItems: 'flex-end' }}>
          <textarea ref={box} value={text} rows={Math.min(4, Math.max(1, text.split('\n').length))} autoComplete="off" name="khotta-comment"
            onChange={(e) => { setText(e.target.value); track(e.target.value, e.target.selectionStart ?? e.target.value.length) }}
            onKeyDown={(e) => {
              if (!matches.length) return
              if (e.key === 'ArrowDown') { e.preventDefault(); setPick((p) => (p + 1) % matches.length) }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setPick((p) => (p - 1 + matches.length) % matches.length) }
              else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(matches[pick]) }
              else if (e.key === 'Escape') setMention(null)
            }}
            onBlur={() => setTimeout(() => setMention(null), 150)}
            placeholder={`Comment. Type @${firstNames.find((n) => n !== me?.name.split(' ')[0]) || 'Name'} to mention`} dir="auto" aria-label="New comment"
            style={{ flex: 1, border: 0, resize: 'none', font: 'inherit', fontSize: 16, padding: '8px 0', background: 'transparent', color: 'var(--label)', outline: 'none' }} />
          <button className="round-btn filled" style={{ width: 32, height: 32, marginBottom: 4 }} onClick={send} disabled={busy || !text.trim()} aria-label="Send comment">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
          </button>
        </div>
      </div>

    </div>
  )
}

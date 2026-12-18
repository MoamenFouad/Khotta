import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Project, type Task } from './api'
import { I, ProjectIcon, Sheet, SheetNav } from './components'
import { useApp } from './store'

const LAST = 'khotta.lastProject'
type When = 'today' | 'tomorrow' | 'week' | 'none'
const WHEN: [When, string][] = [['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'Next week'], ['none', 'No date']]

/** 11:59 PM on the picked day, as UTC ISO; null for No date. Next week is the same weekday in 7 days. */
export function quickDue(when: When, now = new Date()): string | null {
  if (when === 'none') return null
  const d = new Date(now)
  d.setDate(d.getDate() + (when === 'tomorrow' ? 1 : when === 'week' ? 7 : 0))
  d.setHours(23, 59, 0, 0)
  return d.toISOString()
}

/** New task from Today: a title, which project, and when. It's yours; open it afterwards for the rest. */
export function QuickAdd({ open, onClose, projects, onAdded }: { open: boolean; onClose: () => void; projects: Project[]; onAdded: (t: Task) => void }) {
  const { me, toast } = useApp()
  const nav = useNavigate()
  const mine = projects.filter((p) => p.status === 'active' && p.my_role)
  const [title, setTitle] = useState('')
  const [pid, setPid] = useState<number | null>(null)
  const [when, setWhen] = useState<When>('tomorrow')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setTitle(''); setWhen('tomorrow')
    const last = Number(localStorage.getItem(LAST))
    setPid(mine.some((p) => p.id === last) ? last : mine[0]?.id ?? null)
    const t = setTimeout(() => input.current?.focus(), 250)  // after the sheet slides up, so iPhone opens the keyboard
    return () => clearTimeout(t)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  async function save() {
    if (!title.trim() || !pid || busy) return
    setBusy(true)
    try {
      const t = await api<Task>(`/api/projects/${pid}/tasks`, { body: { title: title.trim(), assignee_ids: me ? [me.id] : [], due_at: quickDue(when) } })
      localStorage.setItem(LAST, String(pid))
      toast(`Added to ${mine.find((p) => p.id === pid)?.name || 'the project'}`, { label: 'Open', run: () => nav(`/projects/${pid}?task=${t.id}`) })
      onAdded(t); onClose()
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Sheet open={open} onClose={onClose}>
      <SheetNav title="New task" onCancel={onClose} onDone={mine.length ? save : undefined} doneDisabled={busy || !title.trim() || !pid} />
      {mine.length === 0 ? (
        <div className="sheet-body qa">
          <p className="qa-empty">Tasks live in a project. Make one first, then add tasks from here.</p>
          <button className="btn primary" onClick={() => { onClose(); nav('/projects?new=1') }}>New project</button>
        </div>
      ) : (
        <div className="sheet-body qa">
          <input ref={input} className="qa-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What needs doing?" dir="auto"
            enterKeyHint="done" aria-label="Task title" onKeyDown={(e) => { if (e.key === 'Enter') save() }} />
          <p className="lbl">Project</p>
          <div className="qa-chips" role="radiogroup" aria-label="Project">
            {mine.map((p) => (
              <button key={p.id} role="radio" aria-checked={pid === p.id} className={`qa-chip ${pid === p.id ? 'on' : ''}`} onClick={() => setPid(p.id)}>
                <ProjectIcon project={p} size={20} /><span className="one-line">{p.name}</span>
              </button>
            ))}
          </div>
          <p className="lbl">Due</p>
          <div className="seg tall" role="radiogroup" aria-label="Due">
            {WHEN.map(([w, label]) => (
              <button key={w} role="radio" aria-checked={when === w} className={when === w ? 'on' : ''} onClick={() => setWhen(w)}>{label}</button>
            ))}
          </div>
          <p className="footnote"><I.clock size={13} /> {when === 'none' ? 'No due date' : 'Due at 11:59 PM'}, assigned to you. Open the task afterwards to add people, steps or a time.</p>
        </div>
      )}
    </Sheet>
  )
}

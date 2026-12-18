import { useEffect, useState } from 'react'
import { api, type Project, type Task } from './api'
import { I, ProjectIcon, Sheet, SheetNav } from './components'
import { useApp } from './store'

/** New task from anywhere: a title, which project, and when. It's yours; open it later for the rest. */
export function QuickAdd({ open, onClose, projects, onAdded }: { open: boolean; onClose: () => void; projects: Project[]; onAdded: (t: Task) => void }) {
  const { me, toast } = useApp()
  const active = projects.filter((p) => p.status === 'active')
  const [title, setTitle] = useState('')
  const [pid, setPid] = useState<number | null>(null)
  const [when, setWhen] = useState<'today' | 'tomorrow' | 'week' | 'none'>('tomorrow')
  const [busy, setBusy] = useState(false)
  useEffect(() => { if (open) { setTitle(''); setWhen('tomorrow'); setPid((p) => p ?? active[0]?.id ?? null) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  function due(): string | null {
    const d = new Date()
    if (when === 'none') return null
    if (when === 'tomorrow') d.setDate(d.getDate() + 1)
    if (when === 'week') d.setDate(d.getDate() + ((7 - d.getDay() + 4) % 7 || 7)) // next Thursday
    d.setHours(23, 59, 0, 0)
    return d.toISOString()
  }
  async function save() {
    if (!title.trim() || !pid) return
    setBusy(true)
    try {
      const t = await api<Task>(`/api/projects/${pid}/tasks`, { body: { title: title.trim(), assignee_ids: me ? [me.id] : [], due_at: due() } })
      toast(`Added to ${active.find((p) => p.id === pid)?.name || 'the project'}`)
      onAdded(t); onClose()
    } catch (e) { toast((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Sheet open={open} onClose={onClose}>
      <SheetNav title="New task" onCancel={onClose} onDone={save} doneDisabled={busy || !title.trim() || !pid} />
      <div className="sheet-body qa">
        <input className="qa-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What needs doing?" dir="auto" autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter') save() }} />
        <p className="lbl">Project</p>
        <div className="qa-chips">
          {active.map((p) => (
            <button key={p.id} className={`qa-chip ${pid === p.id ? 'on' : ''}`} onClick={() => setPid(p.id)}>
              <ProjectIcon project={p} size={18} />{p.name}
            </button>
          ))}
        </div>
        <p className="lbl">Due</p>
        <div className="seg">
          {(['today', 'tomorrow', 'week', 'none'] as const).map((w) => (
            <button key={w} className={when === w ? 'on' : ''} onClick={() => setWhen(w)}>{w === 'today' ? 'Today' : w === 'tomorrow' ? 'Tomorrow' : w === 'week' ? 'Thursday' : 'No date'}</button>
          ))}
        </div>
        <p className="footnote"><I.clock size={13} /> Due at 11:59 PM, assigned to you. Open the task later to add people, steps or a time.</p>
      </div>
    </Sheet>
  )
}

import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, type ChatSettings, type GroupChat, type ProjectDetail } from '../api'
import { I, ProjectIcon, Spinner } from '../components'
import { useApp } from '../store'

/** Chat info: mute, search, and what Khotta may do in this chat. Anyone in the project can change these. */
export default function ChatInfo() {
  const { id } = useParams()
  const pid = Number(id)
  const nav = useNavigate()
  const { toast } = useApp()
  const [project, setProject] = useState<ProjectDetail | null>(null)
  const [settings, setSettings] = useState<ChatSettings | null>(null)
  const [muted, setMuted] = useState(false)

  useEffect(() => {
    api<ProjectDetail>(`/api/projects/${pid}`).then(setProject).catch((e) => { toast(e.message); nav('/chats') })
    api<GroupChat>(`/api/projects/${pid}/chat`).then((c) => { setSettings(c.settings); setMuted(c.muted) }).catch(() => {})
  }, [pid, toast, nav])

  async function change(body: Partial<ChatSettings>, said?: string) {
    if (!settings) return
    setSettings({ ...settings, ...body })
    try { setSettings(await api<ChatSettings>(`/api/projects/${pid}/chat/settings`, { method: 'PATCH', body })); if (said) toast(said) }
    catch (e) { toast((e as Error).message) }
  }
  async function toggleMute() {
    try { setMuted((await api<{ muted: boolean }>(`/api/projects/${pid}/chat/mute`, { body: { muted: !muted } })).muted); toast(muted ? 'Notifications on' : 'Muted') }
    catch (e) { toast((e as Error).message) }
  }

  if (!project || !settings) return <main className="page"><Spinner /></main>
  const p = project.project
  const off = !settings.khotta

  return (
    <main className="page">
      <div className="top-actions">
        <button className="pill-back" onClick={() => nav(`/chats/${pid}`)}><I.back /><span>Chat</span></button>
      </div>

      <div className="ci-head">
        <ProjectIcon project={p} size={72} className="ci-photo" />
        <h1>{p.name}</h1>
        <p className="s">{project.members.length} {project.members.length === 1 ? 'person' : 'people'}, project chat</p>
      </div>

      <div className="ci-actions">
        <button className="card" disabled aria-label="Find a time, coming soon"><I.clock size={18} />Find a time<small>Soon</small></button>
        <button className="card" onClick={toggleMute} aria-pressed={muted}><I.bell size={18} />{muted ? 'Unmute' : 'Mute'}</button>
        <button className="card" onClick={() => nav(`/chats/${pid}?search=1`)}><I.search size={18} />Search</button>
      </div>

      <section className="section">
        <p className="lbl icon-line" style={{ gap: 8 }}><span className="khotta-mark mini" aria-hidden="true"><i /><i /><i /><b /></span>Khotta in this chat</p>
        <div className="list">
          <label className="row two-line">
            <span className="grow"><span className="t2">Add Khotta to this chat</span><span className="s">Everyone here can see what it says</span></span>
            <input type="checkbox" className="switch" role="switch" checked={settings.khotta}
              onChange={(e) => change({ khotta: e.target.checked }, e.target.checked ? 'Khotta is in the chat' : 'Khotta left the chat')} />
          </label>
          <button className="row" role="radio" aria-checked={settings.mode === 'mention'} disabled={off} onClick={() => change({ mode: 'mention' })}>
            <span className="grow">Speaks when someone types @Khotta</span>
            {settings.mode === 'mention' && <I.check size={16} color="currentColor" />}
          </button>
          <button className="row two-line" role="radio" aria-checked={settings.mode === 'ideas'} disabled={off || !settings.ideas} onClick={() => change({ mode: 'ideas' })}>
            <span className="grow"><span className="t2">Also jumps in with ideas</span><span className="s">When the chat gets stuck on a plan</span></span>
            {settings.mode === 'ideas' && <I.check size={16} color="currentColor" />}
          </button>
        </div>
      </section>

      <section className="section" aria-disabled={off}>
        <p className="lbl">When summoned, it can</p>
        <div className="list" style={off ? { opacity: 0.5 } : undefined}>
          <label className="row">
            <span className="grow">Suggest ideas and next steps</span>
            <input type="checkbox" className="switch" role="switch" checked={settings.ideas} disabled={off}
              onChange={(e) => change({ ideas: e.target.checked, ...(e.target.checked ? {} : { mode: 'mention' }) })} />
          </label>
          <label className="row">
            <span className="grow">Turn a plan into tasks, after asking</span>
            <input type="checkbox" className="switch" role="switch" checked={settings.tasks} disabled={off} onChange={(e) => change({ tasks: e.target.checked })} />
          </label>
          <label className="row">
            <span className="grow">Catch me up on what I missed</span>
            <input type="checkbox" className="switch" role="switch" checked={settings.catchup} disabled={off} onChange={(e) => change({ catchup: e.target.checked })} />
          </label>
        </div>
        <p className="footnote">Khotta only sees this project. Tasks it suggests wait for someone here to add them.</p>
      </section>
    </main>
  )
}

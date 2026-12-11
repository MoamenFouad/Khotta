import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, type Action, type GroupChat as Chat, type GroupMsg, type ProjectDetail } from '../api'
import { Avatar, I, ProjectIcon, Spinner } from '../components'
import { Rich } from '../Rich'
import { useApp } from '../store'
import { timeLabel } from '../util'

const POLL_MS = 4000
const ONLINE_MS = 5 * 60 * 1000

function dayLabel(iso: string) {
  const d = new Date(iso)
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86400000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
}

/** @Khotta and @Name in a message, in the link color. */
function Mentions({ text, names }: { text: string; names: string[] }) {
  const all = ['Khotta', ...names].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const re = new RegExp(`(@(?:${all.join('|')}))`, 'gi')
  return <>{text.split(re).map((part, i) => (i % 2 ? <span key={i} className="at">{part}</span> : part))}</>
}

/** A project's group chat. Khotta answers when someone types @Khotta (or jumps in, if the team allows it). */
export default function GroupChat() {
  const { id } = useParams()
  const pid = Number(id)
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const { me, people, toast, refreshUnread, refreshTeam } = useApp()
  const [chat, setChat] = useState<Chat | null>(null)
  const [project, setProject] = useState<ProjectDetail | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [thinking, setThinking] = useState(false)
  const [q, setQ] = useState('')
  const searching = params.get('search') === '1'
  const firstRead = useRef<number | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const lastCount = useRef(0)

  const load = useCallback(async () => {
    try {
      const c = await api<Chat>(`/api/projects/${pid}/chat`)
      if (firstRead.current === null) firstRead.current = c.last_read
      setChat(c)
      refreshUnread()
    } catch (e) { toast((e as Error).message); nav('/chats') }
  }, [pid, toast, nav, refreshUnread])

  useEffect(() => {
    load()
    api<ProjectDetail>(`/api/projects/${pid}`).then(setProject).catch(() => {})
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') load() }, POLL_MS)
    return () => clearInterval(t)
  }, [load, pid])

  // Scroll to the newest message when new ones arrive (not on every poll).
  useEffect(() => {
    const n = chat?.messages.length || 0
    if (n !== lastCount.current) { endRef.current?.scrollIntoView({ block: 'end' }); lastCount.current = n }
  }, [chat])

  const members = useMemo(() => project?.members || [], [project])
  const names = members.map((m) => m.name.split(' ')[0])
  const name = (uid: number | null) => uid === me?.id ? 'You' : (people[uid || 0]?.name || members.find((m) => m.id === uid)?.name || 'Someone').split(' ')[0]
  const here = members.filter((m) => m.id !== me?.id && (() => { const la = (people[m.id] as { last_active?: string | null } | undefined)?.last_active; return !!la && Date.now() - new Date(la).getTime() < ONLINE_MS })())
  const hereLine = here.length === 0 ? `${members.length} ${members.length === 1 ? 'person' : 'people'}`
    : here.length === 1 ? `${here[0].name.split(' ')[0]} is here` : `${here.slice(0, -1).map((m) => m.name.split(' ')[0]).join(', ')} and ${here[here.length - 1].name.split(' ')[0]} are here`

  // Typing "@" suggests Khotta and the people in the project.
  const mention = /(^|\s)@([\p{L}\d_]*)$/u.exec(text)
  const options = mention ? [{ id: 0, label: 'Khotta' }, ...members.filter((m) => m.id !== me?.id).map((m) => ({ id: m.id, label: m.name.split(' ')[0] }))]
    .filter((o) => o.label.toLowerCase().startsWith(mention[2].toLowerCase())) : []
  const choose = (label: string) => {
    if (!mention) return
    setText(text.slice(0, text.length - mention[2].length - 1) + `@${label} `)
    box.current?.focus()
  }

  async function send(body = text) {
    const v = body.trim()
    if (!v || sending) return
    setSending(true)
    setText('')
    const summoned = /(^|\s)@(khotta|خطة|خطه)\b/i.test(v) && chat?.settings.khotta
    const temp: GroupMsg = { id: -Date.now(), user_id: me?.id ?? null, khotta: false, asked_by: null, body: v, created_at: new Date().toISOString(), actions: [] }
    setChat((c) => c && { ...c, messages: [...c.messages, temp] })
    if (summoned) setThinking(true)
    try {
      const r = await api<{ message: GroupMsg; khotta: GroupMsg | null; khotta_error: string | null }>(`/api/projects/${pid}/chat`, { body: { body: v } })
      setChat((c) => c && { ...c, messages: [...c.messages.filter((m) => m.id !== temp.id && m.id !== r.message.id && m.id !== r.khotta?.id), r.message, ...(r.khotta ? [r.khotta] : [])] })
      if (r.khotta_error) toast(r.khotta_error)
    } catch (e) {
      toast((e as Error).message)
      setChat((c) => c && { ...c, messages: c.messages.filter((m) => m.id !== temp.id) })
      setText(v)
    } finally { setSending(false); setThinking(false) }
  }

  function updateAction(mid: number, a: Action) {
    setChat((c) => c && { ...c, messages: c.messages.map((m) => (m.id === mid ? { ...m, actions: m.actions.map((x) => (x.id === a.id ? a : x)) } : m)) })
  }
  async function decide(mid: number, aid: number, ok: boolean) {
    try {
      const a = await api<Action>(`/api/chat-actions/${aid}/${ok ? 'approve' : 'reject'}`, { method: 'POST' })
      updateAction(mid, a)
      if (a.status === 'failed') toast(a.result)
      if (ok) refreshTeam()
    } catch (e) { toast((e as Error).message) }
  }
  async function approveAll(m: GroupMsg) {
    for (const a of m.actions.filter((x) => x.status === 'pending')) await decide(m.id, a.id, true)
  }

  if (!chat) return <main className="page"><Spinner /></main>
  const shown = q.trim() ? chat.messages.filter((m) => m.body.toLowerCase().includes(q.trim().toLowerCase())) : chat.messages
  const lastKhotta = [...chat.messages].reverse().find((m) => m.khotta)?.id
  const p = project?.project

  return (
    <main className="group-chat">
      <header className="gc-head">
        <button className="round-btn" style={{ width: 32 }} onClick={() => nav('/chats')} aria-label="Back to Chats"><I.back /></button>
        {p ? <ProjectIcon project={p} size={32} /> : <span style={{ width: 32 }} />}
        <Link to={`/chats/${pid}/info`} className="grow gc-title">
          <span className="name one-line">{p?.name || 'Chat'}</span>
          <span className="s one-line">{here.length > 0 && <i className="here-dot" />}{hereLine}</span>
        </Link>
        <Link to={`/chats/${pid}/info`} className="round-btn" aria-label="Chat settings"><I.more /></Link>
      </header>

      {searching && (
        <div className="gc-search">
          <label className="search2"><I.search /><span className="sr">Search this chat</span>
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search this chat" /></label>
          <button className="text-btn" onClick={() => { setQ(''); params.delete('search'); setParams(params, { replace: true }) }}>Done</button>
        </div>
      )}

      <div className="gc-msgs" aria-live="polite">
        {shown.length === 0 && (
          <div className="gc-empty">
            <span className="khotta-mark" aria-hidden="true"><i /><i /><i /><b /></span>
            <p className="t">{q ? 'No messages match' : `This is ${p?.name || 'the project'}’s chat`}</p>
            {!q && <p className="s">Everyone in the project is here. {chat.settings.khotta ? 'Type @Khotta for ideas, a catch-up, or to turn a plan into tasks.' : ''}</p>}
          </div>
        )}
        {shown.map((m, i) => {
          const prev = shown[i - 1]
          const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()
          const firstNew = firstRead.current !== null && m.id > firstRead.current && (!prev || prev.id <= firstRead.current) && m.user_id !== me?.id && !q
          const sameAuthor = prev && !newDay && prev.user_id === m.user_id && prev.khotta === m.khotta
          const mine = !m.khotta && m.user_id === me?.id
          const pending = m.actions.filter((a) => a.status === 'pending')
          return (
            <div key={m.id} style={{ display: 'contents' }}>
              {newDay && <p className="gc-day">{dayLabel(m.created_at)}</p>}
              {firstNew && <p className="gc-new">New messages</p>}
              {m.khotta ? (
                <div className="gc-row k">
                  <span className="khotta-mark tiny" aria-hidden="true"><i /><i /><i /><b /></span>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <p className="gc-who">Khotta{m.asked_by ? `, asked by ${name(m.asked_by)}` : ''}</p>
                    <div className="gc-k-card">
                      <div className="rich" dir="auto"><Rich text={m.body} /></div>
                      {m.actions.length > 0 && (
                        <div className="gc-actions">
                          {m.actions.map((a) => (
                            <div key={a.id} className={`gc-action ${a.status}`}>
                              <span className="txt" dir="auto">{a.summary.split('\n')[0]}</span>
                              {a.summary.includes('\n') && <span className="s" dir="auto">{a.summary.split('\n').slice(1).join(' ')}</span>}
                              {a.status !== 'pending' && <span className={`st ${a.status}`}>{a.status === 'done' ? 'Added' : a.status === 'rejected' ? 'Skipped' : `Couldn’t apply: ${a.result}`}</span>}
                            </div>
                          ))}
                        </div>
                      )}
                      {pending.length > 0 ? (
                        <div className="gc-btns">
                          <button className="btn primary" onClick={() => (pending.length > 1 ? approveAll(m) : decide(m.id, pending[0].id, true))}>
                            {pending.length > 1 ? 'Add all' : 'Add it'}
                          </button>
                          <button className="btn" onClick={() => pending.forEach((a) => decide(m.id, a.id, false))}>Skip</button>
                        </div>
                      ) : m.id === lastKhotta && m.actions.length === 0 && /^\s*1[.)]/m.test(m.body) && (chat.settings.tasks || chat.settings.ideas) && (
                        <div className="gc-btns">
                          {chat.settings.tasks && <button className="btn primary" disabled={sending} onClick={() => send('@Khotta make these into tasks')}>Make these tasks</button>}
                          {chat.settings.ideas && <button className="btn" disabled={sending} onClick={() => send('@Khotta more ideas')}>More ideas</button>}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : mine ? (
                <div className="gc-row me"><p className="gc-bubble me" dir="auto"><Mentions text={m.body} names={names} /></p></div>
              ) : (
                <div className="gc-row">
                  {sameAuthor ? <span style={{ width: 28, flex: 'none' }} /> : <Avatar id={m.user_id} name={name(m.user_id)} size={28} />}
                  <div style={{ minWidth: 0 }}>
                    {!sameAuthor && <p className="gc-who">{name(m.user_id)}</p>}
                    <p className="gc-bubble" dir="auto"><Mentions text={m.body} names={names} /></p>
                  </div>
                </div>
              )}
              {(!shown[i + 1] || new Date(shown[i + 1].created_at).getTime() - new Date(m.created_at).getTime() > 10 * 60 * 1000) && (
                <p className={`gc-time ${mine ? 'me' : ''}`}>{timeLabel(new Date(m.created_at))}</p>
              )}
            </div>
          )
        })}
        {thinking && (
          <div className="gc-row k">
            <span className="khotta-mark tiny" aria-hidden="true"><i /><i /><i /><b /></span>
            <div className="bubble assistant typing-dots" aria-label="Khotta is thinking"><span /><span /><span /></div>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <div className="gc-compose">
        {options.length > 0 && (
          <div className="gc-mentions" role="listbox" aria-label="Mention">
            {options.map((o) => (
              <button key={o.id} role="option" aria-selected="false" onMouseDown={(e) => e.preventDefault()} onClick={() => choose(o.label)}>
                {o.id === 0 ? <span className="khotta-mark tiny" aria-hidden="true"><i /><i /><i /><b /></span> : <Avatar id={o.id} name={o.label} size={24} />}
                {o.label}
              </button>
            ))}
          </div>
        )}
        <form className="type-row2" onSubmit={(e) => { e.preventDefault(); send() }}>
          <textarea ref={box} value={text} onChange={(e) => setText(e.target.value)} dir="auto" aria-label="Message"
            rows={Math.min(5, Math.max(1, Math.ceil(text.length / 30), text.split('\n').length))}
            placeholder={chat.settings.khotta ? 'Message, or @Khotta for ideas' : 'Message'}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); send() } }} />
          {text.trim() && (
            <button className="sq-btn pri" disabled={sending} aria-label="Send">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V6M7 11l5-5 5 5" /></svg>
            </button>
          )}
        </form>
      </div>
    </main>
  )
}

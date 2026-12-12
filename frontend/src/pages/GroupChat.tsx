import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, type Action, type ChatMedia, type GroupChat as Chat, type GroupMsg, type ProjectDetail } from '../api'
import { Avatar, I, ProjectIcon, Sheet, Spinner, shrinkPhoto } from '../components'
import { isLive, onLive, sendTyping } from '../realtime'
import { Rich } from '../Rich'
import { useApp } from '../store'
import { useRecorder } from '../useRecorder'
import { timeLabel } from '../util'

const POLL_MS = 4000          // without the live connection
const POLL_LIVE_MS = 30000    // with it, a slow safety net
const ONLINE_MS = 5 * 60 * 1000
const TYPING_MS = 4500
const STUDY_EXT = /\.(pdf|pptx|docx|txt|md)$/i

type Sent = { message: GroupMsg; khotta: GroupMsg | null; khotta_error: string | null }
type Pending = { file: Blob; name: string; kind: 'photo' | 'file'; preview: string | null }

function dayLabel(iso: string) {
  const d = new Date(iso)
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86400000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
}

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`
const sizeLabel = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`)

/** @Khotta and @Name in a message, in the link color. */
function Mentions({ text, names }: { text: string; names: string[] }) {
  const all = ['Khotta', ...names].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const re = new RegExp(`(@(?:${all.join('|')}))`, 'gi')
  return <>{text.split(re).map((part, i) => (i % 2 ? <span key={i} className="at">{part}</span> : part))}</>
}

/** A voice note: play, a waveform that fills as it plays, the length, and what it says. */
function Voice({ m, mine }: { m: GroupMsg; mine: boolean }) {
  const media = m.media as ChatMedia
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [pos, setPos] = useState(0)
  const [dur, setDur] = useState(media.duration || 0)
  const [showText, setShowText] = useState(false)
  const bars = useMemo(() => {
    let h = m.id * 9301 + 49297
    return Array.from({ length: 28 }, () => { h = (h * 9301 + 49297) % 233280; return 0.25 + (h / 233280) * 0.75 })
  }, [m.id])
  const toggle = () => {
    const a = audio.current
    if (!a) return
    if (a.paused) { document.querySelectorAll('audio').forEach((x) => x !== a && x.pause()); a.play().catch(() => {}) } else a.pause()
  }
  const done = dur ? pos / dur : 0
  return (
    <div className={`gc-voice ${mine ? 'me' : ''}`}>
      <audio ref={audio} src={media.url} preload="metadata"
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => { setPlaying(false); setPos(0) }}
        onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => { const d = e.currentTarget.duration; if (Number.isFinite(d) && d > 0) setDur(d) }} />
      <div className="gc-voice-row">
        <button className="gc-play" onClick={toggle} aria-label={playing ? 'Pause' : 'Play voice note'}>{playing ? <I.pause /> : <I.play />}</button>
        <span className="gc-wave" aria-hidden="true"
          onClick={(e) => { const a = audio.current; if (!a || !dur) return; const r = e.currentTarget.getBoundingClientRect(); a.currentTime = ((e.clientX - r.left) / r.width) * dur }}>
          {bars.map((h, i) => <i key={i} style={{ height: `${Math.round(h * 100)}%` }} className={i / bars.length < done ? 'on' : ''} />)}
        </span>
        <span className="gc-dur">{clock(playing || pos ? pos : dur)}</span>
      </div>
      {m.transcript ? (
        <button className="gc-tx-toggle" onClick={() => setShowText(!showText)}>{showText ? 'Hide text' : 'Show text'}</button>
      ) : null}
      {showText && m.transcript && <p className="gc-tx" dir="auto">{m.transcript}</p>}
    </div>
  )
}

/** A project's group chat: text, voice notes, photos, files, replies and reactions. Khotta joins when summoned. */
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
  const [replyTo, setReplyTo] = useState<GroupMsg | null>(null)
  const [menu, setMenu] = useState<GroupMsg | null>(null)
  const [viewer, setViewer] = useState<string | null>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [attachOpen, setAttachOpen] = useState(false)
  const [typing, setTyping] = useState<Record<number, number>>({})
  const [flash, setFlash] = useState<number | null>(null)
  const searching = params.get('search') === '1'
  const firstRead = useRef<number | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const photoInput = useRef<HTMLInputElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const lastCount = useRef(0)
  const press = useRef(0)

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
    let t = 0
    const loop = () => {
      t = window.setTimeout(() => { if (document.visibilityState === 'visible') load(); loop() }, isLive() ? POLL_LIVE_MS : POLL_MS)
    }
    loop()
    const off = onLive((e) => {
      if (e.type === 'chat' && e.project_id === pid) load()
      if (e.type === 'typing' && e.project_id === pid) setTyping((x) => ({ ...x, [e.user_id]: Date.now() }))
    })
    return () => { clearTimeout(t); off() }
  }, [load, pid])

  // Typing dots fade out on their own.
  useEffect(() => {
    if (!Object.keys(typing).length) return
    const t = window.setTimeout(() => setTyping((x) => Object.fromEntries(Object.entries(x).filter(([, at]) => Date.now() - at < TYPING_MS))), 1000)
    return () => clearTimeout(t)
  }, [typing])

  // Scroll to the newest message when new ones arrive (not on every poll).
  useEffect(() => {
    const n = chat?.messages.length || 0
    if (n !== lastCount.current) { endRef.current?.scrollIntoView({ block: 'end' }); lastCount.current = n }
  }, [chat])

  const members = useMemo(() => project?.members || [], [project])
  const names = members.map((m) => m.name.split(' ')[0])
  const name = (uid: number | null) => uid === null ? 'Khotta' : uid === me?.id ? 'You' : (people[uid || 0]?.name || members.find((m) => m.id === uid)?.name || 'Someone').split(' ')[0]
  const here = members.filter((m) => m.id !== me?.id && (() => { const la = (people[m.id] as { last_active?: string | null } | undefined)?.last_active; return !!la && Date.now() - new Date(la).getTime() < ONLINE_MS })())
  const typers = Object.entries(typing).filter(([, at]) => Date.now() - at < TYPING_MS).map(([u]) => name(Number(u)))
  const hereLine = typers.length ? `${typers.join(' and ')} ${typers.length > 1 ? 'are' : 'is'} typing…`
    : here.length === 0 ? `${members.length} ${members.length === 1 ? 'person' : 'people'}`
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

  function addSent(r: Sent, tempId?: number) {
    setChat((c) => c && { ...c, messages: [...c.messages.filter((m) => m.id !== tempId && m.id !== r.message.id && m.id !== r.khotta?.id), r.message, ...(r.khotta ? [r.khotta] : [])] })
    if (r.khotta_error) toast(r.khotta_error)
  }

  async function send(body = text) {
    if (pending) return sendPending()
    const v = body.trim()
    if (!v || sending) return
    setSending(true)
    setText('')
    const reply = replyTo
    setReplyTo(null)
    const summoned = /(^|\s)@(khotta|خطة|خطه)\b/i.test(v) && chat?.settings.khotta
    const temp: GroupMsg = { id: -Date.now(), user_id: me?.id ?? null, khotta: false, asked_by: null, kind: 'text', body: v, deleted: false, transcript: null, media: null,
      reply: reply ? { id: reply.id, user_id: reply.user_id, kind: reply.kind, text: reply.body } : null, reactions: [], created_at: new Date().toISOString(), actions: [] }
    setChat((c) => c && { ...c, messages: [...c.messages, temp] })
    if (summoned) setThinking(true)
    try {
      addSent(await api<Sent>(`/api/projects/${pid}/chat`, { body: { body: v, reply_to: reply?.id ?? null } }), temp.id)
    } catch (e) {
      toast((e as Error).message)
      setChat((c) => c && { ...c, messages: c.messages.filter((m) => m.id !== temp.id) })
      setText(v)
      setReplyTo(reply)
    } finally { setSending(false); setThinking(false) }
  }

  async function upload(kind: 'voice' | 'photo' | 'file', file: Blob, filename: string, extra: Record<string, string> = {}) {
    setSending(true)
    const form = new FormData()
    form.append('file', file, filename)
    form.append('kind', kind)
    if (replyTo) form.append('reply_to', String(replyTo.id))
    Object.entries(extra).forEach(([k, v]) => form.append(k, v))
    try {
      addSent(await api<Sent>(`/api/projects/${pid}/chat/media`, { form }))
      setReplyTo(null)
      return true
    } catch (e) { toast((e as Error).message); return false } finally { setSending(false) }
  }

  async function sendPending() {
    if (!pending || sending) return
    const ok = await upload(pending.kind, pending.file, pending.name, text.trim() ? { caption: text.trim() } : {})
    if (ok) { if (pending.preview) URL.revokeObjectURL(pending.preview); setPending(null); setText('') }
  }

  async function pick(kind: 'photo' | 'file', f: File | undefined) {
    setAttachOpen(false)
    if (!f) return
    if (kind === 'photo') {
      const small = await shrinkPhoto(f)
      setPending({ file: small, name: small === f ? f.name : 'photo.jpg', kind, preview: URL.createObjectURL(small) })
    } else {
      if (f.size > 15e6) { toast('That file is over 15 MB. Send a smaller one.'); return }
      setPending({ file: f, name: f.name, kind, preview: null })
    }
    box.current?.focus()
  }

  // Voice notes: tap the mic, talk, tap send. Khotta writes them out so they can become tasks.
  const voiceSecs = useRef(0)
  const rec = useRecorder((blob, ext) => { upload('voice', blob, `voice.${ext}`, { duration: String(voiceSecs.current) }) })
  voiceSecs.current = rec.seconds
  useEffect(() => { if (rec.error) toast(rec.error) }, [rec.error, toast])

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

  const replace = (m: GroupMsg) => setChat((c) => c && { ...c, messages: c.messages.map((x) => (x.id === m.id ? m : x)) })
  async function react(m: GroupMsg, emoji: string) {
    setMenu(null)
    const mine = m.reactions.find((r) => r.user_ids.includes(me?.id || 0))?.emoji
    try { replace(await api<GroupMsg>(`/api/projects/${pid}/chat/messages/${m.id}/react`, { body: { emoji: mine === emoji ? null : emoji } })) }
    catch (e) { toast((e as Error).message) }
  }
  async function unsend(m: GroupMsg) {
    setMenu(null)
    try { replace(await api<GroupMsg>(`/api/projects/${pid}/chat/messages/${m.id}`, { method: 'DELETE' })) }
    catch (e) { toast((e as Error).message) }
  }
  async function toTasks(m: GroupMsg) {
    setMenu(null)
    setThinking(true)
    try {
      const r = await api<{ khotta: GroupMsg }>(`/api/projects/${pid}/chat/messages/${m.id}/tasks`, { method: 'POST' })
      setChat((c) => c && { ...c, messages: [...c.messages.filter((x) => x.id !== r.khotta.id), r.khotta] })
    } catch (e) { toast((e as Error).message) } finally { setThinking(false) }
  }
  async function toStudy(m: GroupMsg) {
    setMenu(null)
    try {
      await api(`/api/projects/${pid}/study/materials/from-chat/${m.id}`, { method: 'POST' })
      toast('Added to study material')
    } catch (e) { toast((e as Error).message) }
  }
  function jump(mid: number) {
    const el = document.getElementById(`m-${mid}`)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setFlash(mid)
    window.setTimeout(() => setFlash(null), 1200)
  }
  // Press and hold a message (or right-click) for reactions and actions.
  const hold = (m: GroupMsg) => ({
    onPointerDown: (e: React.PointerEvent) => { if (e.button !== 0 || m.deleted) return; press.current = window.setTimeout(() => setMenu(m), 450) },
    onPointerUp: () => clearTimeout(press.current),
    onPointerLeave: () => clearTimeout(press.current),
    onPointerMove: (e: React.PointerEvent) => { if (Math.abs(e.movementY) > 4) clearTimeout(press.current) },
    onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); if (!m.deleted) setMenu(m) },
  })

  if (!chat) return <main className="page"><Spinner /></main>
  const needle = q.trim().toLowerCase()
  const shown = needle ? chat.messages.filter((m) => `${m.body} ${m.transcript || ''}`.toLowerCase().includes(needle)) : chat.messages
  const lastKhotta = [...chat.messages].reverse().find((m) => m.khotta)?.id
  const p = project?.project
  const canTasks = chat.settings.khotta && chat.settings.tasks
  const tasksable = (m: GroupMsg) => canTasks && !m.khotta && !m.deleted && ((m.kind === 'voice' && !!m.transcript) || (m.kind === 'text' && m.body.length >= 60))

  // A plain function, not a component: a component defined here would remount (and stop audio) on every render.
  function body(m: GroupMsg, mine: boolean) {
    const myReact = m.reactions.find((r) => r.user_ids.includes(me?.id || 0))?.emoji
    return (
      <>
        <div className={`gc-bubble ${mine ? 'me' : ''} ${m.kind !== 'text' && !m.deleted ? `k-${m.kind}` : ''} ${m.deleted ? 'gone' : ''} ${flash === m.id ? 'flash' : ''}`} dir="auto" {...hold(m)}>
          {m.reply && (
            <button className="gc-quote" onClick={() => jump(m.reply!.id)}>
              <b>{name(m.reply.user_id)}</b><span className="one-line">{m.reply.text}</span>
            </button>
          )}
          {m.deleted ? <span>Message deleted</span>
            : m.kind === 'voice' && m.media ? <Voice m={m} mine={mine} />
              : m.kind === 'photo' && m.media ? (
                <>
                  <button className="gc-photo" onClick={() => setViewer(m.media!.url)} aria-label="Open photo"
                    style={{ aspectRatio: m.media.width && m.media.height ? `${m.media.width} / ${m.media.height}` : '4 / 3' }}>
                    <img src={m.media.url} alt={m.body || 'Photo'} loading="lazy" />
                  </button>
                  {m.body && <span className="gc-caption"><Mentions text={m.body} names={names} /></span>}
                </>
              ) : m.kind === 'file' && m.media ? (
                <a className="gc-file" href={m.media.url} target="_blank" rel="noreferrer">
                  <span className="ic"><I.doc /></span>
                  <span className="grow" style={{ minWidth: 0 }}><span className="one-line nm">{m.media.filename}</span><span className="sz">{sizeLabel(m.media.size)}</span></span>
                </a>
              ) : <Mentions text={m.body} names={names} />}
        </div>
        {m.reactions.length > 0 && (
          <div className={`gc-reacts ${mine ? 'me' : ''}`}>
            {m.reactions.map((r) => (
              <button key={r.emoji} className={r.emoji === myReact ? 'mine' : ''} onClick={() => react(m, r.emoji)}
                aria-label={`${r.emoji} from ${r.user_ids.map((u) => name(u)).join(', ')}`}>
                {r.emoji}{r.user_ids.length > 1 && <span>{r.user_ids.length}</span>}
              </button>
            ))}
          </div>
        )}
        {tasksable(m) && m.kind === 'voice' && (
          <button className={`gc-mk ${mine ? 'me' : ''}`} onClick={() => toTasks(m)} disabled={thinking}>Make tasks from this</button>
        )}
      </>
    )
  }

  return (
    <main className="group-chat">
      <header className="gc-head">
        <button className="round-btn" style={{ width: 32 }} onClick={() => nav('/chats')} aria-label="Back to Chats"><I.back /></button>
        {p ? <ProjectIcon project={p} size={32} /> : <span style={{ width: 32 }} />}
        <Link to={`/chats/${pid}/info`} className="grow gc-title">
          <span className="name one-line">{p?.name || 'Chat'}</span>
          <span className={`s one-line ${typers.length ? 'typing' : ''}`}>{(here.length > 0 || typers.length > 0) && <i className="here-dot" />}{hereLine}</span>
        </Link>
        <Link to={`/projects/${pid}/study`} className="round-btn" aria-label="Study"><I.book /></Link>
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
            {!q && <p className="s">Everyone in the project is here. {chat.settings.khotta ? 'Send a voice note and Khotta can turn it into tasks, or type @Khotta for ideas and catch-ups.' : ''}</p>}
          </div>
        )}
        {shown.map((m, i) => {
          const prev = shown[i - 1]
          const newDay = !prev || new Date(prev.created_at).toDateString() !== new Date(m.created_at).toDateString()
          const firstNew = firstRead.current !== null && m.id > firstRead.current && (!prev || prev.id <= firstRead.current) && m.user_id !== me?.id && !q
          const sameAuthor = prev && !newDay && prev.user_id === m.user_id && prev.khotta === m.khotta
          const mine = !m.khotta && m.user_id === me?.id
          const pendingActs = m.actions.filter((a) => a.status === 'pending')
          return (
            <div key={m.id} id={`m-${m.id}`} style={{ display: 'contents' }}>
              {newDay && <p className="gc-day">{dayLabel(m.created_at)}</p>}
              {firstNew && <p className="gc-new">New messages</p>}
              {m.khotta ? (
                <div className="gc-row k">
                  <span className="khotta-mark tiny" aria-hidden="true"><i /><i /><i /><b /></span>
                  <div className="grow" style={{ minWidth: 0 }}>
                    <p className="gc-who">Khotta{m.asked_by ? `, asked by ${name(m.asked_by)}` : ''}</p>
                    <div className="gc-k-card" {...hold(m)}>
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
                      {pendingActs.length > 0 ? (
                        <div className="gc-btns">
                          <button className="btn primary" onClick={() => (pendingActs.length > 1 ? approveAll(m) : decide(m.id, pendingActs[0].id, true))}>
                            {pendingActs.length > 1 ? 'Add all' : 'Add it'}
                          </button>
                          <button className="btn" onClick={() => pendingActs.forEach((a) => decide(m.id, a.id, false))}>Skip</button>
                        </div>
                      ) : m.id === lastKhotta && m.actions.length === 0 && /^\s*1[.)]/m.test(m.body) && (chat.settings.tasks || chat.settings.ideas) && (
                        <div className="gc-btns">
                          {chat.settings.tasks && <button className="btn primary" disabled={sending} onClick={() => send('@Khotta make these into tasks')}>Make these tasks</button>}
                          {chat.settings.ideas && <button className="btn" disabled={sending} onClick={() => send('@Khotta more ideas')}>More ideas</button>}
                        </div>
                      )}
                    </div>
                    {m.reactions.length > 0 && (
                      <div className="gc-reacts">
                        {m.reactions.map((r) => <button key={r.emoji} onClick={() => react(m, r.emoji)}>{r.emoji}{r.user_ids.length > 1 && <span>{r.user_ids.length}</span>}</button>)}
                      </div>
                    )}
                  </div>
                </div>
              ) : mine ? (
                <div className="gc-row me"><div className="gc-col me">{body(m, true)}</div></div>
              ) : (
                <div className="gc-row">
                  {sameAuthor ? <span style={{ width: 28, flex: 'none' }} /> : <Avatar id={m.user_id} name={name(m.user_id)} size={28} />}
                  <div className="gc-col">
                    {!sameAuthor && <p className="gc-who">{name(m.user_id)}</p>}
                    {body(m, false)}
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
        <div ref={endRef} className="gc-end" />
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
        {(replyTo || pending) && (
          <div className="gc-pre">
            {pending?.preview && <img src={pending.preview} alt="" />}
            {pending && !pending.preview && <span className="ic"><I.doc /></span>}
            <div className="grow" style={{ minWidth: 0 }}>
              {replyTo && <><b>Replying to {name(replyTo.user_id)}</b><span className="one-line">{replyTo.kind === 'voice' ? 'Voice note' : replyTo.kind === 'photo' ? `Photo${replyTo.body ? `: ${replyTo.body}` : ''}` : replyTo.body}</span></>}
              {pending && <><b>{pending.kind === 'photo' ? 'Photo' : 'File'}</b><span className="one-line">{pending.kind === 'photo' ? 'Add a caption, or send' : pending.name}</span></>}
            </div>
            <button className="round-btn" aria-label="Cancel" onClick={() => { setReplyTo(null); if (pending?.preview) URL.revokeObjectURL(pending.preview); setPending(null) }}><I.close size={14} /></button>
          </div>
        )}
        {attachOpen && (
          <div className="gc-attach" role="menu">
            <button role="menuitem" onClick={() => photoInput.current?.click()}><I.camera /> Photo</button>
            <button role="menuitem" onClick={() => fileInput.current?.click()}><I.doc size={18} /> File</button>
          </div>
        )}
        <input ref={photoInput} type="file" accept="image/*" hidden onChange={(e) => { pick('photo', e.target.files?.[0]); e.target.value = '' }} />
        <input ref={fileInput} type="file" hidden onChange={(e) => { pick('file', e.target.files?.[0]); e.target.value = '' }} />

        {rec.recording ? (
          <div className="gc-rec" role="group" aria-label="Recording a voice note">
            <button className="sq-btn" onClick={rec.cancel} aria-label="Delete recording"><I.trash /></button>
            <div className="gc-rec-mid">
              <i className="rec-dot" aria-hidden="true" />
              <span className="gc-dur">{clock(rec.seconds)}</span>
              <span className="gc-level" aria-hidden="true"><b style={{ transform: `scaleX(${0.08 + rec.level * 0.92})` }} /></span>
            </div>
            <button className="sq-btn pri" onClick={rec.stop} aria-label="Send voice note">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V6M7 11l5-5 5 5" /></svg>
            </button>
          </div>
        ) : (
          <form className="type-row2" onSubmit={(e) => { e.preventDefault(); send() }}>
            <button type="button" className="sq-btn" aria-label="Attach a photo or file" aria-expanded={attachOpen} onClick={() => setAttachOpen(!attachOpen)}><I.clip /></button>
            <textarea ref={box} value={text} dir="auto" aria-label="Message"
              onChange={(e) => { setText(e.target.value); if (e.target.value) sendTyping(pid) }}
              rows={Math.min(5, Math.max(1, Math.ceil(text.length / 30), text.split('\n').length))}
              placeholder={pending ? 'Caption' : chat.settings.khotta ? 'Message, or @Khotta' : 'Message'}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); send() } }} />
            {text.trim() || pending ? (
              <button className="sq-btn pri" disabled={sending} aria-label="Send">
                {sending ? <span className="spin-dot" /> : <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V6M7 11l5-5 5 5" /></svg>}
              </button>
            ) : (
              <button type="button" className="sq-btn pri" disabled={sending} aria-label="Record a voice note" onClick={() => { setAttachOpen(false); rec.start() }}>
                {sending ? <span className="spin-dot" /> : <I.micLine size={22} />}
              </button>
            )}
          </form>
        )}
      </div>

      <Sheet open={!!menu} onClose={() => setMenu(null)}>
        {menu && (
          <div className="gc-menu">
            <div className="gc-emojis" role="group" aria-label="React">
              {chat.reactions.map((e) => {
                const on = menu.reactions.find((r) => r.emoji === e)?.user_ids.includes(me?.id || 0)
                return <button key={e} className={on ? 'on' : ''} onClick={() => react(menu, e)} aria-label={`React ${e}`}>{e}</button>
              })}
            </div>
            <div className="list">
              <button className="row" onClick={() => { setReplyTo(menu); setMenu(null); box.current?.focus() }}><I.reply /><span className="t">Reply</span></button>
              {(menu.body || menu.transcript) && (
                <button className="row" onClick={() => { navigator.clipboard?.writeText(menu.kind === 'voice' ? menu.transcript || '' : menu.body); setMenu(null); toast('Copied') }}>
                  <I.copy /><span className="t">{menu.kind === 'voice' ? 'Copy the text' : 'Copy'}</span>
                </button>
              )}
              {tasksable(menu) && <button className="row" onClick={() => toTasks(menu)}><I.check size={18} /><span className="t">Make tasks from this</span></button>}
              {menu.kind === 'file' && menu.media && STUDY_EXT.test(menu.media.filename) && (
                <button className="row" onClick={() => toStudy(menu)}><I.book size={18} /><span className="t">Add to study material</span></button>
              )}
              {menu.user_id === me?.id && !menu.khotta && (
                <button className="row danger" onClick={() => unsend(menu)}><I.trash size={18} /><span className="t">Delete for everyone</span></button>
              )}
            </div>
            <button className="btn" style={{ width: '100%' }} onClick={() => setMenu(null)}>Cancel</button>
          </div>
        )}
      </Sheet>

      {viewer && (
        <div className="gc-viewer" role="dialog" aria-label="Photo" onClick={() => setViewer(null)}>
          <img src={viewer} alt="" />
          <button className="round-btn" aria-label="Close photo"><I.close /></button>
        </div>
      )}
    </main>
  )
}

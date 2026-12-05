import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, type Action, type ChatMsg } from '../api'
import { I } from '../components'
import { useApp } from '../store'
import { useRecorder } from '../useRecorder'

const QUICK = ['Who’s free tomorrow?', 'What’s late?', 'Plan my week', 'Rebalance our tasks']

function fmt(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const BARS = 15

export default function Assistant() {
  const { toast, me, refreshTeam, refreshUnread } = useApp()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const [msgs, setMsgs] = useState<ChatMsg[]>([])
  const [busy, setBusy] = useState(false)
  const [typing, setTyping] = useState(false)
  const [text, setText] = useState('')
  const [levels, setLevels] = useState<number[]>(Array(BARS).fill(0.1))
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    api<ChatMsg[]>('/api/ai/messages').then(setMsgs).catch((e) => toast(e.message))
  }, [toast])
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [msgs, busy])

  const afterReply = useCallback((r: { user: ChatMsg; assistant: ChatMsg }) => {
    setMsgs((m) => [...m, r.user, r.assistant])
    if (r.assistant.actions.some((a) => a.status === 'done')) { refreshTeam(); refreshUnread() }
  }, [refreshTeam, refreshUnread])

  const sendVoice = useCallback(async (blob: Blob, ext: string) => {
    if (blob.size < 800) { toast('That was too short. Tap the mic and keep talking.'); return }
    setBusy(true)
    const form = new FormData()
    form.append('audio', blob, `voice.${ext}`)
    try { afterReply(await api('/api/ai/voice', { form })) } catch (e) { toast((e as Error).message) }
    setBusy(false)
  }, [afterReply, toast])

  const rec = useRecorder(sendVoice)
  useEffect(() => { if (rec.error) toast(rec.error) }, [rec.error, toast])
  useEffect(() => {
    if (!rec.recording) { setLevels(Array(BARS).fill(0.1)); return }
    setLevels((l) => [...l.slice(1), Math.max(0.1, rec.level)])
  }, [rec.level, rec.recording])

  const sendText = useCallback(async (value: string) => {
    const v = value.trim()
    if (!v) return
    setText('')
    setBusy(true)
    try { afterReply(await api('/api/ai/chat', { body: { text: v } })) } catch (e) { toast((e as Error).message); setText(v) }
    setBusy(false)
  }, [afterReply, toast])

  // /assistant?q=... sends a prompt from another screen (for example Team's rebalance card).
  useEffect(() => {
    const q = params.get('q')
    if (!q) return
    setParams({}, { replace: true })
    sendText(q)
  }, [params, setParams, sendText])

  function updateAction(msgId: number, a: Partial<Action> & { id: number }) {
    setMsgs((list) => list.map((m) => m.id !== msgId ? m : { ...m, actions: m.actions.map((x) => x.id === a.id ? { ...x, ...a } : x) }))
  }

  async function decide(msgId: number, actionId: number, ok: boolean) {
    try {
      const r = await api<Action>(`/api/ai/actions/${actionId}/${ok ? 'approve' : 'reject'}`, { method: 'POST' })
      updateAction(msgId, r)
      if (ok) { refreshTeam(); refreshUnread() }
      if (r.status === 'failed') toast(r.result)
    } catch (e) { toast((e as Error).message) }
  }

  async function approveAll(msgId: number) {
    try {
      const rs = await api<Action[]>(`/api/ai/messages/${msgId}/approve-all`, { method: 'POST' })
      rs.forEach((r) => updateAction(msgId, r))
      refreshTeam(); refreshUnread()
      const failed = rs.filter((r) => r.status === 'failed').length
      toast(failed ? `${failed} change${failed === 1 ? '' : 's'} couldn’t be applied` : 'All applied')
    } catch (e) { toast((e as Error).message) }
  }

  async function clear() {
    if (!confirm('Clear this conversation? Your tasks stay as they are.')) return
    await api('/api/ai/messages', { method: 'DELETE' }).catch(() => {})
    setMsgs([])
  }

  const time = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit' })

  return (
    <main className="chat-page">
      <header className="chat-head">
        <button className="round-btn gray" onClick={() => nav(-1)} aria-label="Back"><I.back /></button>
        <div className="who">
          <span className="face"><I.sparkle size={20} /></span>
          <h1>Assistant</h1>
        </div>
        <button className="round-btn gray" onClick={clear} aria-label="Clear chat" disabled={!msgs.length}><I.trash /></button>
      </header>

      <div className="quick">
        {QUICK.map((q) => <button key={q} onClick={() => sendText(q)} disabled={busy}>{q}</button>)}
      </div>

      {msgs.length === 0 && !busy && (
        <div className="intro">
          <p>Tap the mic and talk in Arabic, English or both: what projects you have, when they’re due, who’s free. The assistant splits the work and suggests a plan.</p>
          {!me?.ai_auto_approve && <p className="hint">Every change it suggests waits for your approval. You can let it apply changes right away in Settings.</p>}
        </div>
      )}

      <div className="msgs" aria-live="polite">
        {msgs.map((m, i) => {
          const showTime = i === 0 || new Date(m.created_at).getTime() - new Date(msgs[i - 1].created_at).getTime() > 30 * 60 * 1000
          const pending = m.actions.filter((a) => a.status === 'pending')
          return (
            <div key={m.id} style={{ display: 'contents' }}>
              {showTime && <p className="msg-time">{time(m.created_at)}</p>}
              <p className={`bubble ${m.role}`} dir="auto">{m.content}</p>
              {m.role === 'user' && m.via_voice && <span className="bubble-meta">Voice</span>}
              {m.actions.length > 0 && (
                <div className="plan-card">
                  <p className="head">{m.actions.length === 1 ? 'Suggested change' : `${m.actions.length} suggested changes`}</p>
                  {m.actions.map((a) => (
                    <div key={a.id} className={`plan-item ${a.status}`}>
                      <p className="txt" dir="auto">{a.summary}</p>
                      {a.status === 'pending' ? (
                        <div className="plan-btns">
                          <button className="btn primary small" onClick={() => decide(m.id, a.id, true)}>Approve</button>
                          <button className="btn small" onClick={() => decide(m.id, a.id, false)}>Skip</button>
                        </div>
                      ) : (
                        <p className="st">{a.status === 'done' ? 'Applied' : a.status === 'rejected' ? 'Skipped' : `Couldn’t apply: ${a.result}`}</p>
                      )}
                    </div>
                  ))}
                  {pending.length > 1 && <div className="foot"><button className="btn primary wide" onClick={() => approveAll(m.id)}>Approve All</button></div>}
                </div>
              )}
            </div>
          )
        })}
        {busy && <div className="bubble assistant typing-dots" aria-label="Thinking"><span /><span /><span /></div>}
        <div ref={endRef} />
      </div>

      <div className="composer">
        {typing ? (
          <form className="type-row" onSubmit={(e) => { e.preventDefault(); sendText(text) }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Message" dir="auto" autoFocus disabled={busy} />
            <button className="round-btn filled" style={{ width: 40, height: 40 }} disabled={busy || !text.trim()} aria-label="Send">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V6M7 11l5-5 5 5" /></svg>
            </button>
            <button type="button" className="round-btn gray" style={{ width: 40, height: 40 }} aria-label="Back to the mic" onClick={() => setTyping(false)}><I.mic size={20} /></button>
          </form>
        ) : rec.recording ? (
          <>
            <div className="tags-line"><span>Arabic or English</span><span style={{ color: '#6C6C70' }}>{me?.ai_auto_approve ? 'Applies right away' : 'Asks before changing'}</span></div>
            <div className="wave" aria-hidden="true">{levels.map((l, i) => <i key={i} style={{ height: `${Math.round(6 + l * 34)}px` }} />)}</div>
            <div className="composer-row">
              <button className="btn small" onClick={rec.cancel}>Cancel</button>
              <button className="stop-btn" onClick={rec.stop} aria-label="Stop and send"><i /></button>
              <span className="rec-clock" aria-live="off">{fmt(rec.seconds)}</span>
            </div>
          </>
        ) : (
          <>
            <div className="composer-row">
              <span />
              <button className="big-mic" onClick={rec.start} disabled={busy} aria-label="Start talking"><I.mic size={32} /></button>
              <button className="text-btn" onClick={() => setTyping(true)}>Type</button>
            </div>
            <p className="caption">{busy ? 'Thinking…' : 'Tap and talk'}</p>
          </>
        )}
      </div>
    </main>
  )
}

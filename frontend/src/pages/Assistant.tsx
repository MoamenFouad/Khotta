import { useCallback, useEffect, useRef, useState } from 'react'
import { api, type Action, type ChatMsg } from '../api'
import { useApp } from '../store'
import { useRecorder } from '../useRecorder'

const EXAMPLES = [
  'Guest Housing is due next Thursday, split it between the three of us',
  'Who has the most on their plate this week?',
  'I finished the ERD, move it to review',
  'Push the UI task to Saturday',
]

function fmt(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export default function Assistant() {
  const { toast, me, refreshTeam, refreshUnread } = useApp()
  const [msgs, setMsgs] = useState<ChatMsg[]>([])
  const [busy, setBusy] = useState(false)
  const [typing, setTyping] = useState(false)
  const [text, setText] = useState('')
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

  async function sendText(value: string) {
    const v = value.trim()
    if (!v) return
    setText('')
    setBusy(true)
    try { afterReply(await api('/api/ai/chat', { body: { text: v } })) } catch (e) { toast((e as Error).message); setText(v) }
    setBusy(false)
  }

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

  const ring = 1 + rec.level * 0.6

  return (
    <main className="page assistant">
      <header className="page-head row">
        <h1>Assistant</h1>
        {msgs.length > 0 && <button className="link-btn" onClick={clear}>Clear chat</button>}
      </header>

      <div className="chat" aria-live="polite">
        {msgs.length === 0 && !busy && (
          <div className="chat-intro">
            <p>Tap the mic and talk in Arabic, English or both: what projects you have, when they’re due, who’s free. The assistant splits the work and suggests a plan.</p>
            <ul className="examples">
              {EXAMPLES.map((e) => <li key={e}><button onClick={() => sendText(e)}>“{e}”</button></li>)}
            </ul>
            {!me?.ai_auto_approve && <p className="hint">Every change it suggests waits for your approval. You can let it apply changes right away in Settings.</p>}
          </div>
        )}

        {msgs.map((m) => (
          <div key={m.id} className={`bubble ${m.role}`}>
            {m.role === 'user' && m.via_voice && <span className="voice-tag">Voice</span>}
            <p dir="auto">{m.content}</p>
            {m.actions.length > 0 && (
              <div className="actions">
                {m.actions.map((a) => (
                  <div key={a.id} className={`action a-${a.status}`}>
                    <p className="action-text" dir="auto">{a.summary}</p>
                    {a.status === 'pending' ? (
                      <div className="action-btns">
                        <button className="btn primary small" onClick={() => decide(m.id, a.id, true)}>Approve</button>
                        <button className="btn ghost small" onClick={() => decide(m.id, a.id, false)}>Skip</button>
                      </div>
                    ) : (
                      <p className="action-status">
                        {a.status === 'done' ? 'Applied' : a.status === 'rejected' ? 'Skipped' : `Couldn’t apply: ${a.result}`}
                      </p>
                    )}
                  </div>
                ))}
                {m.actions.filter((a) => a.status === 'pending').length > 1 && (
                  <button className="btn primary wide" onClick={() => approveAll(m.id)}>Approve all</button>
                )}
              </div>
            )}
          </div>
        ))}
        {busy && <div className="bubble assistant thinking" aria-label="Thinking"><span /><span /><span /></div>}
        <div ref={endRef} />
      </div>

      <div className="composer">
        {typing ? (
          <form className="type-row" onSubmit={(e) => { e.preventDefault(); sendText(text) }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message…" dir="auto" autoFocus disabled={busy} />
            <button className="btn primary small" disabled={busy || !text.trim()}>Send</button>
            <button type="button" className="icon-btn" aria-label="Back to the mic" onClick={() => setTyping(false)}>🎙</button>
          </form>
        ) : (
          <div className="mic-row">
            {rec.recording ? <button className="link-btn" onClick={rec.cancel}>Cancel</button> : <span />}
            <button
              className={`mic ${rec.recording ? 'live' : ''}`}
              style={{ ['--ring' as string]: ring }}
              disabled={busy}
              onClick={() => (rec.recording ? rec.stop() : rec.start())}
              aria-label={rec.recording ? 'Stop and send' : 'Start talking'}
            >
              <svg viewBox="0 0 24 24" width="34" height="34" aria-hidden>
                {rec.recording
                  ? <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" />
                  : <path fill="currentColor" d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12h-2Z" />}
              </svg>
            </button>
            {rec.recording
              ? <span className="rec-time" aria-live="off">{fmt(rec.seconds)}</span>
              : <button className="link-btn" onClick={() => setTyping(true)}>Type instead</button>}
          </div>
        )}
        <p className="mic-caption">
          {rec.recording ? 'Listening… tap again when you’re done' : busy ? 'Thinking…' : 'Tap and talk'}
        </p>
      </div>
    </main>
  )
}

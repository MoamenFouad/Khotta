import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { api, type Action, type ChatMsg } from '../api'
import { I } from '../components'
import { useApp } from '../store'
import { Rich } from '../Rich'
import { useRecorder } from '../useRecorder'

const QUICK = ['Who’s free tomorrow?', 'What’s late?', 'Plan my week', 'Rebalance our tasks']

function fmt(s: number) {
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

const BARS = 15

const Clip = () => (
  <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8L10.1 17.8a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9" />
  </svg>
)

export default function Assistant() {
  const { toast, me, refreshTeam, refreshUnread } = useApp()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const [msgs, setMsgs] = useState<ChatMsg[]>([])
  const [busy, setBusy] = useState(false)
  const [typing, setTyping] = useState(false)
  const [text, setText] = useState('')
  const [levels, setLevels] = useState<number[]>(Array(BARS).fill(0.1))
  const [live, setLive] = useState('')            // what the mic heard so far
  const [transcribing, setTranscribing] = useState(false)
  const [fromVoice, setFromVoice] = useState(false) // the text box holds a voice transcript to check
  const [file, setFile] = useState<File | null>(null)
  const endRef = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const sendAfterStop = useRef(false)

  useEffect(() => {
    api<ChatMsg[]>('/api/ai/messages').then(setMsgs).catch((e) => toast(e.message))
  }, [toast])
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [msgs, busy])

  // The reply replaces the temporary copy of your message that was shown the moment you sent it.
  const afterReply = useCallback((r: { user: ChatMsg; assistant: ChatMsg }) => {
    setMsgs((m) => [...m.filter((x) => x.id >= 0), r.user, r.assistant])
    if (r.assistant.actions.some((a) => a.status === 'done')) { refreshTeam(); refreshUnread() }
  }, [refreshTeam, refreshUnread])

  const sendText = useCallback(async (value: string, viaVoice = false) => {
    const v = value.trim()
    if (!v && !file) return
    setText(''); setFromVoice(false)
    setBusy(true)
    // Show your message right away, before the assistant answers.
    const pending: ChatMsg = {
      id: -Date.now(), role: 'user', content: v || 'Read this file and make a plan from it.', via_voice: viaVoice,
      created_at: new Date().toISOString(), actions: [], files: file ? [{ name: file.name, kind: 'sending…' }] : [],
    }
    setMsgs((m) => [...m, pending])
    try {
      if (file) {
        const form = new FormData()
        form.append('file', file, file.name)
        form.append('text', v)
        form.append('via_voice', String(viaVoice))
        afterReply(await api('/api/ai/chat-file', { form }))
        setFile(null)
      } else {
        afterReply(await api('/api/ai/chat', { body: { text: v, via_voice: viaVoice } }))
      }
      setTyping(false)
    } catch (e) {
      setMsgs((m) => m.filter((x) => x.id !== pending.id))
      toast((e as Error).message); setText(v); setTyping(true)
    }
    setBusy(false)
  }, [afterReply, toast, file])

  // When the recording ends, the full audio goes through the accurate model.
  const finishVoice = useCallback(async (blob: Blob, ext: string) => {
    if (blob.size < 800) { toast('That was too short. Tap the mic and keep talking.'); setLive(''); return }
    setTranscribing(true)
    const form = new FormData()
    form.append('audio', blob, `voice.${ext}`)
    try {
      const r = await api<{ text: string }>('/api/ai/transcribe', { form })
      const heard = r.text.trim()
      if (!heard) { toast('I didn’t catch anything. Try again a bit closer to the mic.'); return }
      if (sendAfterStop.current) {
        await sendText(heard, true)
      } else {
        setText(heard); setFromVoice(true); setTyping(true)
      }
    } catch (e) { toast((e as Error).message) } finally {
      setTranscribing(false); setLive(''); sendAfterStop.current = false
    }
  }, [sendText, toast])

  const rec = useRecorder(finishVoice)
  useEffect(() => { if (rec.error) toast(rec.error) }, [rec.error, toast])
  useEffect(() => {
    if (!rec.recording) { setLevels(Array(BARS).fill(0.1)); return }
    setLevels((l) => [...l.slice(1), Math.max(0.1, rec.level)])
  }, [rec.level, rec.recording])

  // Live transcript: every few seconds, send the audio so far to the fast model.
  const { recording, snapshot } = rec
  useEffect(() => {
    if (!recording) return
    let stopped = false
    let inFlight = false
    let pauseUntil = 0
    let lastSize = 0
    const t0 = Date.now()
    const tick = async () => {
      const elapsed = (Date.now() - t0) / 1000
      if (stopped || inFlight || Date.now() < pauseUntil || elapsed < 2 || elapsed > 150) return
      const snap = snapshot()
      if (!snap || snap.blob.size === lastSize || snap.blob.size < 4000) return
      lastSize = snap.blob.size
      inFlight = true
      const form = new FormData()
      form.append('audio', snap.blob, `live.${snap.ext}`)
      form.append('quick', 'true')
      try {
        const r = await api<{ text: string }>('/api/ai/transcribe', { form })
        if (!stopped && r.text) setLive(r.text)
      } catch {
        pauseUntil = Date.now() + 12000 // free limit or a bad slice: wait; the final transcript still comes
      } finally { inFlight = false }
    }
    const id = window.setInterval(tick, 2500)
    return () => { stopped = true; clearInterval(id) }
  }, [recording, snapshot])

  function pickFile(f: File | undefined) {
    if (!f) return
    if (f.size > 15 * 1024 * 1024) { toast('That file is over 15 MB.'); return }
    setFile(f)
    setTyping(true)
  }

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
          <span className="khotta-mark sm" aria-hidden="true"><i /><i /><i /><b /></span>
          <h1>Khotta</h1>
        </div>
        <button className="round-btn gray" onClick={clear} aria-label="Clear chat" disabled={!msgs.length}><I.trash /></button>
      </header>

      <div className="quick">
        {QUICK.map((q) => <button key={q} onClick={() => sendText(q)} disabled={busy}>{q}</button>)}
      </div>

      {msgs.length === 0 && !busy && (
        <div className="intro">
          <p>Tap the mic and talk in Arabic, English or both: what projects you have, when they’re due, who’s free. Or attach the project brief (PDF, Word, slides or a photo of it). The assistant splits the work and suggests a plan.</p>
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
              {m.files?.map((f) => (
                <span key={f.name} className="file-bubble"><Clip />{f.name}<small>{f.kind}</small></span>
              ))}
              {m.role === 'assistant'
                ? <div className="bubble assistant rich" dir="auto"><Rich text={m.content} /></div>
                : <p className="bubble user" dir="auto">{m.content}</p>}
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
        <input ref={fileInput} type="file" hidden accept=".pdf,.docx,.pptx,.txt,.md,.csv,.json,image/*"
          onChange={(e) => { pickFile(e.target.files?.[0]); e.target.value = '' }} />
        {file && !rec.recording && (
          <div className="file-chip">
            <Clip /><span className="name">{file.name}</span>
            <button onClick={() => setFile(null)} aria-label={`Remove ${file.name}`}><I.close size={14} /></button>
          </div>
        )}
        {rec.recording || transcribing ? (
          <>
            <div className={`live ${live ? '' : 'empty'}`} dir="auto" aria-live="polite">
              {transcribing ? (live || 'Writing down what you said…') : (live || 'Listening… your words show up here as you talk.')}
            </div>
            <div className="wave" aria-hidden="true">{levels.map((l, i) => <i key={i} style={{ height: `${Math.round(6 + l * 34)}px` }} />)}</div>
            <div className="composer-row">
              <button className="btn small" onClick={() => { rec.cancel(); setLive('') }} disabled={transcribing}>Cancel</button>
              {transcribing ? <span className="spin-dot" aria-label="Transcribing" /> : (
                <button className="stop-btn" onClick={() => { sendAfterStop.current = false; rec.stop() }} aria-label="Stop and check the text"><i /></button>
              )}
              <button className="btn small primary" disabled={transcribing}
                onClick={() => { sendAfterStop.current = true; rec.stop() }}>Send</button>
            </div>
            <p className="caption">{transcribing ? 'Almost done' : `${fmt(rec.seconds)} · Stop to check the text, or Send right away`}</p>
          </>
        ) : typing ? (
          <>
            {fromVoice && <p className="caption" style={{ alignSelf: 'flex-start', marginLeft: 6 }}>Here’s what I heard. Fix anything, then send.</p>}
            <form className="type-row" onSubmit={(e) => { e.preventDefault(); sendText(text, fromVoice) }}>
              <button type="button" className="round-btn gray" style={{ width: 40, height: 40 }} aria-label="Attach a file" onClick={() => fileInput.current?.click()} disabled={busy}><Clip /></button>
              <textarea value={text} onChange={(e) => setText(e.target.value)} dir="auto" disabled={busy} autoFocus={!fromVoice}
                rows={Math.min(5, Math.max(1, Math.ceil(text.length / 24), text.split('\n').length))}
                placeholder={file ? 'What should I do with it? (optional)' : 'Message'}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); sendText(text, fromVoice) } }} />
              <button className="round-btn filled" style={{ width: 40, height: 40 }} disabled={busy || (!text.trim() && !file)} aria-label="Send">
                <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V6M7 11l5-5 5 5" /></svg>
              </button>
              <button type="button" className="round-btn gray" style={{ width: 40, height: 40 }} aria-label="Talk instead" onClick={() => { setTyping(false); setFromVoice(false); rec.start() }} disabled={busy}><I.mic size={20} /></button>
            </form>
          </>
        ) : (
          <>
            <div className="composer-row">
              <button className="round-btn gray" style={{ width: 44, height: 44 }} aria-label="Attach a file" onClick={() => fileInput.current?.click()} disabled={busy}><Clip /></button>
              <button className="big-mic" onClick={rec.start} disabled={busy} aria-label="Start talking"><I.mic size={32} /></button>
              <button className="text-btn" onClick={() => setTyping(true)}>Type</button>
            </div>
            <p className="caption">{busy ? (file ? 'Reading the file…' : 'Thinking…') : 'Tap and talk, or attach a file'}</p>
          </>
        )}
      </div>
    </main>
  )
}

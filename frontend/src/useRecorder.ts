import { useCallback, useEffect, useRef, useState } from 'react'

const MAX_SECONDS = 180

function pickMime() {
  const options = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
  if (typeof MediaRecorder === 'undefined') return ''
  return options.find((m) => MediaRecorder.isTypeSupported?.(m)) || ''
}

export function useRecorder(onDone: (blob: Blob, ext: string) => void) {
  const [recording, setRecording] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [level, setLevel] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const rec = useRef<MediaRecorder | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const raf = useRef<number>(0)
  const timer = useRef<number>(0)
  const audioCtx = useRef<AudioContext | null>(null)
  const cancelled = useRef(false)
  const chunksRef = useRef<BlobPart[]>([])
  const typeRef = useRef('audio/mp4')
  const doneRef = useRef(onDone)
  doneRef.current = onDone

  const cleanup = useCallback(() => {
    cancelAnimationFrame(raf.current)
    clearInterval(timer.current)
    stream.current?.getTracks().forEach((t) => t.stop())
    stream.current = null
    audioCtx.current?.close().catch(() => {})
    audioCtx.current = null
    setLevel(0)
  }, [])

  const stop = useCallback(() => {
    if (rec.current && rec.current.state !== 'inactive') rec.current.stop()
    setRecording(false)
  }, [])

  const start = useCallback(async () => {
    setError(null)
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('This device can’t record audio. Type instead.')
      return
    }
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } })
      stream.current = s
      const mime = pickMime()
      const r = new MediaRecorder(s, mime ? { mimeType: mime } : undefined)
      const chunks: BlobPart[] = []
      chunksRef.current = chunks
      typeRef.current = r.mimeType || mime || 'audio/mp4'
      r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data) }
      r.onstop = () => {
        const type = r.mimeType || mime || 'audio/mp4'
        const ext = type.includes('webm') ? 'webm' : type.includes('ogg') ? 'ogg' : 'm4a'
        cleanup()
        if (!cancelled.current) doneRef.current(new Blob(chunks, { type }), ext)
        cancelled.current = false
      }
      rec.current = r
      // 1 second slices: the audio so far can be sent for the live transcript while you talk.
      r.start(1000)
      setRecording(true)
      setSeconds(0)
      const t0 = Date.now()
      timer.current = window.setInterval(() => {
        const sec = Math.floor((Date.now() - t0) / 1000)
        setSeconds(sec)
        if (sec >= MAX_SECONDS) stop()
      }, 250)

      // Live input level drives the ring around the mic button.
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      const ctx = new AC()
      audioCtx.current = ctx
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 512
      ctx.createMediaStreamSource(s).connect(analyser)
      const buf = new Uint8Array(analyser.fftSize)
      const tick = () => {
        analyser.getByteTimeDomainData(buf)
        let sum = 0
        for (const v of buf) sum += ((v - 128) / 128) ** 2
        setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4))
        raf.current = requestAnimationFrame(tick)
      }
      tick()
    } catch {
      cleanup()
      setError('Khotta needs the microphone. Allow it in Settings › Safari › Microphone.')
    }
  }, [cleanup, stop])

  const cancel = useCallback(() => {
    cancelled.current = true
    stop()
  }, [stop])

  useEffect(() => () => {
    cancelled.current = true
    if (rec.current?.state === 'recording') rec.current.stop()
    cleanup()
  }, [cleanup])

  /** Everything recorded so far, as one playable file (the first slice carries the header). */
  const snapshot = useCallback((): { blob: Blob; ext: string } | null => {
    const parts = chunksRef.current
    if (!parts.length) return null
    const type = typeRef.current
    const ext = type.includes('webm') ? 'webm' : type.includes('ogg') ? 'ogg' : 'm4a'
    return { blob: new Blob(parts, { type }), ext }
  }, [])

  return { recording, seconds, level, error, start, stop, cancel, snapshot }
}

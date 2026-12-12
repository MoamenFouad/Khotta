/**
 * One WebSocket for instant updates. The server only says "chat N changed" or "X is typing";
 * pages then load what they need. If the socket drops it reconnects with backoff, and pages
 * keep a slow poll as a fallback.
 */
import { token } from './api'

export type LiveEvent =
  | { type: 'ready' }
  | { type: 'pong' }
  | { type: 'chat'; project_id: number; reason: string }
  | { type: 'typing'; project_id: number; user_id: number }

type Listener = (e: LiveEvent) => void

const listeners = new Set<Listener>()
let ws: WebSocket | null = null
let live = false
let wanted = false
let retry = 0
let retryTimer = 0
let pingTimer = 0

function url() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${location.host}/api/ws`
}

function open() {
  const t = token.get()
  if (!wanted || !t || ws) return
  let sock: WebSocket
  try { sock = new WebSocket(url()) } catch { schedule(); return }
  ws = sock
  sock.onopen = () => sock.send(JSON.stringify({ token: t }))
  sock.onmessage = (m) => {
    let e: LiveEvent
    try { e = JSON.parse(m.data) } catch { return }
    if (e.type === 'ready') {
      live = true
      retry = 0
      clearInterval(pingTimer)
      pingTimer = window.setInterval(() => send({ type: 'ping' }), 25000)
    }
    listeners.forEach((fn) => fn(e))
  }
  sock.onclose = () => {
    ws = null
    live = false
    clearInterval(pingTimer)
    schedule()
  }
  sock.onerror = () => sock.close()
}

function schedule() {
  if (!wanted) return
  clearTimeout(retryTimer)
  const wait = Math.min(30000, 1000 * 2 ** retry++)
  retryTimer = window.setTimeout(open, wait)
}

function send(msg: object) {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg))
}

export function startLive() {
  wanted = true
  open()
}

export function stopLive() {
  wanted = false
  clearTimeout(retryTimer)
  ws?.close()
  ws = null
}

/** Reconnect right away when the app comes back to the front (iOS closes sockets in the background). */
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wanted && !ws) { retry = 0; open() }
})

export function onLive(fn: Listener) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export const isLive = () => live

let lastTyping = 0
export function sendTyping(projectId: number) {
  const now = Date.now()
  if (now - lastTyping < 2500) return
  lastTyping = now
  send({ type: 'typing', project_id: projectId })
}

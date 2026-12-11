import { api } from './api'

function urlBase64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)))
}

export function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

export function pushPermission(): NotificationPermission | 'unsupported' {
  return pushSupported() ? Notification.permission : 'unsupported'
}

export async function registerSW() {
  if (!('serviceWorker' in navigator)) return null
  try {
    return await navigator.serviceWorker.register('/sw.js')
  } catch {
    return null
  }
}

/** Must be called from a tap (iOS requires a user gesture). */
export async function enablePush(): Promise<string> {
  if (!pushSupported()) throw new Error('Open Khotta from its Home Screen icon to turn on notifications')
  const { enabled, key } = await api<{ enabled: boolean; key: string }>('/api/push/public-key')
  if (!enabled) throw new Error('Notifications aren’t set up on the server yet')
  const perm = await Notification.requestPermission()
  if (perm !== 'granted') throw new Error('Allow notifications for Khotta in your iPhone Settings')
  const reg = (await navigator.serviceWorker.getRegistration()) || (await registerSW())
  if (!reg) throw new Error('Couldn’t turn on notifications on this device')
  await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  if (!sub) {
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) })
  }
  await api('/api/push/subscribe', { body: sub.toJSON() })
  return 'Notifications are on'
}

/** Turn notifications off on this device: forget the subscription here and on the server. */
export async function disablePush() {
  if (!pushSupported()) return
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = reg && (await reg.pushManager.getSubscription())
  if (!sub) return
  await api('/api/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {})
  await sub.unsubscribe().catch(() => {})
}

export async function isSubscribed() {
  if (!pushSupported() || Notification.permission !== 'granted') return false
  const reg = await navigator.serviceWorker.getRegistration()
  return !!(reg && (await reg.pushManager.getSubscription()))
}

export function clearBadge() {
  const n = navigator as unknown as { clearAppBadge?: () => Promise<void> }
  n.clearAppBadge?.().catch(() => {})
}

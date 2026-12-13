/** Sign in with Google and Apple: load each provider's own script and button, hand back an ID token. */

declare global {
  interface Window {
    google?: { accounts: {
      id: {
        initialize: (o: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: string; itp_support?: boolean }) => void
        renderButton: (el: HTMLElement, o: Record<string, unknown>) => void
      }
      oauth2?: {
        initTokenClient: (o: {
          client_id: string; scope: string; prompt?: string; login_hint?: string
          callback: (r: { access_token?: string; error?: string; scope?: string }) => void
          error_callback?: (e: { type?: string }) => void
        }) => { requestAccessToken: (o?: Record<string, unknown>) => void }
        initCodeClient: (o: {
          client_id: string; scope: string; ux_mode?: 'popup'; select_account?: boolean
          callback: (r: { code?: string; error?: string; scope?: string }) => void
          error_callback?: (e: { type?: string }) => void
        }) => { requestCode: () => void }
      }
    } }
    AppleID?: { auth: { init: (o: Record<string, unknown>) => void } }
  }
}

const loaded: Record<string, Promise<void>> = {}

function script(src: string) {
  if (!loaded[src]) {
    loaded[src] = new Promise((ok, fail) => {
      const s = document.createElement('script')
      s.src = src
      s.async = true
      s.onload = () => ok()
      s.onerror = () => { delete loaded[src]; fail(new Error('Couldn’t load the sign-in button. Check your connection.')) }
      document.head.appendChild(s)
    })
  }
  return loaded[src]
}

export type Providers = { google: string | null; apple: string | null }
export type SocialResult = { provider: 'google' | 'apple'; idToken: string; name?: string }

export async function mountGoogle(el: HTMLElement, clientId: string, onToken: (r: SocialResult) => void) {
  await script('https://accounts.google.com/gsi/client')
  const g = window.google?.accounts.id
  if (!g) throw new Error('Google sign-in didn’t load')
  g.initialize({ client_id: clientId, callback: (r) => onToken({ provider: 'google', idToken: r.credential }), ux_mode: 'popup', itp_support: true })
  const dark = document.documentElement.dataset.theme === 'dark'
  el.innerHTML = ''
  g.renderButton(el, { type: 'standard', theme: dark ? 'filled_black' : 'outline', size: 'large', text: 'continue_with',
    shape: 'rectangular', logo_alignment: 'center', width: Math.min(400, Math.round(el.getBoundingClientRect().width) || 320) })
}

export async function mountApple(clientId: string, onToken: (r: SocialResult) => void, onError: (m: string) => void) {
  await script('https://appleid.cdn-apple.com/appleauth/static/jsapi/appleid/1/en_US/appleid.auth.js')
  window.AppleID?.auth.init({ clientId, scope: 'name email', redirectURI: `${location.origin}/login`, usePopup: true })
  const ok = (e: Event) => {
    const d = (e as CustomEvent).detail as { authorization?: { id_token?: string }; user?: { name?: { firstName?: string; lastName?: string } } }
    const token = d?.authorization?.id_token
    if (!token) return onError('Apple didn’t send a sign-in. Try again.')
    const n = d.user?.name
    onToken({ provider: 'apple', idToken: token, name: n ? [n.firstName, n.lastName].filter(Boolean).join(' ') : undefined })
  }
  const bad = (e: Event) => {
    const err = ((e as CustomEvent).detail as { error?: string })?.error
    if (err && err !== 'popup_closed_by_user' && err !== 'user_cancelled_authorize') onError('Apple sign-in didn’t finish. Try again.')
  }
  document.addEventListener('AppleIDSignInOnSuccess', ok)
  document.addEventListener('AppleIDSignInOnFailure', bad)
  return () => { document.removeEventListener('AppleIDSignInOnSuccess', ok); document.removeEventListener('AppleIDSignInOnFailure', bad) }
}

/** Asks Google for a one-hour, read-only Classroom token. Call it straight from a tap: it opens Google's popup. */
export async function classroomToken(clientId: string, scopes: string[], aliases: Record<string, string> = {}): Promise<string> {
  await script('https://accounts.google.com/gsi/client')
  const o = window.google?.accounts.oauth2
  if (!o) throw new Error('Google didn’t load. Check your connection.')
  return new Promise((ok, fail) => {
    const client = o.initTokenClient({
      client_id: clientId, scope: scopes.join(' '),
      callback: (r) => {
        if (r.error || !r.access_token) return fail(new Error(r.error === 'access_denied' ? 'Khotta needs permission to see your classes.' : 'Google didn’t finish. Try again.'))
        const granted = (r.scope || '').split(' ')
        if (!scopes.every((x) => granted.includes(x) || granted.includes(aliases[x]))) return fail(new Error('Khotta needs both permissions: your classes and your coursework.'))
        ok(r.access_token)
      },
      error_callback: (e) => fail(new Error(e?.type === 'popup_closed' ? 'Google closed before you finished.' : 'Couldn’t open Google. Allow popups and try again.')),
    })
    client.requestAccessToken()
  })
}

/** Asks Google for a one-time code the server swaps for a lasting, read-only Classroom connection. Call it from a tap. */
export async function classroomCode(clientId: string, scopes: string[]): Promise<string> {
  await script('https://accounts.google.com/gsi/client')
  const o = window.google?.accounts.oauth2
  if (!o) throw new Error('Google didn’t load. Check your connection.')
  return new Promise((ok, fail) => {
    const client = o.initCodeClient({
      client_id: clientId, scope: scopes.join(' '), ux_mode: 'popup', select_account: true,
      callback: (r) => {
        if (r.error || !r.code) return fail(new Error(r.error === 'access_denied' ? 'Khotta needs permission to see your classes.' : 'Google didn’t finish. Try again.'))
        ok(r.code)
      },
      error_callback: (e) => fail(new Error(e?.type === 'popup_closed' ? 'Google closed before you finished.' : 'Couldn’t open Google. Allow popups and try again.')),
    })
    client.requestCode()
  })
}

export const preloadGoogle = () => script('https://accounts.google.com/gsi/client')

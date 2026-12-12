/** Sign in with Google and Apple: load each provider's own script and button, hand back an ID token. */

declare global {
  interface Window {
    google?: { accounts: { id: {
      initialize: (o: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: string; itp_support?: boolean }) => void
      renderButton: (el: HTMLElement, o: Record<string, unknown>) => void
    } } }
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

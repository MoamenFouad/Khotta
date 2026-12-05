import { useEffect, useState } from 'react'
import { api, type Me } from '../api'
import { enablePush, isSubscribed, pushPermission } from '../push'
import { useApp } from '../store'
import { isIOS, isStandalone } from '../util'

export default function Settings() {
  const { me, setMe, toast, signOut } = useApp()
  const [name, setName] = useState(me?.name || '')
  const [subscribed, setSubscribed] = useState(false)
  const [perm, setPerm] = useState(pushPermission())

  useEffect(() => { isSubscribed().then(setSubscribed) }, [])
  if (!me) return null

  async function patch(body: Partial<Me>, ok = 'اتحفظ') {
    try { setMe(await api<Me>('/api/auth/me', { method: 'PATCH', body })); toast(ok) } catch (e) { toast((e as Error).message) }
  }

  async function turnOn() {
    try { toast(await enablePush()); setSubscribed(true) } catch (e) { toast((e as Error).message) }
    setPerm(pushPermission())
  }

  async function test() {
    try { await api('/api/push/test', { method: 'POST' }); toast('اتبعت، استنى ثواني') } catch (e) { toast((e as Error).message) }
  }

  return (
    <main className="page">
      <header className="page-head"><h1>الإعدادات</h1></header>

      <section className="settings-group">
        <h2>المساعد</h2>
        <label className="toggle-row">
          <span>
            <strong>ينفذ على طول</strong>
            <small>لو مقفولة، أي تاسك أو تغيير يقترحه يستنى موافقتك الأول.</small>
          </span>
          <input type="checkbox" role="switch" checked={me.ai_auto_approve}
            onChange={(e) => patch({ ai_auto_approve: e.target.checked }, e.target.checked ? 'هينفذ على طول' : 'هيستنى موافقتك')} />
        </label>
      </section>

      <section className="settings-group">
        <h2>الإشعارات</h2>
        {isIOS() && !isStandalone() ? (
          <p className="hint">على الآيفون الإشعارات بتشتغل بس لما تفتح «خطة» من أيقونتها على الشاشة الرئيسية.</p>
        ) : subscribed ? (
          <div className="row-between">
            <span>شغالة على الجهاز ده</span>
            <button className="btn ghost small" onClick={test}>ابعت إشعار تجربة</button>
          </div>
        ) : (
          <div className="row-between">
            <span>{perm === 'denied' ? 'مقفولة من إعدادات الجهاز' : 'مقفولة على الجهاز ده'}</span>
            <button className="btn primary small" onClick={turnOn} disabled={perm === 'denied'}>شغّلها</button>
          </div>
        )}
        <label className="toggle-row">
          <span>
            <strong>ملخص الصبح</strong>
            <small>إشعار فيه اللي عليك النهارده.</small>
          </span>
          <select value={me.brief_hour} onChange={(e) => patch({ brief_hour: Number(e.target.value) })} aria-label="ساعة الملخص">
            {[6, 7, 8, 9, 10, 11, 12].map((h) => <option key={h} value={h}>{h > 12 ? h - 12 : h} {h < 12 ? 'الصبح' : 'الضهر'}</option>)}
          </select>
        </label>
      </section>

      <section className="settings-group">
        <h2>حسابك</h2>
        <label className="field"><span>اسمك</span>
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() && name !== me.name && patch({ name })} />
        </label>
        <p className="hint" dir="ltr">{me.email}</p>
        <button className="btn ghost wide" onClick={signOut}>اخرج</button>
      </section>
    </main>
  )
}

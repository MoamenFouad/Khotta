// Design preview only (not for main): static mock screens for the 15 ideas, drawn with the app's own CSS.
import { useParams } from 'react-router-dom'
import { Avatar, I, ProjectIcon } from './components'
import { coverColor } from './covers'

const CSS = `
.mk-hide-tabs .tabbar-wrap { display: none !important; }
.mk-card { background: var(--card); border-radius: 18px; box-shadow: inset 0 0 0 1px var(--sep); padding: 14px 16px; }
.mk-row { display: flex; align-items: center; gap: 12px; }
.mk-col { display: flex; flex-direction: column; gap: 10px; }
.mk-s { font-size: 13px; color: var(--label2); line-height: 18px; }
.mk-t { font-size: 15px; font-weight: 600; }
.mk-link { font-family: ui-monospace, Menlo, monospace; font-size: 13px; background: var(--fill); border-radius: 10px; padding: 10px 12px; color: var(--label); }
.mk-btns { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.mk-pill { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border-radius: 16px; background: var(--fill); font-size: 14px; font-weight: 600; color: var(--label); }
.mk-new { white-space: nowrap; display: inline-block; font-size: 11px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--accent-text); background: var(--accent-soft); border-radius: 6px; padding: 2px 6px; }
.mk-sheet-bg { position: fixed; inset: 0; background: var(--shade, rgba(0,0,0,.32)); z-index: 60; display: flex; align-items: flex-end; }
.mk-sheet { width: 100%; background: var(--bg); border-radius: 18px 18px 0 0; padding: 8px 20px 34px; display: flex; flex-direction: column; gap: 14px; box-shadow: 0 -1px 0 var(--sep); }
.mk-grab { width: 36px; height: 5px; border-radius: 3px; background: var(--fill3); margin: 0 auto 4px; }
.mk-sheet-nav { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; height: 40px; }
.mk-sheet-nav h2 { font-size: 16px; font-weight: 600; }
.mk-sheet-nav .r { justify-self: end; color: var(--tint); font-weight: 600; font-size: 16px; }
.mk-sheet-nav .l { color: var(--link); font-size: 16px; }
.mk-steps { margin: 0; padding-left: 20px; font-size: 14px; line-height: 21px; color: var(--label2); }
.mk-steps b { color: var(--label); font-weight: 600; }
/* phone lock screen and home screen */
.mk-phone { position: fixed; inset: 0; z-index: 70; overflow: hidden; color: #fff; font-family: -apple-system, 'Schibsted Grotesk', system-ui, sans-serif; }
.mk-wall { position: absolute; inset: 0; background: radial-gradient(120% 80% at 20% 10%, #3B4F86 0%, #1B2A4D 45%, #0C1226 100%); }
:root[data-theme="dark"] .mk-wall { background: radial-gradient(120% 80% at 20% 10%, #2a2a2e 0%, #141416 50%, #000 100%); }
.mk-lock-time { position: relative; text-align: center; margin-top: 70px; }
.mk-lock-time .d { font-size: 19px; font-weight: 600; opacity: .9; }
.mk-lock-time .c { font-size: 92px; font-weight: 700; line-height: 1; letter-spacing: -2px; }
.mk-notifs { position: absolute; left: 10px; right: 10px; bottom: 120px; display: flex; flex-direction: column; gap: 8px; }
.mk-notif { background: rgba(245, 240, 232, .78); -webkit-backdrop-filter: blur(24px); backdrop-filter: blur(24px); color: #14213D; border-radius: 22px; padding: 12px 14px; display: flex; gap: 10px; }
:root[data-theme="dark"] .mk-notif { background: rgba(40, 40, 44, .82); color: #F2EDE4; }
.mk-notif .ic { width: 38px; height: 38px; border-radius: 9px; flex: none; position: relative; background: #14213D; overflow: hidden; }
.mk-notif .ic i { position: absolute; left: 6px; height: 4px; border-radius: 2px; background: #FBF5EC; }
.mk-notif .ic i:nth-child(1) { top: 10px; width: 26px; } .mk-notif .ic i:nth-child(2) { top: 17px; width: 20px; } .mk-notif .ic i:nth-child(3) { top: 24px; width: 14px; }
.mk-notif .ic b { position: absolute; top: 24px; left: 22px; width: 4px; height: 4px; border-radius: 50%; background: #FF6F59; }
.mk-notif .h { display: flex; justify-content: space-between; font-size: 15px; font-weight: 600; }
.mk-notif .h { gap: 8px; } .mk-notif .h span { flex: none; white-space: nowrap; font-weight: 400; font-size: 13px; opacity: .6; }
.mk-notif p { font-size: 15px; line-height: 20px; margin: 1px 0 0; }
.mk-tag { position: absolute; top: 16px; left: 16px; right: 16px; text-align: center; font: 600 13px 'Schibsted Grotesk', system-ui; background: rgba(0,0,0,.35); border-radius: 10px; padding: 6px; }
.mk-apps { position: absolute; top: 70px; left: 22px; right: 22px; display: grid; grid-template-columns: repeat(4, 1fr); gap: 26px 18px; }
.mk-app { display: flex; flex-direction: column; align-items: center; gap: 6px; font-size: 12px; position: relative; }
.mk-app .sq { width: 62px; height: 62px; border-radius: 15px; background: rgba(255,255,255,.22); }
.mk-app .bd { position: absolute; top: -6px; right: 2px; min-width: 24px; height: 24px; border-radius: 12px; background: #FF3B30; color: #fff; font-size: 15px; font-weight: 600; display: flex; align-items: center; justify-content: center; padding: 0 7px; font-variant-numeric: tabular-nums; }
.mk-app img { width: 62px; height: 62px; border-radius: 15px; }
.mk-dock { position: absolute; left: 12px; right: 12px; bottom: 14px; height: 92px; border-radius: 32px; background: rgba(255,255,255,.2); display: grid; grid-template-columns: repeat(4,1fr); align-items: center; justify-items: center; }
.mk-dock .sq { width: 62px; height: 62px; border-radius: 15px; background: rgba(255,255,255,.28); }
/* study */
.mk-flash { background: var(--card); border-radius: 22px; box-shadow: inset 0 0 0 1px var(--sep); min-height: 300px; padding: 22px; display: flex; flex-direction: column; justify-content: center; gap: 14px; text-align: center; }
.mk-flash .q { font-size: 22px; font-weight: 600; line-height: 28px; }
.mk-flash .a { font-size: 16px; color: var(--label2); line-height: 22px; border-top: 1px solid var(--sep); padding-top: 14px; }
.mk-meter { height: 6px; border-radius: 3px; background: var(--track); overflow: hidden; }
.mk-meter i { display: block; height: 100%; background: var(--tint); border-radius: 3px; }
.mk-grade { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
.mk-grade button { height: 56px; border-radius: 12px; border: 0; background: var(--card); box-shadow: inset 0 0 0 1px var(--sep); font: inherit; font-size: 15px; font-weight: 600; color: var(--label); display: flex; flex-direction: column; align-items: center; justify-content: center; }
.mk-grade button span { font-size: 12px; font-weight: 400; color: var(--label3); }
/* exam plan */
.mk-exam { display: flex; gap: 12px; align-items: center; }
.mk-exam .dd { width: 48px; height: 52px; border-radius: 12px; background: var(--fill); display: flex; flex-direction: column; align-items: center; justify-content: center; flex: none; }
.mk-exam .dd b { font-size: 20px; line-height: 22px; } .mk-exam .dd span { font-size: 11px; font-weight: 600; color: var(--accent-text); text-transform: uppercase; }
.mk-block { display: flex; gap: 10px; align-items: stretch; padding: 10px 0; }
.mk-block + .mk-block { border-top: 1px solid var(--sep); }
.mk-block .grow { flex: 1; display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.mk-block .t2, .mk-block .s { display: block; }
.mk-block .bar { height: auto; align-self: stretch; display: block; width: 4px; border-radius: 2px; flex: none; }
.mk-block .day { width: 44px; flex: none; font-size: 13px; color: var(--label2); line-height: 17px; }
.mk-block .day b { display: block; color: var(--label); font-size: 15px; }
.mk-recap-num { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.mk-recap-num div { background: var(--card); border-radius: 16px; box-shadow: inset 0 0 0 1px var(--sep); padding: 12px; }
.mk-recap-num b { display: block; font-size: 26px; } .mk-recap-num span { font-size: 13px; color: var(--label2); }
.mk-hero-r { background: var(--hero); color: #FBF5EC; border-radius: 22px; padding: 16px 18px; display: flex; flex-direction: column; gap: 8px; }
.mk-hero-r .k { font-size: 13px; opacity: .75; }
.mk-hero-r .big { font-size: 34px; font-weight: 700; letter-spacing: -.5px; }
.mk-strip { display: flex; justify-content: space-between; gap: 8px; background: var(--card); box-shadow: inset 0 0 0 1px var(--sep); border-radius: 16px; padding: 10px 14px; font-size: 14px; }
.mk-strip b { display: block; font-size: 17px; }
.mk-ag { display: flex; align-items: center; gap: 10px; min-height: 60px; padding: 8px 16px; }
.mk-ag + .mk-ag { border-top: 1px solid var(--sep); }
.mk-ag .grow { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.mk-ag .t2 { font-size: 16px; } .mk-ag .s { font-size: 13px; color: var(--label2); }
.mk-ag .bar { display: block; width: 4px; height: 34px; border-radius: 2px; flex: none; }
.mk-check { width: 26px; height: 26px; border-radius: 13px; display: flex; align-items: center; justify-content: center; flex: none; }
.mk-check.on { background: var(--green); color: #fff; } .mk-check.off { box-shadow: inset 0 0 0 1.8px var(--gray3); }
`

const Style = ({ hideTabs }: { hideTabs?: boolean }) => (
  <>
    <style>{CSS}</style>
    {hideTabs && <style>{'.tabbar-wrap{display:none!important}'}</style>}
  </>
)

const NavBar = ({ back, title }: { back: string; title: string }) => (
  <div className="nav-bar"><span className="pill-back"><I.back /><span>{back}</span></span><h1>{title}</h1><span /></div>
)

const KIcon = () => <span className="ic"><i /><i /><i /><b /></span>

function Sheet({ title, right = 'Save', children }: { title: string; right?: string; children: React.ReactNode }) {
  return (
    <div className="mk-sheet-bg">
      <section className="mk-sheet">
        <div className="mk-grab" />
        <div className="mk-sheet-nav"><span className="l">Cancel</span><h2>{title}</h2><span className="r">{right}</span></div>
        {children}
      </section>
    </div>
  )
}

const P = { net: { id: 1, name: 'Networks project' }, sig: { id: 2, name: 'Signals lab' }, grad: { id: 3, name: 'Graduation project' } }

/* 1. Invite link: Team gets an invite card and a squad switcher; a link opens a join page. */
function M1a() {
  return (
    <main className="page">
      <Style />
      <div className="title-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <h1 className="large-title">Team</h1>
      </div>
      <span className="mk-pill" style={{ alignSelf: 'flex-start' }}>Networks squad <I.updown /></span>
      <section className="mk-card mk-col">
        <div className="mk-row"><span className="mk-new">New</span><span className="mk-t">Invite your squad</span></div>
        <p className="mk-s">Anyone with this link joins Networks squad in one tap. It works for 7 days.</p>
        <div className="mk-link">khotta.onrender.com/j/7Hq2-xK</div>
        <div className="mk-btns">
          <button className="btn primary small"><I.share size={18} /> Share link</button>
          <button className="btn small"><I.copy /> Copy</button>
        </div>
      </section>
      <p className="lbl">Your squads</p>
      <div className="list">
        <div className="row" style={{ minHeight: 56 }}><span className="mk-check on"><I.check size={14} color="#fff" /></span><span className="grow"><span className="t2">Networks squad</span><span className="s">Mo, Nour, Yassin, Amr</span></span></div>
        <div className="row" style={{ minHeight: 56 }}><span className="mk-check off" /><span className="grow"><span className="t2">Graduation project team</span><span className="s">6 people</span></span></div>
        <div className="row link" style={{ minHeight: 48 }}><I.plus size={18} /><span className="grow">Start a new squad</span></div>
      </div>
      <p className="lbl">People</p>
      <div className="list">
        {[[2, 'Nour', 'Online, 1 task'], [3, 'Yassin', '2 tasks'], [4, 'Amr', '1 task']].map(([id, n, s]) => (
          <div key={id} className="row" style={{ minHeight: 56 }}><Avatar id={id as number} name={n as string} size={36} /><span className="grow"><span className="t2">{n}</span><span className="s">{s}</span></span></div>
        ))}
      </div>
    </main>
  )
}
function M1b() {
  return (
    <main className="login">
      <Style hideTabs />
      <div className="app-icon" aria-hidden="true"><span /><span /><span /><i /></div>
      <div>
        <h1 className="large-title">Nour invited you to Networks squad</h1>
        <p className="login-lede">Plan projects, chat and study with them. Khotta turns voice notes into tasks, owners and deadlines.</p>
      </div>
      <div className="mk-row">
        <span className="face-stack on-bg">{[[1, 'Mo'], [2, 'Nour'], [3, 'Yassin'], [4, 'Amr']].map(([id, n]) => <span key={id}><Avatar id={id as number} name={n as string} size={34} /></span>)}</span>
        <span className="mk-s">Mo, Nour, Yassin and Amr are in</span>
      </div>
      <button className="btn primary wide">Continue with Google</button>
      <button className="btn wide">Join with email</button>
      <p className="s" style={{ textAlign: 'center' }}>Already have Khotta? Sign in and the squad is added next to your other ones. No team code needed.</p>
    </main>
  )
}

/* 2. Moodle and .ics deadlines: a Calendars section in Settings. */
function CalendarsSection() {
  return (
    <section className="section">
      <p className="lbl">Deadlines from your courses <span className="mk-new">New</span></p>
      <div className="list icons">
        <div className="row two-line"><span className="row-icon" style={{ background: '#1E8E3E' }}><I.today size={17} /></span><span className="grow"><span className="t2">Google Classroom</span><span className="s">Automatic, 3 classes</span></span><I.chev /></div>
        <div className="row two-line"><span className="row-icon" style={{ background: '#E8912D' }}><I.doc size={17} /></span><span className="grow"><span className="t2">Moodle (E-JUST)</span><span className="s">Checked 20 min ago, 6 deadlines</span></span><I.chev /></div>
        <div className="row link"><I.plus size={18} /><span className="grow">Add a calendar link (.ics)</span></div>
      </div>
      <p className="footnote">Khotta checks each calendar every 3 hours and adds new deadlines as tasks in the project you pick.</p>
    </section>
  )
}
function M2a() {
  return (
    <main className="page">
      <Style />
      <NavBar back="Today" title="Settings" />
      <CalendarsSection />
      <section className="section">
        <p className="lbl">Notifications</p>
        <div className="list">
          <div className="row"><span className="grow">On for this device</span><input type="checkbox" className="switch" defaultChecked /></div>
          <div className="row two-line"><span className="grow"><span className="t2">Reminders</span><span className="s">Brief at 8 AM, quiet 11 PM to 9 AM</span></span><span className="value">Every 4 h</span><I.chev /></div>
        </div>
      </section>
    </main>
  )
}
function M2b() {
  return (
    <main className="page">
      <Style hideTabs />
      <NavBar back="Today" title="Settings" />
      <CalendarsSection />
      <Sheet title="Add Moodle" right="Add">
        <ol className="mk-steps">
          <li>In Moodle, open <b>Calendar</b>, then <b>Export calendar</b> at the bottom.</li>
          <li>Pick <b>Events related to courses</b> and <b>Recent and next 60 days</b>.</li>
          <li>Tap <b>Get calendar URL</b>, copy it and paste it here.</li>
        </ol>
        <input className="field2" defaultValue="https://moodle.ejust.edu.eg/calendar/export_execute.php?..." readOnly />
        <p className="lbl" style={{ margin: 0 }}>Put deadlines in</p>
        <div className="qa-chips">
          {[P.net, P.sig].map((p, i) => <span key={p.id} className={`qa-chip ${i === 0 ? 'on' : ''}`}><ProjectIcon project={p} size={18} />{p.name}</span>)}
          <span className="qa-chip">One project per course</span>
        </div>
        <p className="footnote" style={{ margin: 0 }}>The link only reads your calendar. Keep it private.</p>
      </Sheet>
    </main>
  )
}

/* 3. Exam mode */
function M3a() {
  const blocks: [string, string, string, string, number][] = [
    ['Sat', '27', 'Networks: Lectures 1 to 3', '2 h, you and Nour', 1],
    ['Sun', '28', 'Signals: Fourier series', '2 h', 2],
    ['Mon', '29', 'Networks: Lectures 4 to 6', '2.5 h', 1],
    ['Tue', '30', 'Networks: past paper 2025', '2 h, with the squad', 1],
    ['Wed', '31', 'Signals: Laplace and filters', '3 h', 2],
    ['Sat', '3', 'Networks: review your quiz misses', '1.5 h, light day', 1],
  ]
  return (
    <main className="page">
      <Style />
      <NavBar back="Projects" title="Exams" />
      <h1 className="large-title" style={{ fontSize: 28 }}>Exam plan <span className="mk-new" style={{ verticalAlign: 'middle' }}>New</span></h1>
      <div className="list">
        {[[P.net, 'Sun', '4', 'Networks final', '17 days, 16 h of study planned'], [P.sig, 'Wed', '7', 'Signals final', '20 days, 12 h planned']].map(([p, d, n, t, s]) => (
          <div key={t as string} className="row" style={{ minHeight: 68 }}>
            <span className="mk-exam"><span className="dd"><span>{d as string}</span><b>{n as string}</b></span></span>
            <span className="grow"><span className="t2" style={{ fontWeight: 600 }}>{t as string}</span><span className="s">{s as string}</span></span>
            <ProjectIcon project={p as { id: number; name: string }} size={28} />
          </div>
        ))}
        <div className="row link"><I.plus size={18} /><span className="grow">Add an exam date</span></div>
      </div>
      <div className="mk-strip"><span><b>2 h</b>a day on average</span><span><b>Fri</b>stays free</span><span><b>Jan 2</b>last full review</span></div>
      <p className="lbl">Study blocks, planned back from each exam</p>
      <div className="mk-card" style={{ padding: '4px 16px' }}>
        {blocks.map(([d, n, t, s, pid]) => (
          <div key={d + n} className="mk-block">
            <span className="day">{d}<b>{n}</b></span>
            <span className="bar" style={{ background: coverColor(pid) }} />
            <span className="grow"><span className="t2" style={{ fontSize: 15 }}>{t}</span><span className="s" style={{ fontSize: 13 }}>{s}</span></span>
            <span className="mk-check off" />
          </div>
        ))}
      </div>
      <p className="footnote">Blocks come from your slides in Study. Miss one and Khotta moves it, never past the exam.</p>
    </main>
  )
}

/* 4. Forgot password */
function LoginBase({ children }: { children?: React.ReactNode }) {
  return (
    <main className="login">
      <Style hideTabs />
      <div className="app-icon" aria-hidden="true"><span /><span /><span /><i /></div>
      <div>
        <h1 className="large-title">Plan with your squad</h1>
        <p className="login-lede">Send a voice note in Franko. Khotta turns it into tasks, owners and deadlines.</p>
      </div>
      <div className="seg tall"><button>Join a team</button><button className="on">Sign in</button></div>
      <form className="login-form" onSubmit={(e) => e.preventDefault()}>
        <input className="field2" defaultValue="mo@x.com" />
        <input className="field2" type="password" placeholder="Password" />
        <button className="btn primary wide" style={{ marginTop: 4 }}>Sign in</button>
        <button type="button" className="text-btn" style={{ alignSelf: 'center' }}>Forgot password?</button>
      </form>
      {children}
    </main>
  )
}
const M4a = () => (
  <LoginBase>
    <Sheet title="Reset password" right="Send">
      <p className="mk-s" style={{ fontSize: 15, lineHeight: '21px' }}>Enter the email you sign in with. We’ll send a link to set a new password. It works for 30 minutes.</p>
      <input className="field2" defaultValue="mo@x.com" />
      <button className="btn primary wide">Send reset link</button>
      <p className="footnote" style={{ margin: 0 }}>Signed up with Google or Apple? Use that button instead, there’s no password to reset.</p>
    </Sheet>
  </LoginBase>
)
function M4b() {
  return (
    <main className="login">
      <Style hideTabs />
      <div className="app-icon" aria-hidden="true"><span /><span /><span /><i /></div>
      <div>
        <h1 className="large-title">Set a new password</h1>
        <p className="login-lede">For mo@x.com. You’ll stay signed in on this phone and signed out everywhere else.</p>
      </div>
      <form className="login-form" onSubmit={(e) => e.preventDefault()}>
        <input className="field2" type="password" placeholder="New password" defaultValue="secret12345" />
        <input className="field2" type="password" placeholder="Type it again" defaultValue="secret12345" />
        <p className="mk-s">At least 8 characters.</p>
        <button className="btn primary wide">Save and sign in</button>
      </form>
    </main>
  )
}

/* 5. Home Screen number */
function HomeScreen({ badge }: { badge?: string }) {
  const apps = ['Calendar', 'Photos', 'Camera', 'Mail', 'Notes', 'Clock', 'Maps', 'Weather', 'Khotta', 'Music', 'Files', 'Settings']
  return (
    <div className="mk-phone"><Style hideTabs />
      <div className="mk-wall" />
      <div className="mk-apps">
        {apps.map((a) => (
          <div key={a} className="mk-app">
            {a === 'Khotta' ? <img src="/apple-touch-icon.png" alt="" /> : <span className="sq" />}
            {a === 'Khotta' && badge && <span className="bd">{badge}</span>}
            {a}
          </div>
        ))}
      </div>
      <div className="mk-dock"><span className="sq" /><span className="sq" /><span className="sq" /><span className="sq" /></div>
    </div>
  )
}
const M5now = () => <HomeScreen />
const M5a = () => <HomeScreen badge="3" />
function M5b() {
  return (
    <main className="page">
      <Style />
      <NavBar back="Today" title="Settings" />
      <section className="section">
        <p className="lbl">Notifications <span className="mk-new">New row</span></p>
        <div className="list">
          <div className="row"><span className="grow">On for this device</span><input type="checkbox" className="switch" defaultChecked /></div>
          <div className="row two-line"><span className="grow"><span className="t2">Number on the app icon</span><span className="s">Tasks due today plus overdue</span></span><span className="value">Due today</span><I.chev /></div>
          <div className="row two-line"><span className="grow"><span className="t2">Reminders</span><span className="s">Brief at 8 AM, quiet 11 PM to 9 AM</span></span><span className="value">Every 4 h</span><I.chev /></div>
        </div>
        <p className="footnote">Choose Due today, Unread chats, Both or Off. The number updates with each notification and when you open Khotta.</p>
      </section>
    </main>
  )
}

/* Lock screen for 6 and 9 */
function Lock({ tag, notes }: { tag: string; notes: { t: string; when: string; body: string }[] }) {
  return (
    <div className="mk-phone"><Style hideTabs />
      <div className="mk-wall" />
      <div className="mk-tag">{tag}</div>
      <div className="mk-lock-time"><div className="d">{tag.startsWith('Thursday') ? 'Thursday 18 December' : 'Friday 19 December'}</div><div className="c">{tag.startsWith('Thursday') ? '9:00' : '4:00'}</div></div>
      <div className="mk-notifs">
        {notes.map((n, i) => (
          <div key={i} className="mk-notif"><KIcon />
            <div style={{ minWidth: 0, flex: 1 }}><div className="h">{n.t}<span>{n.when}</span></div><p>{n.body}</p></div>
          </div>
        ))}
      </div>
    </div>
  )
}
const M6a = () => <Lock tag="Thursday, 9 PM" notes={[
  { t: 'Your week in Khotta', when: 'now', body: 'The squad finished 9 tasks, 2 more than last week. Next week: 4 due, the Networks demo on Sunday first.' },
]} />
function M6b() {
  return (
    <main className="page">
      <Style />
      <NavBar back="Today" title="Your week" />
      <p className="eyebrow">12 to 18 December</p>
      <div className="mk-hero-r">
        <span className="k">Networks squad finished</span>
        <span className="big">9 tasks</span>
        <span className="k">2 more than last week, all of them on time but one</span>
      </div>
      <div className="mk-recap-num"><div><b>4</b><span>you finished</span></div><div><b>11 h</b><span>you worked</span></div><div><b>3</b><span>study sessions</span></div></div>
      <p className="lbl">Who did what</p>
      <div className="list">
        {[[2, 'Nour', 'Topology, slides part, Lab 5 data', 3], [1, 'Mo (you)', 'Lab 4, report outline, 2 more', 4], [3, 'Yassin', 'Voice notes to tasks, OSPF config', 2]].map(([id, n, s, c]) => (
          <div key={id as number} className="row" style={{ minHeight: 56 }}><Avatar id={id as number} name={n as string} size={32} /><span className="grow"><span className="t2">{n as string}</span><span className="s one-line">{s as string}</span></span><span className="value">{c as number}</span></div>
        ))}
      </div>
      <p className="lbl">Due next week</p>
      <div className="list">
        {[['Sun', 'Routing demo in the lab', 1], ['Mon', 'Lab 5 pre-report', 2], ['Wed', 'Literature review draft', 3], ['Thu', 'Final report', 1]].map(([d, t, p]) => (
          <div key={t as string} className="row" style={{ minHeight: 48 }}><span className="s" style={{ width: 34 }}>{d as string}</span><span className="bar-mini" style={{ width: 4, height: 24, borderRadius: 2, background: coverColor(p as number) }} /><span className="grow">{t as string}</span></div>
        ))}
      </div>
    </main>
  )
}

/* 7. Ramadan mode */
function M7a() {
  return (
    <main className="page today">
      <Style />
      <header className="today-head">
        <div className="title-row"><h1 className="large-title">Today</h1>
          <span className="head-btns"><span className="round-btn"><I.bell /></span><span className="round-btn"><I.plus /></span><span className="head-photo"><Avatar id={1} name="Mo" size={32} /></span></span></div>
        <div className="title-row sub"><p className="eyebrow">Wednesday 17 February, 9 Ramadan</p></div>
      </header>
      <div className="mk-strip">
        <span><span className="mk-s">Suhoor ends</span><b>4:58 AM</b></span>
        <span><span className="mk-s">Iftar</span><b>5:44 PM</b></span>
        <span><span className="mk-s">Iftar in</span><b style={{ color: 'var(--accent-text)' }}>2 h 13 m</b></span>
      </div>
      <div className="mk-card mk-col" style={{ gap: 6 }}>
        <div className="mk-row"><span className="mk-new">Ramadan mode</span><span className="mk-s">Lighter days: 3 h planned instead of 4</span></div>
        <div className="mk-meter"><i style={{ width: '55%' }} /></div>
        <span className="mk-s">1 h 40 m of 3 h done. Nothing is due between iftar and 8 PM.</span>
      </div>
      <p className="lbl">Before iftar</p>
      <div className="list">
        <div className="mk-ag"><span className="mk-s" style={{ width: 56 }}>3 PM</span><span className="bar" style={{ background: coverColor(1) }} /><span className="grow"><span className="t2">Topology diagram</span><span className="s">Networks project, 1 h</span></span><span className="mk-check off" /></div>
      </div>
      <p className="lbl">After taraweeh, 9 PM to 1 AM</p>
      <div className="list">
        <div className="mk-ag"><span className="mk-s" style={{ width: 56 }}>9:30 PM</span><span className="bar" style={{ background: coverColor(2) }} /><span className="grow"><span className="t2">Lab 5 pre-report</span><span className="s">Signals lab, 2 h, with Yassin</span></span><span className="mk-check off" /></div>
        <div className="mk-ag"><span className="mk-s" style={{ width: 56 }}>11:30 PM</span><span className="bar" style={{ background: coverColor(3) }} /><span className="grow"><span className="t2">Read 2 papers for the review</span><span className="s">Graduation project, 1 h</span></span><span className="mk-check off" /></div>
      </div>
      <p className="footnote">Reminders stay quiet from iftar to 8 PM and from suhoor until noon.</p>
    </main>
  )
}
function M7b() {
  return (
    <main className="page">
      <Style />
      <NavBar back="Today" title="Settings" />
      <section className="section">
        <p className="lbl">Ramadan <span className="mk-new">New</span></p>
        <div className="list">
          <div className="row two-line"><span className="grow"><span className="t2">Ramadan mode</span><span className="s">Turns on by itself 9 Feb to 10 Mar 2027</span></span><input type="checkbox" className="switch" defaultChecked /></div>
          <div className="row"><span className="grow">City for iftar and suhoor</span><span className="value">New Borg El Arab</span><I.chev /></div>
          <div className="row"><span className="grow">Work hours a day</span><span className="value">3 h</span><I.chev /></div>
          <div className="row"><span className="grow">Best time to work</span><span className="value">After taraweeh</span><I.chev /></div>
          <div className="row"><span className="grow">Quiet around iftar</span><input type="checkbox" className="switch" defaultChecked /></div>
        </div>
        <p className="footnote">Khotta plans around fasting: no deadlines right before iftar, lighter days, and the squad sees your hours so nobody gets a 2 AM ping. Dates follow the expected start; you can move them.</p>
      </section>
    </main>
  )
}

/* 9. Nudges with context */
const M9now = () => <Lock tag="Now: a regular reminder" notes={[
  { t: '2 tasks due today', when: '4:00 PM', body: 'Finish the slides for the routing demo (today 9:00 PM) · Write the OSPF configuration section of the final report including all router tables and screenshots (today 11:59 PM) · +2 more' },
]} />
const M9a = () => <Lock tag="New: reminders with context" notes={[
  { t: 'Mo, the routing slides are due at 9', when: '4:00 PM', body: 'Nour finished her part. You and Yassin are left, about 2 h each. Then the OSPF section by midnight.' },
  { t: 'Yassin is waiting on you', when: '2:10 PM', body: 'He can’t start “Final report” until your OSPF section is done. Due tomorrow 11:59 PM.' },
]} />

/* 11. Study quiz and flashcards */
function M11a() {
  return (
    <main className="page">
      <Style />
      <NavBar back="Project" title="Study" />
      <h1 className="large-title" style={{ fontSize: 28 }}>Networks project</h1>
      <div className="mk-card mk-col">
        <div className="mk-row"><span className="mk-new">New</span><span className="mk-t">Lecture 6 is ready</span></div>
        <p className="mk-s" style={{ fontSize: 15, lineHeight: '21px' }}>Yassin added 3 slides on TCP, UDP and OSPF. Check yourself with 5 quick questions while it’s fresh.</p>
        <button className="btn primary small">Start the 5 question check</button>
      </div>
      <div className="mk-card mk-col">
        <div className="mk-row" style={{ justifyContent: 'space-between' }}><span className="mk-t">Flashcards</span><span className="mk-s">12 due today</span></div>
        <div className="mk-meter"><i style={{ width: '38%' }} /></div>
        <span className="mk-s">38 of 100 cards learned. Cards you miss come back tomorrow, ones you know come back in a few days, then weeks.</span>
        <button className="btn small">Review 12 cards, about 4 min</button>
      </div>
      <p className="lbl">Course material</p>
      <div className="list">
        <div className="row" style={{ minHeight: 56 }}><I.doc /><span className="grow"><span className="t2">Lecture 6 - Transport.pptx</span><span className="s">3 slides, 9 cards, quiz 4 of 5</span></span></div>
        <div className="row" style={{ minHeight: 56 }}><I.doc /><span className="grow"><span className="t2">Lecture 7 - Routing.pdf</span><span className="s">24 slides, 21 cards, no quiz yet</span></span></div>
      </div>
    </main>
  )
}
function M11b() {
  return (
    <main className="page">
      <Style hideTabs />
      <NavBar back="Study" title="Flashcards" />
      <div className="mk-row" style={{ justifyContent: 'space-between' }}><span className="mk-s">Card 4 of 12</span><span className="mk-s">Lecture 6, slide 3</span></div>
      <div className="mk-meter"><i style={{ width: '33%' }} /></div>
      <div className="mk-flash">
        <span className="mk-s">Question</span>
        <p className="q">What does every OSPF router run on its map of the area?</p>
        <p className="a"><b style={{ color: 'var(--label)' }}>Dijkstra’s shortest path algorithm.</b> OSPF is link state: each router has the full map of the area and computes routes itself.</p>
      </div>
      <div className="mk-grade">
        <button>Again<span>tomorrow</span></button>
        <button>Hard<span>in 2 days</span></button>
        <button>Got it<span>in 5 days</span></button>
      </div>
    </main>
  )
}

/* 12. Simpler first run */
function M12a() {
  const rows: [React.ReactNode, string, string, string, boolean][] = [
    [<I.bell size={18} />, 'Notifications', 'Hear about tasks and deadlines', 'Turn on', true],
    [<I.today size={17} />, 'Google Classroom', 'Your coursework becomes tasks', 'Connect', false],
    [<I.doc size={17} />, 'Moodle', 'Paste your calendar link', 'Add', false],
    [<I.grid size={17} />, 'GitHub', 'Issues and reviews that need you', 'Connect', false],
  ]
  return (
    <main className="page">
      <Style hideTabs />
      <div style={{ height: 24 }} />
      <span className="khotta-mark" aria-hidden="true"><i /><i /><i /><b /></span>
      <h1 className="large-title">Welcome, Sara</h1>
      <p className="login-lede" style={{ marginTop: -6 }}>You joined Networks squad. Connect what you use and Khotta fills your plan for you. Skip anything, it’s all in Settings later.</p>
      <div className="mk-meter"><i style={{ width: '25%' }} /></div>
      <div className="list icons">
        {rows.map(([ic, t, s, b, done]) => (
          <div key={t} className="row two-line">
            <span className="row-icon" style={{ background: done ? 'var(--green)' : 'var(--hero)' }}>{done ? <I.check size={15} color="#fff" /> : ic}</span>
            <span className="grow"><span className="t2">{t}</span><span className="s">{done ? 'On' : s}</span></span>
            {!done && <button className="btn small" style={{ minWidth: 84 }}>{b}</button>}
          </div>
        ))}
      </div>
      <button className="btn primary wide">Continue</button>
      <button className="text-btn" style={{ alignSelf: 'center' }}>Skip for now</button>
    </main>
  )
}

/* 13. Settings with one Connections row */
function M13a() {
  return (
    <main className="page">
      <Style />
      <NavBar back="Today" title="Settings" />
      <div className="card profile-card"><Avatar id={1} name="Mo" size={44} /><span className="grow" style={{ display: 'flex', flexDirection: 'column' }}><span className="t one-line" style={{ fontWeight: 600 }}>Mo</span><span className="s">Profile, photo and password</span></span><I.chev /></div>
      <div className="list icons">
        <div className="row two-line"><span className="row-icon" style={{ background: 'var(--hero)' }}><I.share size={16} /></span><span className="grow"><span className="t2">Connections <span className="mk-new">New</span></span><span className="s">Classroom on, GitHub off, AI apps off</span></span><I.chev /></div>
      </div>
      <section className="section">
        <p className="lbl">Khotta</p>
        <div className="list">
          <div className="row two-line"><span className="grow"><span className="t2">Apply changes right away</span><span className="s">Off: you approve each change</span></span><input type="checkbox" className="switch" /></div>
          <div className="row"><span className="grow">Reply language</span><span className="value">English</span><I.chev /></div>
        </div>
      </section>
      <section className="section">
        <p className="lbl">Notifications</p>
        <div className="list">
          <div className="row"><span className="grow">On for this device</span><input type="checkbox" className="switch" /></div>
          <div className="row two-line"><span className="grow"><span className="t2">Reminders</span><span className="s">Brief at 8 AM, quiet 11 PM to 9 AM</span></span><span className="value">Every 4 h</span><I.chev /></div>
        </div>
      </section>
      <section className="section">
        <p className="lbl">More</p>
        <div className="list">
          <div className="row"><span className="grow">What's new</span><span className="value">12 to 19 Dec</span><I.chev /></div>
          <div className="row"><span className="grow">Appearance</span><span className="value">Light</span><I.chev /></div>
        </div>
      </section>
    </main>
  )
}
function M13b() {
  const r: [string, string, string, string][] = [
    ['#1E8E3E', 'Google Classroom', 'Automatic, 3 classes, synced 1 h ago', 'On'],
    ['#E8912D', 'Moodle and calendars', 'Add a calendar link', 'Off'],
    ['#24292F', 'GitHub', 'Reviews and issues as tasks', 'Off'],
    ['var(--hero)', 'AI connector', 'Use Khotta from Claude or ChatGPT', 'Off'],
  ]
  return (
    <main className="page">
      <Style />
      <NavBar back="Settings" title="Connections" />
      <p className="mk-s" style={{ fontSize: 15, lineHeight: '21px' }}>Apps that send work into Khotta, or read it. Only the ones you turn on show up anywhere else.</p>
      <div className="list icons">
        {r.map(([c, t, s, v]) => (
          <div key={t} className="row two-line"><span className="row-icon" style={{ background: c }}><I.share size={15} /></span><span className="grow"><span className="t2">{t}</span><span className="s">{s}</span></span><span className="value">{v}</span><I.chev /></div>
        ))}
      </div>
      <p className="footnote">Each one opens its own page with Connect, Sync now and Disconnect, the same as today’s sections.</p>
    </main>
  )
}

/* 14. Activity sheet over the project page (the page itself is the real one with a row injected) */
function M14b() {
  const a: [number, string, string, string][] = [
    [2, 'Nour', 'finished her part of “Finish the slides for the routing demo”', '12 m'],
    [1, 'Mo', 'added 3 tasks: “Topology diagram” and 2 more', '1 h'],
    [3, 'Yassin', 'commented on “Write the OSPF configuration section”', '3 h'],
    [4, 'Amr', 'moved “Router setup” to Review', 'Yesterday'],
  ]
  return (
    <main className="page"><Style hideTabs />
      <Sheet title="Activity" right="Done">
        <p className="lbl" style={{ margin: 0 }}>Today</p>
        <div className="list">
          {a.map(([id, n, t, w]) => (
            <div key={t} className="row" style={{ minHeight: 52 }}><Avatar id={id} name={n} size={26} /><span className="grow" style={{ fontSize: 14, lineHeight: '19px', padding: '8px 0' }}><b>{n}</b> {t}</span><span className="s" style={{ flex: 'none' }}>{w}</span></div>
          ))}
        </div>
        <button className="text-btn" style={{ alignSelf: 'center' }}>Show older</button>
      </Sheet>
    </main>
  )
}

const MOCKS: Record<string, () => React.ReactElement> = {
  '1a': M1a, '1b': M1b, '2a': M2a, '2b': M2b, '3a': M3a, '4a': M4a, '4b': M4b,
  '5now': M5now, '5a': M5a, '5b': M5b, '6a': M6a, '6b': M6b, '7a': M7a, '7b': M7b,
  '9now': M9now, '9a': M9a, '11a': M11a, '11b': M11b, '12a': M12a, '13a': M13a, '13b': M13b, '14b': M14b,
}

export default function Mock() {
  const { n = '' } = useParams()
  const M = MOCKS[n]
  return M ? <M /> : <main className="page"><p>No mock {n}</p></main>
}

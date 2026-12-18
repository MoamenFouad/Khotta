import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api, type Me } from './api'
import { I } from './components'
import { SrcIcon } from './Source'
import { useApp } from './store'
import { LATEST, shortDate, type Art, type Tone, type Update } from './whatsNew'

/* ---------- icons and tiles ---------- */

const TONES: Record<Tone, [string, string]> = {
  green: ['var(--soft-green)', 'var(--green-text)'],
  coral: ['var(--accent-soft)', 'var(--accent-text)'],
  orange: ['var(--soft-orange)', 'var(--orange-text)'],
  purple: ['var(--soft-purple)', 'var(--purple-text)'],
  navy: ['var(--soft-blue)', 'var(--link)'],
  blue: ['var(--soft-blue)', 'var(--link)'],
}

const s = (d: ReactNode) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
)
const ICONS: Record<Update['icon'], ReactNode> = {
  doc: s(<><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 12h6M9 16h6" /></>),
  chat: s(<path d="M5 18.5 4 21.5l3.8-1.3A8.5 8.5 0 1 0 5 18.5Z" />),
  mic: s(<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>),
  book: s(<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5zM4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" />),
  brush: s(<><circle cx="12" cy="12" r="8.5" /><path d="M12 3.5v17M12 3.5a8.5 8.5 0 0 1 0 17" fill="currentColor" /></>),
  hand: s(<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V11m0-1.5V4.5a1.5 1.5 0 0 1 3 0V11m0-4.5a1.5 1.5 0 0 1 3 0V12m0-3a1.5 1.5 0 0 1 3 0v5a7 7 0 0 1-7 7h-1a7 7 0 0 1-5.6-2.8L4 15.5a1.6 1.6 0 0 1 2.4-2l1.6 1.5" />),
  google: s(<path d="M20 12.2c0-.6 0-1.1-.1-1.7H12v3.3h4.5a4 4 0 0 1-1.7 2.6v2.1h2.8c1.6-1.5 2.4-3.7 2.4-6.3ZM12 20.5c2.3 0 4.2-.8 5.6-2l-2.8-2.1a5 5 0 0 1-7.5-2.7H4.5v2.2A8.5 8.5 0 0 0 12 20.5ZM7.3 13.7a5 5 0 0 1 0-3.4V8.1H4.5a8.5 8.5 0 0 0 0 7.8l2.8-2.2ZM12 6.9c1.3 0 2.4.4 3.3 1.3l2.5-2.5A8.5 8.5 0 0 0 4.5 8.1l2.8 2.2A5 5 0 0 1 12 6.9Z" />),
  people: s(<><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 4 6" /></>),
  bell: s(<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 21h4" />),
  spark: s(<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3ZM18.5 15.5l.8 1.7 1.7.8-1.7.8-.8 1.7-.8-1.7-1.7-.8 1.7-.8.8-1.7Z" />),
  github: SrcIcon.github(20),
  tag: s(<><path d="M3 12.5V4a1 1 0 0 1 1-1h8.5L21 11.5 12.5 20z" /><circle cx="8" cy="8" r="1.6" /></>),
  swipe: s(<><rect x="6" y="3" width="12" height="18" rx="3" /><path d="M12 9v6M9.5 12.5 12 15l2.5-2.5" /></>),
}

export function UpdateIcon({ u, size = 36 }: { u: Update; size?: number }) {
  const [bg, fg] = TONES[u.tone]
  return <span className="wn-ic" style={{ width: size, height: size, background: bg, color: fg }}>{ICONS[u.icon]}</span>
}

/* ---------- the pictures on each slide ---------- */

function Wave({ n = 22 }: { n?: number }) {
  const h = [5, 9, 14, 8, 12, 18, 10, 6, 13, 16, 9, 5, 11, 15, 7, 12, 17, 9, 6, 10, 13, 7]
  return <span className="wn-wave" aria-hidden="true">{h.slice(0, n).map((v, i) => <i key={i} style={{ height: v }} />)}</span>
}
function Face({ l, tone = 'sky' }: { l: string; tone?: 'sky' | 'coral' }) {
  return <span className={'wn-face' + (tone === 'coral' ? ' coral' : '')}>{l}</span>
}
const Down = ({ label, icon }: { label: string; icon?: ReactNode }) => (
  <div className="wn-down" aria-hidden="true">
    <i /><span className="wn-pill">{icon}{label}</span><i className="arrow" />
  </div>
)
const syncIcon = <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4" /></svg>

function Picture({ art }: { art: Art }) {
  switch (art) {
    case 'classroom':
      return (
        <div className="wn-art col">
          <div className="wn-mini tilt">
            <UpdateIcon u={{ tone: 'green', icon: 'doc' } as Update} />
            <span className="grow"><b>Signals HW 3</b><small>Classroom · Due Thu, 11:59 PM</small></span>
          </div>
          <Down label="Sync" icon={syncIcon} />
          <div className="wn-mini">
            <span className="wn-circle" />
            <span className="grow"><b>Signals HW 3 <em className="wn-tag green">Classroom</em></b><small>You, Nour · 3h</small></span>
            <span className="wn-due">Thu</span>
          </div>
        </div>
      )
    case 'chat':
      return (
        <div className="wn-art col chat">
          <div className="wn-bub in"><Face l="N" /><span><small>Nour</small>Who's taking the report? 👀</span></div>
          <div className="wn-bub in voice"><Face l="Y" />
            <span><small>Yassin</small><span className="wn-play"><span className="tri" /><Wave /><em>0:14</em></span>
              <span className="wn-transcript">"I'll take the report, Nour does the slides"</span></span>
            <span className="wn-react">👍 2</span>
          </div>
          <div className="wn-bub out"><span><b className="wn-mention">@Khotta</b> who's behind this week?</span></div>
        </div>
      )
    case 'voice':
      return (
        <div className="wn-art col">
          <div className="wn-mini"><span className="wn-play big"><span className="tri" /></span><Wave n={18} /><small className="wn-len">0:42</small></div>
          <Down label="Make tasks from this" icon={<I.sparkle size={13} color="currentColor" />} />
          <div className="wn-mini list">
            <div className="wn-li"><span className="wn-circle" /><span className="grow"><b>Write the report</b><small>Yassin · Wed</small></span></div>
            <div className="wn-li"><span className="wn-circle" /><span className="grow"><b>Make the slides</b><small>Nour · Thu</small></span></div>
            <div className="wn-li foot"><span className="grow"><small>2 changes</small></span><span className="wn-btn">Approve all</span></div>
          </div>
        </div>
      )
    case 'study':
      return (
        <div className="wn-art col">
          <div className="wn-slide">
            <small>Lecture 7 · Slide 12</small>
            <b>Fourier series</b>
            <span className="ln" /><span className="ln short" />
            <svg viewBox="0 0 120 30" className="wn-sine" aria-hidden="true"><path d="M0 15 C10 0 20 0 30 15 S50 30 60 15 S80 0 90 15 S110 30 120 15" /></svg>
          </div>
          <div className="wn-mini answer">
            <span className="grow"><small>3ayez a3raf el Fourier series y3ni eh?</small>
              <span className="wn-ans">A periodic signal written as a sum of sines and cosines <em className="wn-cite">1</em></span></span>
          </div>
          <div className="wn-chips"><span className="wn-pill">Quiz me · 5 questions</span></div>
        </div>
      )
    case 'look':
      return (
        <div className="wn-art col look">
          <div className="wn-sw">
            <span style={{ background: '#14213D' }} /><span style={{ background: '#FBF5EC' }} /><span style={{ background: '#FF6F59' }} />
          </div>
          <div className="wn-modes">
            <div className="wn-mode light"><b>Light</b><span className="ln" /><span className="ln short" /></div>
            <div className="wn-mode dark"><b>Dark</b><span className="ln" /><span className="ln short" /></div>
          </div>
          <div className="wn-tabs" aria-hidden="true">
            <span className="lens" /><I.home size={18} /><I.grid size={18} /><I.bubble size={18} /><I.people size={18} />
          </div>
        </div>
      )
    case 'github':
      return (
        <div className="wn-art col">
          <div className="wn-banner">
            <span className="wn-gh">{SrcIcon.github(20)}</span>
            <span className="grow"><b>Review requested</b><small>Khotta #57, from @yassin</small></span>
          </div>
          <Down label="In your GitHub project" icon={SrcIcon.github(13)} />
          <div className="wn-mini list">
            <div className="wn-li"><span className="wn-circle" /><span className="grow"><b>Add Moodle calendar import</b><small className="wn-src">{SrcIcon.pr(12)}Review requested, Khotta #57</small></span></div>
            <div className="wn-li"><span className="wn-circle on">{<I.check size={12} color="currentColor" />}</span><span className="grow"><b className="struck">Dark mode contrast</b><small className="wn-src">{SrcIcon.merged(12)}Merged on GitHub</small></span></div>
          </div>
        </div>
      )
    case 'source':
      return (
        <div className="wn-art col">
          <div className="wn-mini src tilt">
            <span className="wn-logo">{SrcIcon.github(18)}</span>
            <span className="grow"><b>MoamenFouad/Khotta</b><small>Pull request #57</small></span>
            <em className="wn-tag purple">{SrcIcon.merged(11)} Merged</em>
          </div>
          <div className="wn-mini src">
            <span className="wn-logo">{SrcIcon.classroom(18)}</span>
            <span className="grow"><b>Computer Networks</b><small>Question, 5 points</small></span>
            <em className="wn-tag red">Missing</em>
          </div>
          <div className="wn-chips"><span className="wn-pill">Open on GitHub {SrcIcon.out(13)}</span></div>
        </div>
      )
    case 'polish':
      return (
        <div className="wn-art col">
          <div className="wn-toast"><span>Done: Lab report</span><b>Undo</b></div>
          <div className="wn-mini list">
            <div className="wn-li"><span className="wn-circle on">{<I.check size={12} color="currentColor" />}</span><span className="grow"><b className="struck">Lab report</b><small>Embedded lab 4</small></span></div>
            <div className="wn-li"><span className="wn-circle" /><span className="grow"><b>Final report</b><small>Networks project, 0 of 4 done</small></span></div>
          </div>
          <div className="wn-chips"><span className="wn-pill">Who’s free tomorrow?</span><span className="wn-pill">Plan my week</span></div>
        </div>
      )
    case 'today':
      return (
        <div className="wn-art col">
          <div className="wn-mini wn-todayhead">
            <span className="grow"><b className="wn-big">Today</b><small>Friday 19 December</small></span>
            <span className="wn-plus" aria-hidden="true"><I.plus size={16} /></span>
          </div>
          <div className="wn-sumchips" aria-hidden="true"><span className="late"><b>1</b> overdue</span><span><b>2</b> due today</span><span><b>7</b> mine</span></div>
          <div className="wn-mini list">
            <div className="wn-li"><span className="wn-circle" /><span className="grow"><b>Write the routing section</b><small>Networks project · Tonight</small></span></div>
            <div className="wn-li foot"><span className="grow"><small>New task in Embedded lab 4, due tomorrow</small></span><span className="wn-btn">Save</span></div>
          </div>
        </div>
      )
    case 'week':
      return (
        <div className="wn-art col">
          <div className="wn-mini wn-week" aria-hidden="true">
            {[['Fri', 18, 2], ['Sat', 19, 3], ['Sun', 20, 0], ['Mon', 21, 1], ['Tue', 22, 0]].map(([d, n, k], i) => (
              <span key={i} className={i === 1 ? 'on' : ''}><small>{d}</small><b>{n}</b><em>{Array.from({ length: k as number }, (_, j) => <i key={j} />)}</em></span>
            ))}
          </div>
          <div className="wn-mini list">
            <div className="wn-li wn-ag"><span className="t"><b>10:00</b><small>AM</small></span><span className="bar" style={{ background: '#5B3F7A' }} /><span className="grow"><b>Configure OSPF</b><small>Networks project</small></span><span className="wn-circle" /></div>
            <div className="wn-li wn-ag"><span className="t"><b>4:30</b><small>PM</small></span><span className="bar" style={{ background: '#2C7A7B' }} /><span className="grow"><b>Wire the UART test</b><small>Embedded lab 4</small></span><span className="wn-circle" /></div>
          </div>
        </div>
      )
    case 'nudge':
      return (
        <div className="wn-art col">
          <div className="wn-banner">
            <img src="/icon-192.png" alt="" width="34" height="34" />
            <span className="grow"><b>Nour nudged you</b><small>Signals HW 3 closes in 2 hours and your part is the last one.</small></span>
          </div>
          <div className="wn-mini task">
            <span className="grow"><b>Signals HW 3</b><small>2 of 3 done</small></span>
            <span className="wn-faces"><Face l="N" /><Face l="Y" /><Face l="M" tone="coral" /></span>
            <span className="wn-nudge">Nudge</span>
          </div>
        </div>
      )
  }
}

/* ---------- marking it seen ---------- */

function useMarkSeen() {
  const { me, setMe } = useApp()
  return async () => {
    if (!me || !me.whats_new_unseen) return
    setMe({ ...me, whats_new_unseen: false, whats_new_seen: LATEST.id })  // close right away, even offline
    try { setMe(await api<Me>('/api/auth/me', { method: 'PATCH', body: { whats_new_seen: LATEST.id } })) } catch { /* shows again next time */ }
  }
}

/* ---------- the slides, shown once after an update ---------- */

export function WhatsNewSlides() {
  const slides = LATEST.highlights
  const total = slides.length + LATEST.more.length
  const [i, setI] = useState(0)
  const [dx, setDx] = useState(0)
  const drag = useRef<{ x: number; y: number; id: number; locked?: boolean } | null>(null)
  const go = useNavigate()
  const markSeen = useMarkSeen()
  const last = i === slides.length - 1

  const to = (n: number) => setI(Math.max(0, Math.min(slides.length - 1, n)))
  const close = (path?: string) => { markSeen(); if (path) go(path) }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') to(i + 1)
      else if (e.key === 'ArrowLeft') to(i - 1)
      else if (e.key === 'Escape') close()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  const u = slides[i]
  return (
    <div className="wn-overlay" role="dialog" aria-modal="true" aria-label="What's new in Khotta">
      <div className="wn-segs" aria-hidden="true">
        {slides.map((x, n) => <i key={x.key} className={n <= i ? 'on' : ''} />)}
      </div>
      <div className="wn-head">
        <span className="wn-chip"><span className="d" />New this week</span>
        <button className="text-btn" style={{ color: 'var(--label2)' }} onClick={() => close()}>Skip</button>
      </div>

      <div className="wn-viewport"
        onPointerDown={(e) => { drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId } }}
        onPointerMove={(e) => {
          const d = drag.current
          if (!d || d.id !== e.pointerId) return
          const mx = e.clientX - d.x, my = e.clientY - d.y
          if (!d.locked) {
            if (Math.abs(mx) < 8 && Math.abs(my) < 8) return
            if (Math.abs(my) > Math.abs(mx)) { drag.current = null; return }
            d.locked = true
            ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
          }
          const edge = (i === 0 && mx > 0) || (last && mx < 0)
          setDx(edge ? mx / 3 : mx)
        }}
        onPointerUp={() => {
          if (drag.current?.locked) { if (dx < -50) to(i + 1); else if (dx > 50) to(i - 1) }
          drag.current = null; setDx(0)
        }}
        onPointerCancel={() => { drag.current = null; setDx(0) }}>
        <div className={'wn-track' + (dx ? ' dragging' : '')} style={{ transform: `translateX(calc(${-i * 100}% + ${dx}px))` }}>
          {slides.map((x, n) => (
            <section key={x.key} className="wn-slide-page" aria-hidden={n !== i} aria-roledescription="slide" aria-label={`${n + 1} of ${slides.length}`}>
              <div className="wn-stage">
                <span className="wn-blob a" /><span className="wn-blob b" />
                {x.art && <Picture art={x.art} />}
              </div>
              <div className="wn-copy">
                <p className="eyebrow">{n + 1} of {slides.length}</p>
                <h2 className="wn-title">{x.headline}</h2>
                <p className="wn-text">{x.text}</p>
                {x.where && (
                  <p className="wn-where">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.3" /></svg>
                    Find it in <b>{x.where}</b>
                  </p>
                )}
              </div>
            </section>
          ))}
        </div>
      </div>

      <div className="wn-foot">
        {last ? (
          <>
            <button className="btn" onClick={() => close('/whats-new')}>See all {total}</button>
            <button className="btn primary next" onClick={() => close()}>Let's go</button>
          </>
        ) : (
          <>
            <button className="btn" onClick={() => close(u.to)}>Try it</button>
            <button className="btn primary next" onClick={() => to(i + 1)}>Next</button>
          </>
        )}
      </div>
    </div>
  )
}

/* ---------- the full page, from Settings ---------- */

function Row({ u, isNew }: { u: Update; isNew?: boolean }) {
  return (
    <div className="wn-row">
      <UpdateIcon u={u} />
      <div className="grow">
        <p className="wn-row-t"><span>{u.title}</span>{isNew && <span className="wn-new">New</span>}<span className="wn-day">{shortDate(u.date)}</span></p>
        <p className="wn-row-d">{u.short ?? u.text}</p>
        {u.to && u.go && <Link to={u.to} className="wn-go">{u.go}<I.chev size={10} /></Link>}
      </div>
    </div>
  )
}

export default function WhatsNewPage() {
  const markSeen = useMarkSeen()
  useEffect(() => { markSeen() }, [])  // eslint-disable-line react-hooks/exhaustive-deps
  const r = LATEST
  const newest = [...r.highlights, ...r.more].reduce((a, b) => (b.date > a ? b.date : a), '')
  return (
    <main className="page">
      <div className="topbar">
        <Link to="/settings" className="pill-back"><I.back /><span>Settings</span></Link>
      </div>
      <div>
        <h1 className="large-title">What's new</h1>
        <p className="lede" style={{ fontSize: 15 }}>{r.range}</p>
      </div>
      <div className="wn-hero">
        <span className="wn-blob a" />
        <span className="n">{r.highlights.length + r.more.length}</span>
        <span className="grow"><b>updates this week</b><small>{r.summary}</small></span>
      </div>
      <section className="section">
        <p className="lbl">Biggest</p>
        <div className="list">{r.highlights.map((u) => <Row key={u.key} u={u} isNew={u.date === newest} />)}</div>
      </section>
      <section className="section">
        <p className="lbl">Also new</p>
        <div className="list">{r.more.map((u) => <Row key={u.key} u={u} isNew={u.date === newest} />)}</div>
      </section>
    </main>
  )
}

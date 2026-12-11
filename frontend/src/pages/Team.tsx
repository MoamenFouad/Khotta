import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Summary } from '../api'
import { Avatar, I, Spinner, personColor } from '../components'
import { useApp } from '../store'

const DAY = ['S', 'M', 'T', 'W', 'T', 'F', 'S']

export default function Team() {
  const { team, refreshTeam, me, toast } = useApp()
  const nav = useNavigate()
  const [summary, setSummary] = useState<Summary | null>(null)

  useEffect(() => {
    refreshTeam()
    api<Summary>('/api/team/summary').then(setSummary).catch((e) => toast(e.message))
  }, [refreshTeam, toast])

  const [roasting, setRoasting] = useState<number | null>(null)
  async function roast(id: number, name: string) {
    setRoasting(id)
    try {
      const r = await api<{ text: string }>(`/api/team/${id}/roast`, { method: 'POST' })
      toast(`Sent to ${name.split(' ')[0]}: ${r.text}`)
    } catch (e) { toast((e as Error).message) } finally { setRoasting(null) }
  }

  if (!team) return <main className="page"><Spinner /></main>

  const max = Math.max(1, ...team.people.map((p) => p.open))
  const avg = team.people.reduce((s, p) => s + p.open, 0) / Math.max(1, team.people.length)
  const heaviest = [...team.people].sort((a, b) => b.open - a.open)[0]
  const lightest = [...team.people].sort((a, b) => a.open - b.open)[0]
  const unbalanced = heaviest && lightest && heaviest.id !== lightest.id && heaviest.open - lightest.open >= 2
  const t = summary?.team
  const delta = t ? t.finished_week - t.finished_prev_week : 0
  const days = summary?.hours_by_day || []
  const dayMax = Math.max(4, ...days.map((d) => Object.values(d.hours).reduce((a, b) => a + b, 0)))

  async function share() {
    const text = `Join our team on Khotta: ${location.origin} with the team code ${team!.team.invite_code}`
    try {
      if (navigator.share) await navigator.share({ title: 'Khotta', text })
      else { await navigator.clipboard?.writeText(text); toast('Invite copied') }
    } catch { /* closed the share sheet */ }
  }

  return (
    <main className="page">
      <div className="topbar"><div className="right"><button className="round-btn" onClick={share} aria-label="Invite someone"><I.personAdd /></button></div></div>
      <header style={{ marginTop: -12 }}>
        <p className="eyebrow">This week</p>
        <h1 className="large-title">Team</h1>
      </header>

      {t && (
        <div className="tiles">
          <div className="tile"><span className="cap">Finished</span><span className="num">{t.finished_week}</span>
            <span className={`note ${delta > 0 ? 'up' : ''}`}>{delta > 0 ? `↑ ${delta} vs last week` : delta < 0 ? `↓ ${-delta} vs last week` : 'Same as last week'}</span></div>
          <div className="tile"><span className="cap">On time</span><span className="num">{t.on_time_pct === null ? 'n/a' : `${t.on_time_pct}%`}</span>
            <span className="note">{t.late_week ? `${t.late_week} late` : 'None late'}</span></div>
          <div className="tile"><span className="cap">Open</span><span className="num">{t.open}</span>
            <span className="note">{t.unassigned ? `${t.unassigned} unassigned` : 'All assigned'}</span></div>
        </div>
      )}

      {days.length > 0 && (
        <div className="card">
          <div className="row-between"><h2 style={{ fontSize: 17, fontWeight: 600 }}>Hours due per day</h2><span style={{ fontSize: 13, color: 'var(--label2)' }}>Next 7 days</span></div>
          <div className="chart" role="img" aria-label={days.map((d) => `${d.date}: ${Object.values(d.hours).reduce((a, b) => a + b, 0)} hours`).join(', ')}>
            {days.map((d) => (
              <div key={d.date} className="col">
                {team.people.map((p) => d.hours[String(p.id)] ? (
                  <i key={p.id} style={{ height: `${(d.hours[String(p.id)] / dayMax) * 100}%`, background: personColor(p.id) }} />
                ) : null)}
              </div>
            ))}
          </div>
          <div className="chart-labels">{days.map((d, i) => <span key={d.date} className={i === 0 ? 'today' : ''}>{DAY[new Date(d.date + 'T12:00').getDay()]}</span>)}</div>
          <div className="legend" style={{ fontSize: 13 }}>{team.people.map((p) => <span key={p.id}><i style={{ background: personColor(p.id), width: 9, height: 9 }} />{p.name.split(' ')[0]}</span>)}</div>
          <p style={{ fontSize: 13, color: 'var(--label2)' }}>Tasks without an estimate count as 1 hour.</p>
        </div>
      )}

      <section className="section" style={{ gap: 6 }}>
        <h3 className="group-header">People</h3>
        <div className="list">
          {team.people.map((p) => {
            const heavy = p.open > avg * 1.4 && p.open >= 3
            const bits = [p.overdue ? `${p.overdue} overdue` : '', p.in_progress ? `${p.in_progress} in progress` : '', p.hours ? `about ${p.hours} h of work` : ''].filter(Boolean)
            return (
              <div key={p.id} className="person">
                <Avatar id={p.id} name={p.name} size={44} />
                <div className="info">
                  <div className="row-between"><span>{p.name}{p.id === me?.id && <span style={{ color: 'var(--label2)' }}> (you)</span>}</span><span style={{ fontSize: 15, fontWeight: 600 }}>{p.open} open</span></div>
                  <div className="bar"><i style={{ width: `${(p.open / max) * 100}%`, background: heavy ? '#E8912D' : '#4A63A8' }} /></div>
                  <span className={`line2 ${heavy || p.overdue ? 'warn' : ''}`}>{heavy ? 'More than the others. ' : ''}{bits.join(', ') || (p.open ? 'On track' : 'Free')}{quietFor(p.last_active, p.open)}</span>
                </div>
                {p.roast_ok && p.open > 0 && (
                  <button className="roast-btn" onClick={() => roast(p.id, p.name)} disabled={roasting === p.id}
                    aria-label={`Roast ${p.name}`} title={`Roast ${p.name.split(' ')[0]}`}>🔥</button>
                )}
              </div>
            )
          })}
        </div>
      </section>

      {unbalanced && (
        <button className="rebalance" onClick={() => nav(`/assistant?q=${encodeURIComponent('Rebalance our open tasks so the load is fair. Suggest who should take what.')}`)}>
          <span className="ic"><I.sparkle size={24} /></span>
          <span style={{ flex: 1 }}><span className="t">Rebalance the week</span>
            <span className="s">{heaviest.name.split(' ')[0]} has {heaviest.open}, {lightest.name.split(' ')[0]} has {lightest.open}. Ask the assistant to even it out.</span></span>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7" /></svg>
        </button>
      )}

      <section className="section" style={{ gap: 6 }}>
        <h3 className="group-header">Invite</h3>
        <div className="list">
          <button className="row" onClick={() => { navigator.clipboard?.writeText(team.team.invite_code); toast('Code copied') }}>
            <span className="grow">Team Code</span><span className="value mono">{team.team.invite_code}</span>
          </button>
          <button className="row link" onClick={share}><I.share />Share Invite</button>
        </div>
        <p className="footnote">New teammates sign up with this code. {team.people.length === 1 ? 'Just you so far.' : `${team.people.length} people on the team now.`}</p>
      </section>
    </main>
  )
}


/** ", quiet for 3 days" when someone with open tasks hasn't touched anything in a while. */
function quietFor(last: string | null, open: number): string {
  if (!open || !last) return ''
  const days = Math.floor((Date.now() - Date.parse(last)) / 86400000)
  return days >= 2 ? ` · quiet for ${days} days` : ''
}

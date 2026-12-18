import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, type Summary } from '../api'
import { Avatar, I, Spinner } from '../components'
import { useApp } from '../store'

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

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

  const heaviest = [...team.people].sort((a, b) => b.open - a.open)[0]
  const lightest = [...team.people].sort((a, b) => a.open - b.open)[0]
  const unbalanced = heaviest && lightest && heaviest.id !== lightest.id && heaviest.open - lightest.open >= 2
  const t = summary?.team
  const days = summary?.hours_by_day || []

  async function share() {
    const text = `Join our team on Khotta: ${location.origin} with the team code ${team!.team.invite_code}`
    try {
      if (navigator.share) await navigator.share({ title: 'Khotta', text })
      else { await navigator.clipboard?.writeText(text); toast('Invite copied') }
    } catch { /* closed the share sheet */ }
  }

  const tone = (id: number) => `tone${Math.max(0, team.people.findIndex((p) => p.id === id)) % 5}`
  const limit = 4 * Math.max(1, team.people.length)
  const scale = Math.max(limit * 1.15, ...days.map((d) => Object.values(d.hours).reduce((a, b) => a + b, 0)))
  const weekLabel = (() => {
    const now = new Date(); const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 1) % 7)); const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6)
    const m = (d: Date) => d.toLocaleDateString('en-GB', { month: 'long' })
    return m(start) === m(end) ? `This week, ${start.getDate()} to ${end.getDate()} ${m(end)}` : `This week, ${start.getDate()} ${m(start)} to ${end.getDate()} ${m(end)}`
  })()
  const avgHours = team.people.reduce((a, p) => a + p.hours, 0) / Math.max(1, team.people.length)
  const online = (last: string | null) => !!last && Date.now() - new Date(last).getTime() < 5 * 60 * 1000

  return (
    <main className="page">
      <div className="page-head" style={{ marginTop: 8 }}>
        <div>
          <h1 className="large-title">Team</h1>
          <p className="eyebrow" style={{ marginTop: 4 }}>{weekLabel}</p>
        </div>
        <button className="round-btn" onClick={share} aria-label="Invite someone"><I.plus /></button>
      </div>

      {t && (
        <div className="tiles two">
          <div className="tile">
            <span className="num">{t.finished_week}</span>
            <span className="cap">{t.finished_week === 1 ? 'Task' : 'Tasks'} finished{t.on_time_pct !== null ? `, ${t.on_time_pct}% on time` : ''}</span>
          </div>
          <div className="tile hero-tile">
            <span className="num">{t.due_week_done}<small>/{t.due_week_total}</small></span>
            <span className="cap">Done of {t.due_week_total === 1 ? 'the task' : 'the tasks'} due this week</span>
            <span className="pbar light" aria-hidden="true"><i style={{ width: `${t.due_week_total ? (t.due_week_done / t.due_week_total) * 100 : 0}%` }} /></span>
          </div>
        </div>
      )}

      {days.length > 0 && (
        <div className="card">
          <div className="row-between"><span className="t" style={{ fontWeight: 600 }}>Hours due per day</span><span className="s">Limit 4 h each</span></div>
          <div className="chart2" role="img" aria-label={days.map((d) => `${d.date}: ${Object.values(d.hours).reduce((a, b) => a + b, 0)} hours`).join(', ')}>
            <span className="limit" style={{ bottom: `${(limit / scale) * 100}%` }} />
            {days.map((d) => (
              <div key={d.date} className="col">
                {team.people.map((p) => d.hours[String(p.id)] ? (
                  <i key={p.id} className={tone(p.id)} style={{ height: `${(d.hours[String(p.id)] / scale) * 100}%` }} />
                ) : null)}
              </div>
            ))}
          </div>
          <div className="chart-labels">{days.map((d, i) => <span key={d.date} className={i === 0 ? 'today' : ''}>{DAY[new Date(d.date + 'T12:00').getDay()]}</span>)}</div>
          <div className="legend2">{team.people.map((p) => <span key={p.id}><i className={tone(p.id)} />{p.id === me?.id ? 'You' : p.name.split(' ')[0]}</span>)}</div>
        </div>
      )}

      <section className="section">
        <p className="lbl">People</p>
        <div className="list">
          {team.people.map((p) => {
            const heavy = p.hours > avgHours * 1.4 && p.hours >= 6
            const tasks = `${p.open} ${p.open === 1 ? 'task' : 'tasks'}`
            const line = [online(p.last_active) ? 'Online' : '', p.overdue ? `${p.overdue} late` : '', tasks].filter(Boolean).join(', ')
            return (
              <div key={p.id} className="row person2">
                <span className={online(p.last_active) ? 'av-on' : undefined}><Avatar id={p.id} name={p.name} size={40} /></span>
                <span className="grow">
                  <span className="t one-line">{p.id === me?.id ? `${p.name.split(' ')[0]} (you)` : p.name}</span>
                  <span className={`s one-line ${p.overdue ? 'late' : ''}`}>{line}{quietFor(p.last_active, p.open)}</span>
                </span>
                {p.roast_ok && p.open > 0 && (
                  <button className="roast-btn" onClick={() => roast(p.id, p.name)} disabled={roasting === p.id}
                    aria-label={`Roast ${p.name}`} title={`Roast ${p.name.split(' ')[0]}`}>🔥</button>
                )}
                <span className={`hrs ${heavy ? 'late' : ''}`}>{p.hours ? `${Math.round(p.hours)} h` : 'Free'}</span>
              </div>
            )
          })}
        </div>
      </section>

      {team.people.length > 1 && (
        <button className="btn" style={{ width: '100%' }} onClick={() => nav(`/assistant?q=${encodeURIComponent('Rebalance our open tasks so the load is fair. Suggest who should take what.')}`)}>
          <I.sparkle size={16} color="currentColor" />Rebalance the week
        </button>
      )}
      {unbalanced && <p className="footnote" style={{ marginTop: -8 }}>{heaviest.name.split(' ')[0]} has {heaviest.open} open, {lightest.name.split(' ')[0]} has {lightest.open}.</p>}

      <section className="section">
        <p className="lbl">Invite</p>
        <div className="list">
          <button className="row" onClick={() => { navigator.clipboard?.writeText(team.team.invite_code); toast('Code copied') }}>
            <span className="grow">Team code</span><span className="value mono">{team.team.invite_code}</span>
          </button>
          <button className="row link" onClick={share}><I.share />Share invite</button>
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
  return days >= 2 ? `, quiet for ${days} days` : ''
}

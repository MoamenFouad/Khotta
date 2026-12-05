import { useEffect } from 'react'
import { Avatar, Spinner } from '../components'
import { useApp } from '../store'
import { plural } from '../util'

export default function Team() {
  const { team, refreshTeam, me, toast } = useApp()
  useEffect(() => { refreshTeam() }, [refreshTeam])
  if (!team) return <main className="page"><Spinner /></main>

  const max = Math.max(1, ...team.people.map((p) => p.open))
  const avg = team.people.reduce((s, p) => s + p.open, 0) / Math.max(1, team.people.length)

  return (
    <main className="page">
      <header className="page-head"><h1>Team</h1></header>
      <p className="lede">Open tasks per person, across every active project.</p>

      <ul className="load-list">
        {team.people.map((p) => {
          const heavy = p.open > avg * 1.5 && p.open >= 3
          return (
            <li key={p.id} className={heavy ? 'heavy' : ''}>
              <div className="load-top">
                <Avatar id={p.id} name={p.name} size={36} />
                <div className="grow">
                  <p className="load-name">{p.name}{p.id === me?.id ? ' (you)' : ''}</p>
                  <p className="load-sub">
                    {p.open} open
                    {p.in_progress > 0 && `, ${p.in_progress} in progress`}
                    {p.overdue > 0 && <span className="danger-text">, {p.overdue} overdue</span>}
                    {p.hours > 0 && `, about ${p.hours}h of work`}
                  </p>
                </div>
              </div>
              <span className="load-bar"><i style={{ width: `${(p.open / max) * 100}%` }} /></span>
              {heavy && <p className="load-note">Carrying more than the rest of the team</p>}
            </li>
          )
        })}
      </ul>
      {team.unassigned > 0 && <p className="lede">{plural(team.unassigned, 'task')} still {team.unassigned === 1 ? 'has' : 'have'} no assignee.</p>}

      <section className="invite">
        <h2>Invite someone</h2>
        <p>They sign up with this team code:</p>
        <button className="code" dir="ltr" onClick={() => { navigator.clipboard?.writeText(team.team.invite_code); toast('Code copied') }}>
          {team.team.invite_code}
        </button>
      </section>
    </main>
  )
}

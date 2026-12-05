import { useEffect } from 'react'
import { Avatar, Spinner } from '../components'
import { useApp } from '../store'

export default function Team() {
  const { team, refreshTeam, me, toast } = useApp()
  useEffect(() => { refreshTeam() }, [refreshTeam])
  if (!team) return <main className="page"><Spinner /></main>

  const max = Math.max(1, ...team.people.map((p) => p.open))
  const avg = team.people.reduce((s, p) => s + p.open, 0) / Math.max(1, team.people.length)

  return (
    <main className="page">
      <header className="page-head"><h1>الفريق</h1></header>
      <p className="lede">مين عليه كام تاسك مفتوحة في كل المشاريع.</p>

      <ul className="load-list">
        {team.people.map((p) => {
          const heavy = p.open > avg * 1.5 && p.open >= 3
          return (
            <li key={p.id} className={heavy ? 'heavy' : ''}>
              <div className="load-top">
                <Avatar id={p.id} name={p.name} size={36} />
                <div className="grow">
                  <p className="load-name">{p.name}{p.id === me?.id ? ' (انت)' : ''}</p>
                  <p className="load-sub">
                    {p.open} مفتوحة
                    {p.in_progress > 0 && `، ${p.in_progress} شغال فيها`}
                    {p.overdue > 0 && <span className="danger-text">، {p.overdue} متأخرة</span>}
                    {p.hours > 0 && `، حوالي ${p.hours} ساعة`}
                  </p>
                </div>
              </div>
              <span className="load-bar"><i style={{ width: `${(p.open / max) * 100}%` }} /></span>
              {heavy && <p className="load-note">عليه ضغط أكتر من الباقيين</p>}
            </li>
          )
        })}
      </ul>
      {team.unassigned > 0 && <p className="lede">فيه {team.unassigned} تاسك لسه محدش متعين عليها.</p>}

      <section className="invite">
        <h2>ضيف حد للفريق</h2>
        <p>يعمل حساب بالكود ده:</p>
        <button className="code" dir="ltr" onClick={() => { navigator.clipboard?.writeText(team.team.invite_code); toast('الكود اتنسخ') }}>
          {team.team.invite_code}
        </button>
      </section>
    </main>
  )
}

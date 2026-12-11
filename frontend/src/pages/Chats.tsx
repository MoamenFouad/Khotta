import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, type Project } from '../api'
import { I, Spinner } from '../components'
import { useApp } from '../store'

/** Chats: Khotta pinned first, then a chat for each project. */
export default function Chats() {
  const { toast } = useApp()
  const [projects, setProjects] = useState<Project[] | null>(null)

  useEffect(() => {
    api<Project[]>('/api/projects').then(setProjects).catch((e) => { toast(e.message); setProjects([]) })
  }, [toast])

  return (
    <main className="page">
      <h1 className="large-title" style={{ marginTop: 44 }}>Chats</h1>

      <section className="section">
        <h3 className="group-header">Pinned</h3>
        <div className="list">
          <Link to="/assistant" className="chat-row">
            <span className="khotta-mark" aria-hidden="true"><i /><i /><i /><b /></span>
            <span className="grow">
              <span className="name">Khotta</span>
              <span className="last">Plan, move and remind, by voice or text</span>
            </span>
            <span className="chev"><I.chev /></span>
          </Link>
        </div>
      </section>

      <section className="section">
        <h3 className="group-header">Projects</h3>
        {!projects ? <Spinner /> : projects.length === 0 ? (
          <p className="footnote">Your projects show up here.</p>
        ) : (
          <div className="list">
            {projects.map((p) => (
              <Link key={p.id} to={`/projects/${p.id}`} className="chat-row">
                <span className="proj-ic" style={{ width: 48, height: 48, fontSize: 19 }}>{p.name.trim()[0]?.toUpperCase()}</span>
                <span className="grow">
                  <span className="name">{p.name}</span>
                  <span className="last">Open the project</span>
                </span>
                <span className="chev"><I.chev /></span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </main>
  )
}

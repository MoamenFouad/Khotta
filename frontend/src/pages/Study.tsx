import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { api, type QuizQ, type Study as StudyT, type StudySource } from '../api'
import { I, Spinner } from '../components'
import { useApp } from '../store'

const ACCEPT = '.pdf,.pptx,.docx,.txt,.md'

function examLine(iso: string | null) {
  if (!iso) return null
  const d = new Date(iso)
  const days = Math.ceil((d.getTime() - Date.now()) / 86400000)
  const when = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  if (days < 0) return `Deadline was ${when}`
  if (days === 0) return `Exam or deadline today`
  return `${days} day${days === 1 ? '' : 's'} left, ${when}`
}

/** "TCP uses a handshake [1]." with the [1] as a tappable chip. */
function Cited({ text, onSource }: { text: string; onSource: (n: number) => void }) {
  return (
    <>
      {text.split(/\n{2,}|\n(?=[-•\d])/).map((para, i) => (
        <p key={i} dir="auto">
          {para.split(/(\[\d+\])/).map((bit, j) => {
            const m = /^\[(\d+)\]$/.exec(bit)
            return m ? <button key={j} className="cite" onClick={() => onSource(Number(m[1]))} aria-label={`Source ${m[1]}`}>{m[1]}</button> : bit
          })}
        </p>
      ))}
    </>
  )
}

/** Course material for a project: add the slides, ask them anything, and take quizzes checked against them. */
export default function Study() {
  const { id } = useParams()
  const pid = Number(id)
  const { me, toast } = useApp()
  const [data, setData] = useState<StudyT | null>(null)
  const [adding, setAdding] = useState(false)
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [answer, setAnswer] = useState<{ q: string; answer: string; sources: StudySource[] } | null>(null)
  const [openSource, setOpenSource] = useState<number | null>(null)
  const [count, setCount] = useState(5)
  const [topic, setTopic] = useState('')
  const [quizzing, setQuizzing] = useState(false)
  const [quiz, setQuiz] = useState<{ questions: QuizQ[]; checked: boolean } | null>(null)
  const [picked, setPicked] = useState<Record<number, number>>({})
  const fileInput = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    try { setData(await api<StudyT>(`/api/projects/${pid}/study`)) } catch (e) { toast((e as Error).message) }
  }, [pid, toast])
  useEffect(() => { load() }, [load])

  async function add(f: File | undefined) {
    if (!f) return
    setAdding(true)
    const form = new FormData()
    form.append('file', f, f.name)
    try {
      await api(`/api/projects/${pid}/study/materials`, { form })
      toast(`Added ${f.name}`)
      load()
    } catch (e) { toast((e as Error).message) } finally { setAdding(false) }
  }
  async function remove(mid: number) {
    try { await api(`/api/projects/${pid}/study/materials/${mid}`, { method: 'DELETE' }); load() } catch (e) { toast((e as Error).message) }
  }
  async function ask() {
    const q = question.trim()
    if (!q || asking) return
    setAsking(true)
    setOpenSource(null)
    try {
      const r = await api<{ answer: string; sources: StudySource[] }>(`/api/projects/${pid}/study/ask`, { body: { question: q } })
      setAnswer({ q, ...r })
      setQuestion('')
    } catch (e) { toast((e as Error).message) } finally { setAsking(false) }
  }
  async function makeQuiz() {
    setQuizzing(true)
    setPicked({})
    try {
      setQuiz(await api(`/api/projects/${pid}/study/quiz`, { body: { count, topic } }))
    } catch (e) { toast((e as Error).message) } finally { setQuizzing(false) }
  }

  if (!data) return <main className="page"><Spinner /></main>
  const has = data.materials.length > 0
  const exam = examLine(data.exam_at)
  const answered = quiz ? Object.keys(picked).length : 0
  const right = quiz ? quiz.questions.filter((q, i) => picked[i] === q.answer).length : 0

  return (
    <main className="page study">
      <div className="nav-bar">
        <Link to={`/projects/${pid}`} className="pill-back"><I.back /><span>Project</span></Link>
        <h1>Study</h1>
        <span />
      </div>

      <div className="study-head">
        <h2 className="one-line">{data.name}</h2>
        {exam && <p className="s"><i className="exam-dot" aria-hidden="true" />{exam}</p>}
      </div>

      <section className="section">
        <p className="lbl">Course material</p>
        <div className="list">
          {data.materials.map((m) => (
            <div key={m.id} className="row">
              <span className="mat-ic"><I.doc size={18} /></span>
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="t one-line" style={{ display: 'block' }}>{m.filename}</span>
                <span className="s">{m.kind}{m.added_by ? `, added by ${m.user_id === me?.id ? 'you' : m.added_by}` : ''}</span>
              </span>
              <button className="round-btn" aria-label={`Remove ${m.filename}`} onClick={() => remove(m.id)}><I.trash size={16} /></button>
            </div>
          ))}
          <button className="row add-row" onClick={() => fileInput.current?.click()} disabled={adding}>
            <span className="mat-ic add">{adding ? <span className="spin-dot sm" /> : <I.plus size={18} />}</span>
            <span className="t">{adding ? 'Reading it…' : has ? 'Add more slides' : 'Add the slides'}</span>
          </button>
        </div>
        <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={(e) => { add(e.target.files?.[0]); e.target.value = '' }} />
        <p className="footnote">PDF, PowerPoint (.pptx), Word (.docx) or text. Everyone in the project shares them. Files sent in the chat can be added from there too.</p>
      </section>

      {has && <>
        <section className="section">
          <p className="lbl">Ask your slides</p>
          <form className="ask-box" onSubmit={(e) => { e.preventDefault(); ask() }}>
            <textarea value={question} onChange={(e) => setQuestion(e.target.value)} dir="auto" rows={2}
              placeholder="eh el far2 ben TCP w UDP?" aria-label="Your question"
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); ask() } }} />
            <button className="btn primary" disabled={!question.trim() || asking}>{asking ? 'Reading your slides…' : 'Ask'}</button>
          </form>
          {answer && (
            <div className="card answer-card">
              <p className="q" dir="auto">{answer.q}</p>
              <div className="a"><Cited text={answer.answer} onSource={(n) => setOpenSource(openSource === n ? null : n)} /></div>
              {answer.sources.length > 0 && (
                <div className="srcs">
                  {answer.sources.filter((s) => s.cited || openSource === s.n).map((s) => (
                    <button key={s.n} className={`src ${openSource === s.n ? 'open' : ''}`} onClick={() => setOpenSource(openSource === s.n ? null : s.n)}>
                      <span className="n">{s.n}</span>
                      <span className="grow" style={{ minWidth: 0 }}>
                        <span className="w one-line">{s.where}</span>
                        {openSource === s.n && <span className="snip" dir="auto">{s.snippet}…</span>}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        <section className="section">
          <p className="lbl">Quiz me</p>
          <div className="card quiz-setup">
            <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Topic (optional), like routing" aria-label="Quiz topic" dir="auto" />
            <div className="seg" role="radiogroup" aria-label="Questions">
              {[5, 10].map((n) => <button key={n} role="radio" aria-checked={count === n} className={count === n ? 'on' : ''} onClick={() => setCount(n)}>{n} questions</button>)}
            </div>
            <button className="btn primary" onClick={makeQuiz} disabled={quizzing}>{quizzing ? 'Writing and checking…' : quiz ? 'New quiz' : 'Start'}</button>
          </div>

          {quiz && (
            <div className="quiz">
              {quiz.questions.map((q, i) => {
                const pick = picked[i]
                const done = pick !== undefined
                return (
                  <div key={i} className="card qcard">
                    <p className="qn">Question {i + 1} of {quiz.questions.length}</p>
                    <p className="qt" dir="auto">{q.question}</p>
                    <div className="opts">
                      {q.options.map((o, j) => (
                        <button key={j} disabled={done} onClick={() => setPicked({ ...picked, [i]: j })}
                          className={done ? (j === q.answer ? 'right' : j === pick ? 'wrong' : 'dim') : ''}>
                          <span className="k">{'ABCD'[j]}</span><span dir="auto">{o}</span>
                        </button>
                      ))}
                    </div>
                    {done && (
                      <div className={`why ${pick === q.answer ? 'ok' : 'no'}`}>
                        <b>{pick === q.answer ? 'Right.' : `It’s ${'ABCD'[q.answer]}.`}</b> <span dir="auto">{q.explain.replace(/\s*\[\d+\]/g, '')}</span>
                        {q.where && <span className="from">From {q.where}</span>}
                      </div>
                    )}
                  </div>
                )
              })}
              {answered === quiz.questions.length && (
                <div className="card score">
                  <span className="big">{right} of {quiz.questions.length}</span>
                  <span className="s">{right === quiz.questions.length ? 'All right. Try 10, or a harder topic.' : 'Ask your slides about the ones you missed, then try a new quiz.'}</span>
                </div>
              )}
              <p className="footnote">{quiz.checked ? 'Each answer was checked against your slides before you saw it.' : 'Answers come from your slides.'}</p>
            </div>
          )}
        </section>
      </>}
    </main>
  )
}

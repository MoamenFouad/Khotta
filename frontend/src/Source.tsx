import type { ReactNode } from 'react'
import type { Task } from './api'

/* Where an imported task came from: a small line for task rows and a card for the task sheet. */

const g = (size: number, children: ReactNode, fill = false) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill={fill ? 'currentColor' : 'none'}
    stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{children}</svg>
)
export const SrcIcon = {
  github: (s = 14) => g(s, <path d="M12 1.5a10.5 10.5 0 0 0-3.3 20.5c.5.1.7-.2.7-.5v-1.9c-2.9.6-3.5-1.2-3.5-1.2-.5-1.2-1.2-1.5-1.2-1.5-.9-.6.1-.6.1-.6 1 .1 1.6 1.1 1.6 1.1.9 1.6 2.5 1.1 3.1.9.1-.7.4-1.1.6-1.4-2.3-.3-4.8-1.2-4.8-5.2 0-1.1.4-2.1 1.1-2.8-.1-.3-.5-1.4.1-2.8 0 0 .9-.3 2.9 1.1a10 10 0 0 1 5.2 0c2-1.4 2.9-1.1 2.9-1.1.6 1.4.2 2.5.1 2.8.7.7 1.1 1.7 1.1 2.8 0 4-2.5 4.9-4.8 5.2.4.3.7 1 .7 2v2.9c0 .3.2.6.7.5A10.5 10.5 0 0 0 12 1.5Z" />, true),
  issue: (s = 14) => g(s, <><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none" /></>),
  pr: (s = 14) => g(s, <><circle cx="6" cy="5.5" r="2.2" /><circle cx="6" cy="18.5" r="2.2" /><circle cx="18" cy="18.5" r="2.2" /><path d="M6 7.7v8.6M18 16.3V9a3 3 0 0 0-3-3h-4M13 3.5 10.5 6l2.5 2.5" /></>),
  merged: (s = 14) => g(s, <><circle cx="6" cy="5.5" r="2.2" /><circle cx="6" cy="18.5" r="2.2" /><circle cx="18" cy="12" r="2.2" /><path d="M6 7.7v8.6M6 7.7a6 6 0 0 0 9.8 4.3" /></>),
  at: (s = 14) => g(s, <><circle cx="12" cy="12" r="3.5" /><path d="M15.5 12v1.5a2.5 2.5 0 0 0 5 0V12a8.5 8.5 0 1 0-3.3 6.7" /></>),
  classroom: (s = 14) => g(s, <><rect x="3" y="4" width="18" height="13" rx="2" /><path d="M8 21h8M12 17v4M8.5 13a3.5 3.5 0 0 1 7 0" /><circle cx="12" cy="8.5" r="1.8" /></>),
  out: (s = 16) => g(s, <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />),
}

/** What the server keeps about an imported task (Task.external). */
export interface GitHubMeta { repo: string; number: number; kind: 'issue' | 'pr'; state: 'open' | 'closed' | 'merged'; draft?: boolean; reason: string; by?: string | null; author?: string | null; labels?: string[]; comments?: number; additions?: number; deletions?: number }
export interface ClassroomMeta { course: string; type: string; points?: number | null }

const REASON: Record<string, string> = { assign: 'Assigned', review_requested: 'Review requested', mention: 'Mentioned you', team_mention: 'Your team was mentioned', approval_requested: 'Approval requested' }
const WORK: Record<string, string> = { ASSIGNMENT: 'Assignment', SHORT_ANSWER_QUESTION: 'Question', MULTIPLE_CHOICE_QUESTION: 'Question', MATERIAL: 'Material' }
const short = (repo: string) => repo.split('/')[1] || repo

function ghIcon(m: GitHubMeta, size = 14) {
  if (m.reason === 'mention' || m.reason === 'team_mention') return SrcIcon.at(size)
  if (m.kind === 'pr') return m.state === 'merged' ? SrcIcon.merged(size) : SrcIcon.pr(size)
  return SrcIcon.issue(size)
}
function ghState(m: GitHubMeta): { label: string; tone: string } {
  if (m.state === 'merged') return { label: 'Merged', tone: 'purple' }
  if (m.state === 'closed') return { label: 'Closed', tone: '' }
  if (m.draft) return { label: 'Draft', tone: '' }
  return { label: 'Open', tone: 'green' }
}
function crState(done: boolean, late: boolean): { label: string; tone: string } {
  if (done) return { label: 'Turned in', tone: 'green' }  // your part is done when Classroom says you turned it in
  if (late) return { label: 'Missing', tone: 'red' }
  return { label: 'Assigned', tone: 'blue' }
}

/** The row's short line for an imported task, or null for Khotta's own tasks. */
export function sourceBits(task: Task): { icon: ReactNode; text: string; late?: boolean } | null {
  const ex = task.external as (GitHubMeta & ClassroomMeta) | null | undefined
  if (!ex) return null
  if (task.source === 'github') {
    const why = ex.reason === 'mention' && ex.by ? `@${ex.by} mentioned you` : REASON[ex.reason] || 'On GitHub'
    return { icon: <span className="src-glyph">{ghIcon(ex)}</span>, text: `${why}, ${short(ex.repo)} #${ex.number}` }
  }
  const pts = ex.points ? `, ${ex.points} pts` : ''
  return { icon: <span className="src-glyph">{SrcIcon.classroom()}</span>, text: `${WORK[ex.type] || 'Classwork'}${pts}` }
}

/** The card under a task's title in the sheet: where it lives, its state there, and a way back. */
export function SourceCard({ task, done, late }: { task: Task; done: boolean; late: boolean }) {
  const ex = task.external as (GitHubMeta & ClassroomMeta) | null | undefined
  if (!ex) return null
  if (task.source === 'github') {
    const st = ghState(ex)
    const what = `${ex.kind === 'pr' ? 'Pull request' : 'Issue'} #${ex.number}`
    const who = ex.by ? `@${ex.by}` : 'Someone'
    const why = ex.reason === 'review_requested' ? `${who} asked you to review`
      : ex.reason === 'assign' ? `Assigned to you${ex.author ? `, opened by @${ex.author}` : ''}`
      : ex.reason === 'mention' ? `${who} mentioned you`
      : REASON[ex.reason] || 'From your GitHub notifications'
    const facts = [ex.kind === 'pr' && ex.additions != null ? `+${ex.additions} −${ex.deletions ?? 0}` : '',
      ex.comments ? `${ex.comments} comment${ex.comments === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ')
    return (
      <div className="card src-card">
        <div className="src-head">
          <span className="src-logo gh">{SrcIcon.github(18)}</span>
          <span className="src-name"><b>{ex.repo}</b><span>{what}</span></span>
          <span className={`tag ${st.tone}`}><span className="src-glyph">{ghIcon({ ...ex, reason: '' }, 12)}</span>{st.label}</span>
        </div>
        <p className="src-why">{why}{facts && <span>{facts}</span>}</p>
        {ex.labels && ex.labels.length > 0 && <div className="tags src-labels">{ex.labels.map((l) => <span key={l} className="tag">{l}</span>)}</div>}
        {task.external_url && <a className="btn wide src-open" href={task.external_url} target="_blank" rel="noopener noreferrer">Open on GitHub {SrcIcon.out()}</a>}
      </div>
    )
  }
  const st = crState(done, late)
  const kind = `${WORK[ex.type] || 'Classwork'}${ex.points ? `, ${ex.points} points` : ''}`
  return (
    <div className="card src-card">
      <div className="src-head">
        <span className="src-logo cr">{SrcIcon.classroom(18)}</span>
        <span className="src-name"><b>{ex.course}</b><span>{kind}</span></span>
        <span className={`tag ${st.tone}`}>{st.label}</span>
      </div>
      <p className="src-why">From Google Classroom<span>Turning it in on Classroom marks your part done</span></p>
      {task.external_url && <a className="btn wide src-open" href={task.external_url} target="_blank" rel="noopener noreferrer">Open in Classroom {SrcIcon.out()}</a>}
    </div>
  )
}

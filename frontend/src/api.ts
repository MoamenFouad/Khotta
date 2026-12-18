export type Status = 'backlog' | 'todo' | 'in_progress' | 'review' | 'done'
export type Priority = 'low' | 'medium' | 'high' | 'urgent'

export interface Me {
  id: number
  name: string
  email: string
  timezone: string
  brief_hour: number
  ai_auto_approve: boolean
  ai_language: 'en' | 'ar'
  roast_ok: boolean
  roast_level: 'mild' | 'spicy'
  roasts_available: boolean  // false while roasts are paused
  has_password?: boolean     // false for people who joined with Google or Apple
  google?: boolean
  apple?: boolean
  remind_every: number   // hours between reminders, 0 = off
  quiet_start: number    // local hour
  quiet_end: number
  photo_url: string | null  // null shows a letter
  whats_new_seen?: string | null  // newest What's new release this person has seen
  whats_new_unseen?: boolean       // true shows the highlights once (WhatsNew.tsx)
}

export interface Person {
  id: number
  name: string
  email: string
  team_role: string
  open: number
  in_progress: number
  overdue: number
  due_this_week: number
  hours: number
  roast_ok: boolean
  last_active: string | null
  photo_url: string | null
}

export interface Team {
  team: { id: number; name: string; invite_code: string }
  people: Person[]
  unassigned: number
}

export interface Project {
  id: number
  name: string
  description: string
  brief?: string | null
  color: string
  deadline: string | null
  status: 'active' | 'archived'
  my_role: 'admin' | 'member' | null
  members: { user_id: number; role: string }[]
  task_count: number
  done_count: number
  late_count: number        // open tasks past their due time
  photo_url: string | null  // 1200x600 cover for the project page
  thumb_url: string | null  // square, for lists
}

export interface Task {
  id: number
  project_id: number
  title: string
  description: string
  status: Status
  priority: Priority
  assignee_id: number | null
  assignee_ids: number[]
  done_ids: number[]                                        // who finished their part of a shared task
  parts: { user_id: number; done_at: string | null }[]      // only for shared tasks
  due_at: string | null
  estimate_hours: number | null
  start_at: string | null
  position: number
  created_by: number | null
  depends_on: number[]
  blocked: boolean
  created_at: string
  completed_at: string | null
  checklist_total: number
  checklist_done: number
  comment_count: number
  source?: 'classroom' | 'github' | null  // imported from Google Classroom or GitHub
  external_url?: string | null     // the assignment in Classroom, the issue or PR on GitHub
  external?: Record<string, unknown> | null  // details from the source: repo, number, state, course...
}

export interface GitHubStatus { available: boolean; connected: boolean; login: string | null; project_id: number | null; open: number; private: boolean; last_sync: string | null; error: string | null }
export interface GitHubSync { added: number; updated: number; done: number; project_id: number; status: GitHubStatus }

export interface ClassroomStatus { available: boolean; auto_available: boolean; auto: boolean; error: string | null; scopes: string[]; aliases: Record<string, string>; linked: number; skipped: number; tasks: number; last_sync: string | null }
export interface ClassroomCourse { id: string; name: string; section: string; project_id: number | null; skipped: boolean; decided: boolean; suggested_project_id: number | null }
export interface ClassroomSync { added: number; updated: number; done: number; courses: ClassroomCourse[]; auto?: boolean }

export interface ChecklistItem { id: number; text: string; done: boolean; position: number }
export interface Comment { id: number; task_id: number; user_id: number | null; body: string; created_at: string }

export interface TimelineTask {
  id: number
  title: string
  status: Status
  assignee_id: number | null
  assignee_ids?: number[]
  start: string
  end: string
  due_at: string | null
  depends_on: number[]
  estimated: boolean
  squeezed: boolean
  critical: boolean
  late: boolean
  at_risk: boolean
  forecast_end: string | null
}

export interface Timeline {
  tasks: TimelineTask[]
  critical_path: number[]
  forecast_end: string | null
  deadline: string | null
  slack_hours: number | null
  summary: string
}

export interface ProjectDetail {
  project: Project
  members: { id: number; name: string; email: string; role: string }[]
  tasks: Task[]
}

export interface Notice {
  id: number
  kind: string
  title: string
  body: string
  url: string
  read: boolean
  created_at: string
}

export interface Action {
  id: number
  tool: string
  summary: string
  status: 'pending' | 'done' | 'rejected' | 'failed'
  result: string
}

export interface ChatMsg {
  id: number
  role: 'user' | 'assistant'
  content: string
  via_voice: boolean
  created_at: string
  actions: Action[]
  files?: { name: string; kind: string }[]
}

const TOKEN_KEY = 'khotta.token'

export const token = {
  get: () => { try { return localStorage.getItem(TOKEN_KEY) } catch { return null } },
  set: (t: string) => { try { localStorage.setItem(TOKEN_KEY, t) } catch { /* private mode */ } },
  clear: () => { try { localStorage.removeItem(TOKEN_KEY) } catch { /* ignore */ } },
}

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

let onUnauthorized: () => void = () => {}
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn }

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; form?: FormData; headers?: Record<string, string> } = {}): Promise<T> {
  const headers: Record<string, string> = { ...opts.headers }
  const t = token.get()
  if (t) headers.Authorization = `Bearer ${t}`
  let body: BodyInit | undefined
  if (opts.form) body = opts.form
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(opts.body)
  }
  let res: Response
  try {
    res = await fetch(path, { method: opts.method || (body ? 'POST' : 'GET'), headers, body })
  } catch {
    throw new ApiError(0, 'No connection. Check your internet and try again.')
  }
  if (res.status === 401 && t) {
    token.clear()
    onUnauthorized()
  }
  if (!res.ok) {
    let msg = `Something went wrong (${res.status})`
    try {
      const j = await res.json()
      if (typeof j.detail === 'string') msg = j.detail
      else if (Array.isArray(j.detail)) msg = 'Some fields are missing or invalid'
    } catch { /* not json */ }
    throw new ApiError(res.status, msg)
  }
  return res.json() as Promise<T>
}

export interface Summary {
  my: { done_today: number; planned_today: number; open: number; due_today: number; overdue: number; streak: number }
  team: {
    finished_week: number; finished_prev_week: number; due_week_done: number; due_week_total: number
    on_time_pct: number | null; late_week: number; open: number; unassigned: number; review_waiting: number
  }
  hours_by_day: { date: string; hours: Record<string, number> }[]
}

export interface ActivityItem {
  id: number; action: string; detail: string; created_at: string
  user_id: number | null; user_name: string; project_id: number; project_name: string
  task_id: number | null; task_title: string | null
}

/** A project's group chat. */
export interface ChatSettings { khotta: boolean; mode: 'mention' | 'ideas'; ideas: boolean; tasks: boolean; catchup: boolean }
export interface ChatMedia {
  url: string; kind: 'voice' | 'photo' | 'file'; mime: string; filename: string; size: number
  duration: number | null; width: number | null; height: number | null
}
export interface GroupMsg {
  id: number
  user_id: number | null      // null: Khotta wrote it
  khotta: boolean
  asked_by: number | null     // who summoned Khotta
  kind: 'text' | 'voice' | 'photo' | 'file'
  body: string                // text, or a photo's caption, or a file's name
  deleted: boolean
  transcript: string | null   // what a voice note says
  media: ChatMedia | null
  reply: { id: number; user_id: number | null; kind: string; text: string } | null
  reactions: { emoji: string; user_ids: number[] }[]
  created_at: string
  actions: Action[]
}
export interface GroupChat { settings: ChatSettings; muted: boolean; last_read: number; reactions: string[]; messages: GroupMsg[] }
export interface StudySource { n: number; material_id: number; filename: string; page: number; where: string; cited: boolean; snippet: string }
export interface Material { id: number; filename: string; kind: string; pages: number; added_by: string | null; user_id: number | null; created_at: string }
export interface Study { project_id: number; name: string; exam_at: string | null; materials: Material[]; brain: string }
export interface QuizQ { question: string; options: string[]; answer: number; explain: string; source: number; where: string | null }
export interface ChatListItem {
  project_id: number; name: string; thumb_url: string | null
  last: { body: string; who: string; at: string } | null
  unread: number; muted: boolean
}

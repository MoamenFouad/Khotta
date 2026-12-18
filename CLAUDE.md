# Khotta (خطة): guide for Claude

Read this before answering questions about Khotta or changing it. When this file and the code
disagree, the code wins: read the file before describing it, and fix this file in the same change.

## What it is

A team planner installed on the phone as a PWA (Safari → Add to Home Screen, no App Store).
People talk to an AI assistant in Egyptian Arabic or Franko; it plans projects, splits work into
tasks, sets owners, deadlines and dependencies, and reminds everyone with push notifications.

- Live: https://khotta.onrender.com
- Repo: github.com/MoamenFouad/Khotta, branch `main` (renamed from `kotta`; GitHub redirects the old name)
- Owner: Mo (Moamen Fouad). Team: Mo, Yassin, Nour, mostly computer engineering students at E-JUST.
- Target market if it becomes a product: college students in Egypt.

## Rules for working on it

- **Commits:** author and committer are `MoamenFouad <elsagir2004@gmail.com>` only. No Claude
  co-author line, no "Generated with" line, no other attribution.
- **Writing:** never use em dashes, in code, UI text, docs or replies.
- **Secrets:** never put keys, the database URL, VAPID keys, CRON_SECRET or connector links in
  code, docs, issues, commits or chat. Refer to them by environment variable name only.
- **Language:** the UI is English. The assistant replies in the user's chosen language
  (`ai_language`), understands Egyptian Arabic and Franko, and writes task titles in English.
- **Don't guess.** Before naming an endpoint, field, file or setting, find it in the code.
  Before saying something works, run the tests or the build. If you can't check, say so.
- **Every change ships with tests** in `backend/tests/test_app.py`, and `npm run build` must pass.
- **Database changes are forward-only:** add the column to `models.py` and to `COLUMNS` in
  `backend/app/migrate.py` (it runs at startup after `create_all`). No Alembic yet.
- Pushing to `main` deploys to production on Render, so only push finished, tested work.

## Stack

| Part | Choice |
| --- | --- |
| API | FastAPI, SQLAlchemy 2, Postgres on Neon (SQLite locally and in tests), naive UTC datetimes |
| Auth | Email + password, or Sign in with Google / Apple (ID tokens checked in `social.py`), JWT, team invite code (`INVITE_CODE`) |
| Live | One WebSocket per app (`/api/ws`, `realtime.py`): "chat N changed" and typing; pages then load as usual, with a slow poll as fallback |
| AI | Groq free tier through an OpenAI-compatible API: `openai/gpt-oss-120b` (chat and planning), a Qwen model as fallback, Whisper large v3 and turbo for speech |
| Optional AI | Claude (`ANTHROPIC_API_KEY`): Haiku for quick replies, Sonnet for planning; Groq stays as backup and for speech |
| Push | Web Push with VAPID (`pywebpush`), service worker `frontend/public/sw.js` |
| Web app | React 19, Vite, TypeScript, installable PWA. Look: navy, cream and a little coral, Schibsted Grotesk, light and dark follow the phone |
| Hosting | One Docker service on Render free (Frankfurt), API serves the built PWA. `render.yaml` |
| Scheduler | cron-job.org calls `/api/cron/tick?secret=<CRON_SECRET>` every 30 min and `/api/health` every 14 min to keep it awake |
| CI | `.github/workflows/ci.yml`: backend tests and frontend build on every push |

Environment variable names are in `backend/app/config.py` (for example `DATABASE_URL`, `AI_API_KEY`,
`ANTHROPIC_API_KEY`, `GITHUB_TOKEN`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `INVITE_CODE`,
`JWT_SECRET`, `CRON_SECRET`, `ROASTS_ENABLED`, `DEFAULT_TIMEZONE`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `APPLE_CLIENT_ID`,
`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`).

## Code map

```
backend/app/
  models.py        tables: workspace, user, project, member, task, task_assignees, dependency,
                   checklist, comment, chat, attachment, pending action, notification, reminder log, photo,
                   group message, group read, chat media and group reaction (project group chats), nudge,
                   material and material chunk (course slides for Study), classroom link (Google Classroom class to project), classroom auth (encrypted refresh token),
                   github auth (encrypted GitHub token and the person's GitHub project)
  services.py      business rules: permissions, tasks, assignees, activity log, notifications
  ai.py            assistant: context, tools (TOOLS), approval flow, plan check, reply tidying
  architect.py     "plan a project from an idea": design call, then deterministic scheduling
  planning.py      timeline, critical path, forecast, and check_plan (PM rules for AI plans)
  claude.py        Anthropic Messages API adapter (only used when ANTHROPIC_API_KEY is set)
  files.py         reads attached PDF, Word, PowerPoint, text and images for the assistant
  github.py        reads public repos (README, tree, issues) for planning
  github_sync.py   your GitHub: assigned issues, review requests and mentions as tasks, done when finished there
  scheduler.py     run_tick: task reminders, project deadlines, morning brief, regular reminders, roasts
  roast.py, roast_lines.py   hand-written Franko roasts (paused, see below)
  push.py          notify() saves to the inbox and sends Web Push
  photos.py        photo resizing (Pillow, WebP, no metadata) and signed photo links
  groupchat.py     project group chats: messages, voice notes, photos, files, replies, reactions, unsend,
                   unread, mute, Khotta when summoned, its cards, voice note or message to tasks
  realtime.py      the WebSocket hub: tells project members their chat changed, relays typing
  study.py         course material: split by page or slide, BM25 search, cited answers, checked quizzes
  social.py        Sign in with Google and Apple: verifies the provider's ID token
  classroom.py     Google Classroom deadlines: checks the Google token, imports coursework as tasks
  nudges.py        nudge a teammate about a task, once a day per task and person
  whatsnew.py      LATEST: the newest What's new release id; which release each person has seen
  migrate.py       forward-only column migrations and backfills
  routers/         auth_routes, projects, team, photos, chats, study, classroom, github_routes, assistant, notifications, mcp (AI connector)
backend/tests/test_app.py   all backend tests (pytest)
frontend/src/
  pages/           Today, Projects, ProjectBoard, Study, Chats, GroupChat, ChatInfo, Team, Assistant, Inbox, Profile, Settings, Login,
                   TaskList (/tasks/today|overdue|mine|review: the Today chips as pages)
  QuickAdd.tsx     + on Today: new task with title, project and day
  Agenda.tsx       Today's week strip and agenda groups and times
  TaskSheet.tsx    a task: view (progress, steps, comments) and the edit form (people, dates, deps)
  Timeline.tsx     Gantt view with dependencies and critical path
  components.tsx   shared UI: TaskRow, Avatar, AvatarStack, assigneesOf, Sheet
  api.ts           API types and fetch helper; Rich.tsx renders assistant replies
  useRecorder.ts   mic recording with live transcript snapshots; push.ts for notifications
  realtime.ts      the app's WebSocket: reconnects with backoff, onLive() listeners, sendTyping()
  social.ts        loads Google's and Apple's sign-in scripts and buttons, returns the ID token; classroomToken() and classroomCode() for Classroom
  Classroom.tsx    Settings section for Google Classroom and the class to project picker
  GitHub.tsx       Settings section for GitHub (connect, Check Now, disconnect)
  Source.tsx       imported tasks: the row's source line and the task sheet's source card (GitHub, Classroom)
  whatsNew.ts      What's new releases (words, dates, where each feature lives); WhatsNew.tsx draws the slides and the page
  theme.ts         Appearance choice (System, Light, Dark)
  covers.ts        default project covers (SVG, seeded by project id)
```

## How the main features work

- **Look and navigation.** All colors are CSS variables at the top of `frontend/src/index.css`
  (`:root` for light, `:root[data-theme="dark"]` for dark). Light is the default. Settings →
  Appearance picks Light, Dark or Automatic per device (`theme.ts`, localStorage `khotta.theme`:
  light, dark or system); a small script in `index.html` sets `data-theme` and the theme-color
  before the page draws, and follows the phone only when the choice is Automatic. Each page's top has a slight coral warmth
  (`--wash`, #FDEFE6 light, #0C0A0A dark, fading into `--bg` by 320 px; the status bar color matches
  it). Dark is "Graphite" (Mo's pick, 18 Dec 2026): near-black `--bg` #000000, gray cards #1C1C1E,
  cream text and buttons, navy only on the deadline card (`--hero`), and your own chat bubbles gray
  (`--me`) instead of cream. In dark the tab bar is "deep glass": nearly solid gray with no
  glossy gradient and a faint lens. Use the variables, not hex
  values, so both modes work; in SVG pass theme colors through `style` (for example
  `style={{ stroke: 'var(--link)' }}`), not presentation attributes. Navy (`--tint`, `--hero`) is the
  main color. Coral marks what's urgent, live or Khotta's: `--accent` for shapes (the mic button,
  unread dots and badges, the live dot by "Happening now", the countdown's seconds, late progress
  bars, the Nudge pill) and `--accent-text` (a deeper coral, 4.9:1 on cream) for text (late and
  overdue, @mentions, "New messages", Nudge, the active tab's icon). Never body text in coral. People show a letter on `--sky` until they add a photo. Projects without a photo
  show a default cover from `covers.ts`: 8 flat, curvy patterns times 8 palettes, picked from the
  project id (same cover on every phone; projects made one after another always differ).
  Fixed-width digits (`tabular-nums`) only on the countdown and badges: on all text the font also
  widens commas and colons. The viewport has `maximum-scale=1` so iPhone doesn't zoom into fields. The tab
  bar is Liquid Glass (`.glass`, a sliding `.lens`): Today, Projects, Chats, Team, plus the mic
  for Khotta. Like iOS, press anywhere on it and the lens jumps under the finger and swells; drag
  and it follows, stretching with speed; release springs it onto the nearest tab and opens it
  (pointer events with capture in `TabBar`, `.pressing` and `.dragging` classes; the highlighted
  tab uses `.lit`, because NavLink adds its own `.active`). Taps and the keyboard still work. Today's title row has the bell (Notifications), + (quick add) and your photo
  (Profile); Settings is the gear on Profile. Profile and Settings are separate pages: Profile (`pages/Profile.tsx`) is your photo,
  name, stats (`GET /api/auth/me/stats`), your projects, Change password
  (`POST /api/auth/me/password`, needs the current one unless the account has none yet) and Sign out; Settings is Khotta,
  notifications, appearance, roasts and the AI connector, with a row that opens Profile. Chats (`pages/Chats.tsx`) lists
  Khotta pinned, then each project. Write `-webkit-backdrop-filter` before `backdrop-filter`:
  the minifier keeps only the last of the two.
- **Screens follow the design canvas** ("Khotta UI directions", the NCC2 rows; dark colors are now Graphite, not the canvas's navy NCC2D). Shared pieces:
  cards and lists are 18 px corners with a hairline (`--sep`) instead of a shadow, labels above
  groups are `.lbl` (13 px, medium), titles 28 px, buttons 48 px tall with 12 px corners, one letter
  per person. `TaskRow` is circle, title, one short line (who or "2 of 4 done", status, hours,
  "no slack" for critical-path tasks, "After X" with a lock when waiting) and a compact due time
  (`rowDue`). Tap areas are at least 44 px without changing the look: the 22 px task circle, the
  Today photo and the Settings `.pick` selects get invisible padding. Ticking a task on Today or a
  project shows "Done: X" with Undo (`toast(msg, { label, run })` in `store.tsx`; Undo sends back the
  stage the task had). Empty lists use `Empty` with an icon and one next step (Plan with Khotta, New
  project; `/projects?new=1` opens New project). The Today notifications
  card has Not now, which hides it on that phone for 7 days (localStorage `khotta.pushLater`). A new
  task starts in To do, except from a Board column, which uses that column. Launch (`Shell` in
  `App.tsx`, `boot` in `store.tsx`): a spinner, then after 3 s "Waking Khotta up" (Render free sleeps);
  if `/api/auth/me` fails with anything but 401 the person stays signed in and sees "Can't reach Khotta"
  with Try again (`bootError`, `retryBoot`), never the sign-in screen. Lists that fail to load show
  `LoadError` with Try again; Today, Projects, the project page, task lists and Notifications reload when
  the app comes back to the front after 30 s (`useRefreshOnReturn`). The tab bar hides in the Khotta chat
  and in group chats (`/chats/:id`). The timeline's name column is 140 px with two lines, and it opens up
  to 3 days back when a task is late. Project Activity groups one person's "added" rows within 30 minutes. Today is everything that's yours: the list chips, the week strip (`Agenda.tsx`: the next 7 days with a
  dot per task due, tap a day to see only it, Show all to go back), the countdown card for your next task with
  everyone's part and the project's cover faded in, the rest as an agenda (`TaskRow` with `agenda`: the time
  in a column on the left, "5h late" when overdue, a bar in the cover's main color from `coverColor`, the
  circle on the right; groups Overdue, Today, Tomorrow, weekdays, Later, No due date), then Happening now (teammates' activity in
  the last day). Projects is only the project list. The project page has Chat (with its unread count from
  `GET /api/chats`) and Study as two rows under the people, and its switch is only List, Board and Timeline
  (Apple: a segmented control selects a view, it doesn't navigate). Task titles are 16 px. The project page reads the timeline for its
  "On track, finishes Wed, 1 day early" card. Projects rows use `late_count` from the API.
  The task sheet opens as a view (title, one-line summary, stage switch, everyone's part,
  steps, comments, and Mark my part done / Close for everyone at the bottom); the Edit button opens
  the edit form. Sheets use Cancel and Save text buttons. Every sheet (`Sheet` in `components.tsx`)
  closes like an iPhone sheet: drag it down and it follows the finger, the backdrop lightens
  (`--shade`), and it closes past a third of its height (at most 200 px) or on a flick, otherwise it
  springs back (`dragToClose`, touch only). The drag starts only when the content under the finger
  is scrolled to the top, so long sheets still scroll; tapping the grabber, the backdrop or Escape
  still close it. The board has no move buttons: change
  the stage in the task sheet. The timeline is a name column plus bars: navy for no slack,
  muted for the rest, tan for done, red for late. Team uses tonal navy for people in the chart (tonal gray in dark).
  Notifications: New and Earlier, opening one marks only it read (`POST /api/notifications/{id}/read`),
  "Mark all read" marks the rest; the face is the teammate whose name starts the title. Settings
  rows use `.pick` (a plain select with a chevron). New project: photo, name, deadline, people,
  the idea, then Empty project or Plan it with Khotta (makes the project, then asks Khotta to plan
  inside it). Overdue offers Tomorrow per task and a "Push to tomorrow" hand-off to Khotta.
  Chats: search, Khotta pinned (last message, or how many changes wait for you), then Squads:
  each project's group chat with its last message and unread count. The Khotta chat: header with
  the logo, Khotta's replies beside the logo without a bubble, suggested changes in one card
  with Approve all and Cancel, and a composer of attach, "Message Khotta" and a navy mic that
  turns into send when there's text.

- **Group chats.** Every project has one (`/chats/:id`, `GET/POST /api/projects/{id}/chat`), for
  everyone in the project. Instant updates come over the WebSocket (`realtime.chat_changed` after every
  change; the app then reloads the chat); without it the app polls every 4 s, with it every 30 s. The
  hub lives in one process, which fits one Render instance; more instances need Redis or Postgres
  LISTEN/NOTIFY. Messages have a `kind` (text, voice, photo, file), `reply_to_id`, `reactions` (one per
  person, 8 emoji in `groupchat.REACTIONS`) and `deleted` ("Delete for everyone", author only, drops the
  file). Media: `POST /api/projects/{id}/chat/media` (form: file, kind, caption, reply_to, duration);
  photos are re-encoded to WebP at 1600 px with no metadata; voice notes are written out by Whisper into
  `transcript` (a failed transcript never blocks the note); files up to 15 MB. Media is served from a
  signed link `/api/chat-media/{id}?s=` with Range support (iPhone audio needs it); only images, PDFs and
  audio show inline, everything else downloads as `application/octet-stream` so an uploaded page can't
  run on our site. Press and hold (or right-click) a message for reactions, Reply, Copy, Make tasks from
  this, Add to study material and Delete. `POST .../chat/messages/{mid}/tasks` turns a voice note or a
  long message into a Khotta card of proposed tasks. Opening a chat marks it read
  (`group_reads.last_read_id`) and shows "New messages". Unread counts come from `GET /api/chats`
  and `/api/chats/unread` (the Chats tab badge). Each person can mute a chat; a message pushes to
  everyone else who hasn't muted it, and an @Name mention also lands in that person's inbox.
  Khotta settings live on the project (`chat_khotta`, `chat_mode` mention or ideas, `chat_ideas`,
  `chat_tasks`, `chat_catchup`) and anyone in the project can change them in Chat info. Khotta
  answers when it's in the chat and someone types @Khotta or replies to one of its messages, or in
  "ideas" mode when a planning question comes up and it hasn't spoken in 10 minutes. It talks like a
  friend in the group (`GROUP_SYSTEM`): matches the asker's language and length, answers anything
  (course, code, advice, banter), and only gets the task tools when someone asks for a change
  (`groupchat.WANTS_CHANGES`, or "yes" right after its own offer). Its history includes each card it
  proposed with what happened to it ("added", "skipped"), and a task already in the project or in an
  earlier card is never proposed again (`_known_titles`). It sees only that project
  (`ai.build_context(only_project=...)`), never applies changes on its own in a group: proposals are
  `PendingAction` rows with `group_message_id`, limited to task tools inside the project, and anyone
  in the project approves them (`/api/chat-actions/{id}/approve`, run with the approver's own
  permissions). Catch-up sends it the messages the asker hadn't read. If the AI fails, the person's
  message stays and the app shows the error; nothing is posted for Khotta. Find a time is "Soon".
- **Study.** `/projects/:id/study` (the Study row on the project page, and the book icon in its
  chat). Anyone in the project adds slides (`POST /api/projects/{id}/study/materials`: PDF up to 400
  pages, .pptx, .docx, text), or a file from the chat (`.../materials/from-chat/{mid}`). `study.py`
  splits them by page or slide into `material_chunks` and searches with BM25 (cached per project).
  Ask (`.../study/ask`): finds the slides, rewrites Arabic or Franko questions into English search
  words when the plain search is weak, and answers only from numbered sources with [n] citations,
  saying when the slides don't cover it. Quiz (`.../study/quiz`, 3 to 10 questions, optional topic):
  a forced tool call writes questions, a second strict pass checks each answer against the same
  sources, and questions it can't settle are dropped. Khotta in the group chat also gets matching
  slides as sources when a question clearly fits them. These calls use the smart model (Claude
  Sonnet when `ANTHROPIC_API_KEY` is set). The project deadline shows as the exam date.
- **Sign in with Google and Apple.** `GET /api/auth/providers` says which buttons to show (client
  ids are public). The phone gets an ID token from Google Identity Services or Sign in with Apple JS
  (popup) and sends it to `POST /api/auth/social`; `social.verify` checks the signature against the
  provider's keys, the audience, issuer and expiry. Known sub signs in; a verified email that already
  has an account gets linked (`User.google_sub` / `apple_sub`); someone new gets 409 and the app asks
  for the team code. Social-only accounts have an empty `password_hash`: password sign-in explains
  itself, and Profile offers "Set a password" without a current one. Apple needs a paid Apple
  Developer Program membership, a Services ID with the domain and `https://khotta.onrender.com/login`
  as return URL. Neither has been tried on a real iPhone Home Screen app yet.
- **Google Classroom deadlines.** Settings shows a Google Classroom section when `GOOGLE_CLIENT_ID`
  is set (`Classroom.tsx`). Two read-only scopes: `classroom.courses.readonly` and
  `classroom.coursework.me.readonly` (Google's consent screen settings show the latter under its older
  name `classroom.student-submissions.me.readonly`, so both are accepted, `classroom.ALIASES`).
  **Automatic sync** (when `GOOGLE_CLIENT_SECRET` is also set): Connect opens Google's code client
  popup (`classroomCode` in `social.ts`), `POST /api/classroom/connect` (needs the
  `X-Requested-With: XmlHttpRequest` header) swaps the code for tokens (redirect `postmessage`, then
  the page origin), stores the refresh token encrypted with a Fernet key derived from `JWT_SECRET` in
  `classroom_auth`, and syncs. The cron tick (`classroom.auto_sync` in `run_tick`) syncs each connected
  person every 3 hours, up to 10 people per tick, and sends "New deadline from Classroom" for new open
  work; if Google refuses the refresh token the connection is dropped and the person gets
  "Reconnect Google Classroom". Sync Now posts `/api/classroom/sync` with no token; Stop Automatic Sync
  is `DELETE /api/classroom/connect` (revokes at Google). While the Google app is in Testing, Google
  expires these tokens after 7 days, so the app should be published. **Without the secret**, Sync asks
  for a one-hour access token (`classroomToken`), sends it to `POST /api/classroom/sync`, which checks it
  with tokeninfo and never stores it. Classroom errors are never 401 (the app signs out on 401).
  Each person links each class to a project or skips it (`PUT /api/classroom/links`, `classroom_links`,
  `new_project` makes a project named after the class); a project a teammate linked the class to is
  suggested. Every published coursework item becomes a task (overdue, turned in and undated ones too)
  with `source` "classroom", `external_id` and `external_url`; Classroom due dates are UTC, no time means
  23:59. The same coursework in the same project is one task: another student syncing it joins as an
  assignee. Each sync updates title and due date; TURNED_IN or RETURNED marks only that person's part
  done and RECLAIMED_BY_STUDENT reopens it. Work deleted in Classroom leaves the task alone. A
  university Google Workspace admin may have to trust the client id. `GET /api/classroom` is the status.
  Classroom tasks keep the class name, work type and points in `external_meta` for their card.
- **GitHub.** Settings shows a GitHub section when `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` (a
  GitHub OAuth App, callback `https://khotta.onrender.com/api/github/callback`) are set (`GitHub.tsx`).
  It's an OAuth App because GitHub's notifications API takes no GitHub App or fine-grained token. Connect
  opens GitHub from `POST /api/github/start` (scopes `notifications read:user repo`, a state signed with a
  key from `JWT_SECRET`, good for 15 minutes); GitHub returns to `GET /api/github/callback`, which needs no
  Khotta sign-in (the state says who), swaps the code, stores the token encrypted in `github_auth`, makes
  the project "GitHub <login>" (or finds the one from last time), syncs, and shows a page that tells the
  app (`postMessage`) and closes; the Settings section also reloads when the app comes back to the front.
  A sync (`github_sync.sync`) reads unread notifications with `If-Modified-Since` and turns reasons
  assign, review_requested, mention, team_mention and approval_requested on issues and PRs into tasks
  (`source` "github", `external_id` "owner/repo#n", `external_url`, `external_meta`: repo, number, kind,
  state, reason, who, labels, size; the API link and notification id never leave the server). Two
  searches (open and assigned to you, open PRs waiting for your review) bring in what was already open;
  a task whose item drops out is looked up once and marked done if it was closed, merged, reviewed or
  unassigned. Mentions are done when the item closes (checked every 6 hours) or when you tick them. A
  newer notification reopens a done task. Ticking a GitHub task (`PATCH /api/tasks/{id}` with status done)
  marks its notification read on GitHub. Milestone due dates become due dates. Checks: the cron tick
  (`github_sync.auto_sync`, each person at most every 10 minutes and after GitHub's `X-Poll-Interval`) and
  opening the app (`POST /api/github/refresh`, at most once a minute); both push "Review requested",
  "Assigned to you" or "@x mentioned you" for new ones, the first sync after connecting doesn't. Check
  Now is `POST /api/github/sync`; Disconnect (`DELETE /api/github/connect`) revokes the grant at GitHub
  and keeps the project. If GitHub refuses the token (401) the connection is dropped, the answer is 409
  (never 401) and the cron sends "Reconnect GitHub". `GET /api/github` is the status.
- **Imported tasks look different.** `Source.tsx`: a row shows a small glyph (issue, pull request, @ or
  the Classroom board) and what it is ("Review requested, Khotta #57", "Assignment, 10 pts") instead of
  "You"; the task sheet shows a source card under the title with the repo or class, the number or kind
  and points, a state pill (Open, Draft, Merged, Closed; Assigned, Missing when late, Turned in when your
  part is done), who asked, size and labels, and Open on GitHub or Open in Classroom. API field `external`.
- **Nudge.** Anyone in the project can nudge someone on a task who hasn't finished their part
  (`POST /api/tasks/{id}/nudge {user_id}`, `nudges.py`): from the task sheet's progress card or the
  Today countdown card. One nudge per task and person a day, whoever sends it (429 after that;
  `GET /api/tasks/{id}/nudges` says who's been nudged). The nudged person gets a push and an inbox
  entry like "Nour nudged you: Deep assignment closes in 2 hours and your part is the last one."
  Not yourself, not someone who's done, not someone who isn't on the task.
- **Assistant.** Every change it proposes becomes a pending action the user approves, unless
  "Apply changes right away" is on. Read tools (like reading a GitHub repo) run immediately.
  Plans go through `check_plan` and get one revision round before the user sees them.
- **Planning a project.** `architect.py` asks the model for a design (forced tool call), then code
  schedules it: about 4 focused hours a day per person, load balanced by track, dependencies
  respected, a buffer before the deadline. Tasks marked `together` go to the whole team.
- **Several people on a task.** `task_assignees` holds everyone; `Task.assignee_id` is kept as the
  first (lead) person so older code works. Use `Task.assignee_ids`, `services.assigned_to(uid)` for
  queries, and `services.share_hours(t)`: a shared estimate is split between the people on it.
  API and AI tools accept `assignee_ids` and `assign_all` (everyone in the project).
- **Done is per person on shared tasks.** Each `task_assignees` row has `done_at`. Setting status
  done marks only the caller's part (`services._set_shared_status`); the task's real status becomes
  done when every part is. Others are told, and finished people drop out of reminders, workload and
  "my tasks" (`Task.done_ids`, `Task.pending_ids`, `Task.done_for(uid)`). A project admin can close it
  for everyone with `for_everyone: true`; someone not on the task who isn't an admin gets 403. The
  frontend shows each person their own view with `viewStatus` / `isDoneFor` in `components.tsx`,
  and the task sheet has a Progress section. API task fields: `done_ids`, `parts`.
- **Your lists on Today.** Chips under the date (overdue, due today, to review, mine; only the ones with
  something in them, mine always) each open a page (`pages/TaskList.tsx`, `GET /api/team/tasks/{view}`,
  back goes to Today). They were tiles on Projects until 19 Dec 2026. Counts in `/api/team/summary` and the pages
  both come from `routers/team.py::_my_views`, so they always match, and both use per-person done.
  Needs Review is tasks in Review in projects where you're admin: Approve or Send Back.
- **Quick add.** + on Today opens `QuickAdd.tsx`: a title, one of your active projects (the last one used is
  remembered in localStorage `khotta.lastProject`) and Today, Tomorrow, Next week (same weekday) or No date,
  due 11:59 PM local, assigned to you, through `POST /api/projects/{id}/tasks`. The toast offers Open.
- **Photos.** Your own photo: `PUT/DELETE /api/auth/me/photo`. A project's photo, anyone in the
  project: `PUT/DELETE /api/projects/{id}/photo` (a 1200x600 cover for the project page and a
  256 px square for lists). The phone shrinks a photo to 1600 px before sending
  (`uploadPhoto` in `components.tsx`); the server (`photos.py`) applies EXIF rotation, crops,
  saves WebP without metadata into the `photos` table, and refuses files over 12 MB or 50 MP.
  `User.photo_version` and `Project.photo_version` (0 = none) go into the link, which is signed
  with `JWT_SECRET` so `<img>` tags load it without signing in, and each upload gets a new link
  so phones can cache it forever. API fields: `photo_url` on people, `photo_url` and `thumb_url`
  on projects. The AI connector leaves them out. `Avatar` and `ProjectIcon` show the photo, or a
  letter when there isn't one.
- **Notifications.** Assigned, unblocked, review, sent back, comments and @mentions, 24 h and 2 h before due,
  overdue, project deadline in 3 days and 1 day, morning brief at the hour each person picks.
- **Regular reminders.** Settings → Reminders: off or every 1, 2, 3, 4 or 6 hours (default 4),
  with quiet hours (default 11 PM to 9 AM). Times count from the end of quiet hours. Skipped when
  there's nothing to say, another reminder went out in the last 45 minutes, or the person is
  active in the app. `scheduler.nudges` and `build_nudge`.
- **Roasts are paused.** `ROASTS_ENABLED` is off: no automatic roasts, the Team page 🔥 button is
  hidden, the endpoint answers "coming soon", and Settings shows "Coming soon". Set
  `ROASTS_ENABLED=true` on Render to bring them back. Roast text is hand-written in
  `roast_lines.py`; don't generate roasts with the AI.
- **AI connector.** Settings → AI connector makes a private link `/mcp/<token>` (only a hash is
  stored). It's a standard MCP server (Streamable HTTP, stateless JSON-RPC) that works with
  Claude, ChatGPT, Gemini CLI, Cursor and other MCP clients. Its tools reuse the assistant's.

## Commands

```bash
cd backend && python -m pytest -q                      # backend tests
cd frontend && npx tsc -b && npm run build             # type check and build
cd backend && uvicorn app.main:app --reload            # API on :8000
cd frontend && npm run dev                             # app on :5173, proxies /api
```

## Known limits

- Groq shut down `meta-llama/llama-4-scout-17b-16e-instruct` on July 17, 2026, and no Groq production
  model reads images now, so `AI_VISION_MODEL` fails: reading photos of briefs works only with
  `ANTHROPIC_API_KEY` set (Claude reads them). Slides as PDF or .pptx don't need it.
- The WebSocket hub is in memory in one process. Render free restarts drop sockets; the app reconnects.
- Groq free tier limits: gpt-oss-120b has a small tokens-per-minute budget, so long planning
  calls can hit 429 and fall back to the second model.
- Render free sleeps when idle; the cron ping keeps it awake. Cold starts take about a minute.
- No App Store app. iPhone push works only from the Home Screen app (iOS 16.4 or later).
- Roadmap, handoff notes and screenshot tools: `docs/ROADMAP.md`, `docs/HANDOFF.md`, `tools/`.

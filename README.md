# خطة (Khotta)

A voice-first team planner for small teams, installed on the phone as a PWA.
Talk to it in Egyptian Arabic, it turns what you say into projects, tasks, owners,
deadlines and dependencies, then reminds everyone with push notifications.

## What it does

- **Voice assistant (Egyptian Arabic).** Tap the mic, explain the work. Whisper large v3
  transcribes it, an LLM with tool calling plans it: creates projects, splits work into
  tasks, balances load across the team, sets deadlines with a safety margin, links
  dependencies. Typing is there as a fallback.
- **Plans a project from an idea.** Describe the project (by voice, text, a file or a repo) and a
  planner step designs it like a tech lead: goal, must-haves, what to leave out, architecture,
  milestones, risks and open questions, then a task breakdown with estimates and dependencies.
  Code then does the scheduling: owners balanced by track and workload, about 4 focused hours
  a day each, dependencies respected, and a buffer before the deadline (or longer days, or an
  honest "this doesn't fit"). The design is saved on the project as its brief.
- **Looks like it belongs on your phone.** Navy, cream and a little coral, light and dark mode
  (follow the phone or pick one in Settings), and a Liquid Glass tab bar: Today, Projects, Chats, Team and the mic.
- **Nudge.** Someone's part still open? Tap Nudge under their name. They get a friendly push that says
  which task and how long is left, at most once a day per task.
- **Group chats.** Every project has a chat for its people, with voice notes, photos, files, replies,
  reactions, "Delete for everyone", typing dots and instant delivery. Type @Khotta for ideas, a catch-up on
  what you missed, or to turn a plan into tasks that anyone in the chat can add. Mute a chat any time.
- **Voice note to tasks.** Send a voice note (or paste a long message, like a doctor's announcement from
  WhatsApp) and tap "Make tasks from this": Khotta proposes tasks with owners, dates and dependencies, and
  anyone in the project approves them.
- **Study.** Add the course slides to a project once. Ask them questions in English, Arabic or Franko and get
  answers that cite the slide they came from, or take a quiz whose answers were checked against the slides.
- **Sign in with Google or Apple.** Set `GOOGLE_CLIENT_ID` and `APPLE_CLIENT_ID` and the buttons appear.
  New people still need the team code once; an existing email is linked to its account.
- **Photos.** Add your own photo in Settings, and anyone in a project can give it a photo. Until
  then, people and projects show a letter.
- **Roasts 🔥 (coming soon).** Opt-in roasts in Egyptian Franko when someone goes quiet with tasks
  due. Built but paused: Settings shows "Coming soon". Set `ROASTS_ENABLED=true` to turn them back on.
- **Claude as the brain (optional).** Add `ANTHROPIC_API_KEY` in Render's Environment and the
  assistant switches to Claude: Haiku for quick replies, Sonnet for planning (files, repos,
  whole projects). Groq still does speech-to-text and answers if Claude is unavailable.
- **Live transcript.** While you talk, what the assistant hears appears on screen. Stop to check and
  fix the text before sending, or tap Send to send it straight away.
- **Plans from files.** Attach a project brief as PDF, Word, PowerPoint, text or a photo, and the
  assistant plans from its deliverables, requirements and dates. Follow-up messages still see the file.
- **Plans from GitHub repos.** Paste a public repo link and the assistant reads its README,
  file tree and open issues, then proposes a project with tasks based on what's built and
  what's missing. Add `GITHUB_TOKEN` (optional) to go past GitHub's 60 reads an hour.
- **Timeline and critical path.** Each project has List, Board and Timeline views. The timeline
  shows every task on the calendar with its dependencies, marks the longest chain, and forecasts
  when the work really ends compared with the deadline.
- **Several people on one task.** Tap people in the task sheet, or Everyone for the whole project.
  A shared estimate is split between them in workload numbers, and everyone gets the notifications.
- **Checklists and comments.** Small steps inside a task, and comments with @mentions that notify people.
- **A PM check on AI plans.** Before a plan reaches you, the server checks it for vague tasks,
  missing estimates, impossible dates, overloaded people and broken dependencies, and the AI fixes them.
- **AI connector.** Settings → AI connector makes a private link to a standard MCP server. Add it in
  Claude, ChatGPT, Gemini CLI, Cursor or VS Code, and that AI can read and edit your projects as you.
- **Approve or auto-run.** By default every change the assistant proposes waits for your
  approval card. Settings has a switch to let it act right away.
- **Pipeline per project.** Backlog → To do → In progress → Review → Done, with
  "must finish before" dependencies and a blocked flag.
- **Roles per project.** Admins edit the project and manage people; members work on tasks.
- **Notifications.** Push + in-app inbox for: task assigned to you, task waiting for review
  (to admins), task unblocked, 24h and 2h before a due time, overdue, project deadline in
  3 days / 1 day, and a morning brief at the hour you pick.
- **Regular reminders.** Settings → Reminders: every 1 to 6 hours or off, with quiet hours at night.
  Each one lists your overdue, due-soon and in-progress tasks, and is skipped when there's nothing to say.
- **Team view.** Who has how many open, in-progress and overdue tasks across all projects.
- **Product-ready schema.** Everything hangs off a workspace (team) with its own invite code,
  so more teams can be added later without migrating data.

## Stack

| Part | Choice |
| --- | --- |
| API | FastAPI, SQLAlchemy 2, Postgres (SQLite locally) |
| Auth | Email + password, JWT, team invite code |
| AI | Any OpenAI-compatible API. Default: Groq free tier (`whisper-large-v3`, `openai/gpt-oss-120b`) |
| Push | Web Push with VAPID (`pywebpush`), service worker in `frontend/public/sw.js` |
| Web app | React 19 + Vite + TypeScript, English UI (the assistant speaks Egyptian Arabic), installable PWA |
| Hosting | One Docker service (API serves the built PWA). Render free + Neon free Postgres |
| CI | GitHub Actions: backend tests + frontend build on every push |

## Run locally

```bash
# API
cd backend
pip install -r requirements.txt
cp .env.example .env          # add your Groq key; generate VAPID keys with the next line
python -m app.gen_vapid
uvicorn app.main:app --reload

# Web app (second terminal)
cd frontend
npm install
npm run dev                   # http://localhost:5173, proxies /api to :8000
```

Tests: `cd backend && python -m pytest -q`

Push notifications and the microphone need HTTPS on a phone, so test those on the deployed URL.

## Deploy (all free)

1. **Groq key:** https://console.groq.com/keys → create key.
2. **Database:** https://neon.com → new project → copy the connection string.
3. **VAPID keys:** `cd backend && python -m app.gen_vapid` → keep both lines.
4. **Render:** https://render.com → New → Blueprint → pick this repo (uses `render.yaml`).
   Fill in `DATABASE_URL`, `AI_API_KEY`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`,
   `VAPID_SUBJECT` (`mailto:you@example.com`) and `INVITE_CODE`.
5. **Scheduler:** at https://cron-job.org create two jobs:
   - every 30 min: `https://<your-app>.onrender.com/api/cron/tick?secret=<CRON_SECRET>`
     (copy `CRON_SECRET` from Render's environment tab)
   - every 14 min: `https://<your-app>.onrender.com/api/health` (keeps the free service awake
     without waking the database)
6. **On each iPhone:** open the URL in Safari → Share → Add to Home Screen → open it from the
   icon → sign up with the invite code → tap your photo on Today → turn on notifications.

The first person to sign up with `INVITE_CODE` creates the team; everyone after joins it.

## Project layout

See [CLAUDE.md](CLAUDE.md) for the full code map, how each feature works, and the rules for changes.

```
backend/app/
  models.py        tables (workspace, project, task, assignees, dependency, push, notification, chat…)
  services.py      business rules: permissions, tasks, assignees, activity log, notifications
  ai.py            assistant: context, tools, approval flow
  architect.py     plans a whole project from an idea, then schedules it
  planning.py      timeline, critical path, and the PM check on AI plans
  scheduler.py     reminders, deadlines, morning brief, regular reminders (idempotent)
  routers/mcp.py   the AI connector (MCP server)
frontend/src/
  pages/           Today, Projects, ProjectBoard, Chats, Team, Assistant, Inbox, Settings
  TaskSheet.tsx    task editor with the people picker
  useRecorder.ts   mic recording + live transcript
  push.ts          service worker + push subscription
```

## Next ideas

- Weekly plan view (timeline of the next 14 days)
- Google Calendar sync for deadlines
- Spoken replies (text to speech) as an option
- Alembic migrations once the schema settles

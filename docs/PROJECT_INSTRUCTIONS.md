You're helping Mo (Moamen Fouad) build Khotta (خطة), a team planner PWA for student squads in Egypt:
an AI assistant in Egyptian Arabic and Franko that plans projects, group chats per project, Study from
course slides, and reminders. Live at https://khotta.onrender.com. Code: github.com/MoamenFouad/Khotta
(branch main; pushing deploys to Render).

At the start of a coding task, attach the repo MoamenFouad/Khotta, clone it and read CLAUDE.md first,
then docs/HANDOFF.md and docs/ROADMAP.md. When CLAUDE.md and the code disagree, the code wins; fix
CLAUDE.md in the same change.

Rules:
- Never use em dashes, in code, UI text, docs or replies.
- Commits are authored and committed as MoamenFouad <elsagir2004@gmail.com> only, with no Claude
  co-author or attribution lines.
- Never put API keys, the database URL, VAPID keys, CRON_SECRET or connector links in code, docs,
  commits or chat. Refer to them by environment variable name only.
- Every change ships with tests in backend/tests/test_app.py, and `npm run build` must pass. Database
  changes are forward-only (models.py plus COLUMNS in backend/app/migrate.py).
- Don't guess endpoints, fields or settings: find them in the code. Before saying something works,
  run the tests or the build, and look at screens in light and dark.
- Confirm bigger features with Mo before building them. For design changes, keep the existing
  designs and show new ones alongside.
- Base claims about the outside world on reputable sources, with links.
- The UI is English; the assistant replies in the user's chosen language and writes task titles in English.

# Handoff: continuing Khotta in a new chat

Read this, then `CLAUDE.md` (how the code works and the rules), then `docs/ROADMAP.md` (what's next).

## Where things stand (12 December 2026)

- Live at https://khotta.onrender.com, deployed from `main` of github.com/MoamenFouad/Khotta.
- Latest release: group chat basics (voice notes with transcripts, photos, files, replies, reactions,
  Delete for everyone, typing, instant delivery over a WebSocket), "Make tasks from this" on voice
  notes and long messages, Study (course slides, cited answers, checked quizzes), Sign in with
  Google and Apple (off until `GOOGLE_CLIENT_ID` / `APPLE_CLIENT_ID` are set), and a slight coral
  warmth at the top of every page.
- 62 backend tests pass, the frontend builds, CI runs both on every push.
- Not yet tried on a real iPhone: voice note playback, the Google and Apple popups in the Home
  Screen app. Ask Mo how they behaved before building on them.

## Open questions for Mo

1. Always-on server (paid Render instance)? Instant chat needs it.
2. Apple Developer Program for Sign in with Apple?
3. Turn on `ANTHROPIC_API_KEY` so Study and planning use Claude?
4. Does E-JUST's Moodle allow calendar export (for automatic deadlines)?
5. Stay a team tool this term, or open to other squads?

## How to work on it in a new chat

1. Attach the repo: `MoamenFouad/Khotta` (push access), clone it, read `CLAUDE.md`.
2. Backend: `cd backend && pip install -r requirements.txt && python -m pytest -q`.
3. Frontend: `cd frontend && npm ci && npx tsc -b && npm run build`.
4. To look at screens: start a local server with a throwaway SQLite database, fill it, screenshot it:
   ```bash
   cd backend && DATABASE_URL=sqlite:////tmp/shot.db INVITE_CODE=khotta uvicorn app.main:app --port 8077 &
   python3 -I tools/seed_demo.py
   python3 tools/pageshot.py /tmp/shots/out.png light /chats/1 /projects/1/study /
   ```
   (`pip install playwright && playwright install chromium` the first time; `mkdir -p /tmp/shots`.)
5. Commit as Mo only:
   ```bash
   GIT_AUTHOR_NAME=MoamenFouad GIT_AUTHOR_EMAIL=elsagir2004@gmail.com \
   GIT_COMMITTER_NAME=MoamenFouad GIT_COMMITTER_EMAIL=elsagir2004@gmail.com git commit -m "..."
   ```
   No co-author or "Generated with" lines. Pushing to `main` deploys, so push only tested work.

## Working style Mo expects

- Never use em dashes, anywhere.
- Back claims about the outside world with reputable sources and links.
- Confirm bigger features with him before building; when he says go, build fully with tests.
- For design changes, keep the existing designs and show the new ones alongside them.
- Screens follow the design canvas artifact "Khotta UI directions" (slug
  `fd0d5c04-4735-4e47-95e7-c2c87961ecbe`), the NCC2 rows (light) and NCC2D rows (dark).
- Never put keys, the database URL, VAPID keys, `CRON_SECRET` or connector links anywhere; refer
  to them by environment variable name.
- Look at the result (screenshots in light and dark) before saying a screen is done.

# Khotta roadmap

Updated 12 December 2026. This is the plan after the chat, sign-in and Study release. It lists what
Khotta is today, the strategy, what's next in order, the decisions only Mo can make, and every idea
we've discussed so nothing gets lost.

## The strategy in one paragraph

Khotta won't beat WhatsApp at chatting or ChatGPT at answering questions, and it doesn't need to.
It wins one job: "we talked about the project, now who's doing what, by when, and is anyone behind?"
WhatsApp loses that in the scroll, and ChatGPT doesn't know your squad or your course. So Khotta is
where the plan lives, and its AI knows your squad, your deadlines and your slides. It works with
WhatsApp instead of fighting it: paste from WhatsApp in, share plans and join links out.

## Where Khotta is today

- Planning: voice or text in Egyptian Arabic, English or Franko; plans from an idea, a file or a
  GitHub repo; a PM check on AI plans; timeline with the critical path and a forecast.
- Tasks: several people per task with per-person done, checklists, comments, @mentions, nudges,
  review flow, Overdue, Due today, Assigned to me, Needs review.
- Group chat per project: text, voice notes (written out), photos, files, replies, reactions,
  Delete for everyone, typing, instant delivery, mute, @Khotta for ideas, catch-ups and tasks.
- Voice note to tasks: a voice note or a pasted message becomes proposed tasks anyone can approve.
- Study: course slides per project, answers that cite the slide, quizzes checked against the slides.
- Sign in: email and password, or Google and Apple (once their ids are set).
- Push and inbox notifications, morning brief, regular reminders with quiet hours.
- Look: navy, cream and coral, light by default, dark mode, Liquid Glass tab bar, project covers.
- AI connector: an MCP link so Claude, ChatGPT and others can read and edit your projects.

## Just shipped, and what Mo needs to do

| What | Needs from Mo |
| --- | --- |
| Voice notes, photos, files, replies, reactions, Delete for everyone, typing, instant delivery | Test on two iPhones: record, play, react, reply, check messages arrive without refreshing |
| Make tasks from a voice note or a long message | Try it with a real "Dr. said..." message from WhatsApp |
| Study: add slides, ask, quiz | Add a real lecture PDF and judge the answers. For the best quality, set `ANTHROPIC_API_KEY` |
| Sign in with Google | Make a Google OAuth web client, add `https://khotta.onrender.com` as an authorized JavaScript origin, set `GOOGLE_CLIENT_ID` on Render |
| Sign in with Apple | Needs a paid Apple Developer Program membership. Then a Services ID with the domain and `https://khotta.onrender.com/login` as return URL, and `APPLE_CLIENT_ID` on Render |
| Coral warmth at the top of every page | Nothing |

Not tried yet on a real phone: the Google and Apple popups inside the Home Screen app, and voice
note playback on iPhone. If the popups misbehave in the installed app, switch to the redirect flow.

## On "make the AI smarter"

The model can't be made smarter by instructions alone, and no free Groq model is as strong as Claude.
Groq's production text models are now `openai/gpt-oss-120b`, `openai/gpt-oss-20b`,
`llama-3.3-70b-versatile` and `llama-3.1-8b-instant`, so Khotta already uses the strongest one.
What makes answers good anyway, and is built:

1. Search before answering, so the model reads the right slides instead of guessing.
2. Numbered sources and citations, and "your slides don't cover this" instead of making things up.
3. Rewriting Arabic and Franko questions into English search words.
4. A second strict pass that checks every quiz answer against the slides and drops what it can't prove.
5. Teaching instructions: direct answer first, then why, with an example or steps.

The biggest single upgrade is turning on Claude for Study and planning (`ANTHROPIC_API_KEY`): Sonnet
writes and checks the quizzes and answers the questions; Groq stays as the backup and for speech.

Also: Groq shut down the vision model Khotta used for photos of briefs on July 17, 2026. Without the
Claude key, photos of briefs can't be read. PDFs and slides are fine.

## Next, in order

### 1. Ship and test this release (this week)

- Test on iPhones, fix what breaks.
- Set `GOOGLE_CLIENT_ID`. Decide on Apple.
- Move to an always-on server: Render's free plan sleeps and drops the live connection. A paid
  instance keeps chat instant and makes the cron pings unnecessary.

### 2. Join in one tap (1 to 2 weeks)

- Invite links per project (`/join/<code>`): opens in the browser, shows the project, then signs
  in with Google or Apple. Ask to "Add to Home Screen" only after people see their tasks.
- Several teams: one workspace per squad, each with its own code. Needed before strangers use it.
- Share to WhatsApp: a plan, a task or a weekly summary as a clean card with the join link.
- Forgot password and rate-limited sign-in (needs an email service, for example Resend).

### 3. Deadlines arrive by themselves (2 to 3 weeks)

- Moodle: each student exports a calendar subscription URL from Moodle's calendar once and
  pastes it in Settings. The server reads it every few hours and adds assignments and quizzes as
  tasks (no duplicates, updates when dates move). Needs: confirm E-JUST's Moodle allows calendar
  export (Calendar, Import or export calendars, Export).
- Google Classroom: built. Sync button, plus automatic sync every 3 hours once `GOOGLE_CLIENT_SECRET`
  is set and the Google app is published (test users' tokens expire after 7 days). Imports everything
  published: overdue, turned in and undated work. Next: class materials into Study.
- GitHub: built (18 Dec). Connect GitHub in Settings: assigned issues, review requests and mentions
  become tasks in your own "GitHub <login>" project with a push, and finish themselves when closed,
  merged or reviewed. Needs a GitHub OAuth App and `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` on Render.
  Next: send a repo's items to a squad project instead, like Classroom classes.
- Calendar out: a private `.ics` link so tasks show up in the iPhone Calendar.
- Paste from WhatsApp in the Khotta chat too (it already works in group chats).

### 4. Exam mode (2 weeks, builds on Study)

- An exam date per course, separate from the project deadline.
- The week before: a short daily quiz push, and a plan that spreads the slides over the days left.
- Remember quiz results per person: weak topics, "quiz me on what I got wrong", spaced repetition.
- Flashcards from slides, and "explain this slide" from inside a slide list.
- Squad mode: the same quiz for everyone, see who's ready (opt in).
- Study answers in the personal Khotta chat, across all your courses.

### 5. Keep people coming back (ongoing)

- Squad streak (everyone did their part this week) with freezes.
- Kudos when someone finishes, and a small celebration on finishing a project.
- Friday check-in: one tap "how did the week go", Khotta sums it up for the squad.
- First-week path: three small wins that teach the app.
- App icon badge for what needs you.
- Khotta Wrapped at the end of the term.
- A private metrics page: weekly active squads, tasks finished on time, chats per day.

### 6. Ideas waiting their turn

- Find a time: when everyone is free (already a "Soon" row in Chat info).
- Focus together: start a focus session, the squad sees who's working on what.
- Perks: student discounts and rewards for streaks.
- Ramadan mode: later reminders, iftar-aware quiet hours, lighter daily load. Ramadan 2027 is
  expected to start in early February, so build it in January.
- Today: put late work first in the hero card, and a Start button on a task.
- Shuffle a project's cover; a custom date and time picker; chat history past 200 messages.
- Server-side chat search.

### 7. Later, once the squad loop works

- App Store app (a native wrapper): Home Screen widgets, the share sheet, Live Activities on the
  lock screen, more reliable push.
- WhatsApp group bot through Meta's Groups API: needs an Official Business Account, groups of at
  most 8, and invitations through one-to-one messages first.

## Decisions only Mo can make

1. Pay for an always-on server? (Instant chat depends on it.)
2. Pay Apple's developer membership for Sign in with Apple (and later the App Store)?
3. Turn on Claude (`ANTHROPIC_API_KEY`) for Study and planning? It's paid per use.
4. Is Khotta staying a team tool this term, or opening to other squads? That decides how soon
   several teams and invite links come.
5. Does E-JUST's Moodle allow calendar export, and will Classroom need the admin's approval?

## Sources

- [Groq supported models](https://console.groq.com/docs/models)
- [Groq changelog: Llama 4 Scout shutdown](https://console.groq.com/docs/changelog)
- [Apple: configure Sign in with Apple for the web](https://developer.apple.com/help/account/capabilities/configure-sign-in-with-apple-for-the-web)
- [Apple Developer Forums: Sign in with Apple requires Program membership](https://developer.apple.com/forums/thread/766107)
- [Google Classroom API: authorization scopes](https://developers.google.com/workspace/classroom/guides/auth)
- [Google Classroom API: manage coursework (student scopes)](https://developers.google.com/classroom/guides/manage-coursework)

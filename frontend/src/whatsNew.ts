/**
 * What's new: the updates screen. Add a release at the top of RELEASES each time something ships,
 * and set LATEST in backend/app/whatsnew.py to its id (a test checks they match).
 * People who were here before a release see its highlights once, full screen; everyone can open
 * the full list from Settings → What's new.
 */

export type Tone = 'green' | 'coral' | 'orange' | 'purple' | 'navy' | 'blue'
export type Art = 'classroom' | 'chat' | 'voice' | 'study' | 'look' | 'nudge' | 'github' | 'source' | 'polish' | 'today' | 'week'

export interface Update {
  key: string
  title: string      // short, for the list
  headline: string   // bigger, for the slide
  text: string
  short?: string     // shorter text for the list on the page
  date: string       // YYYY-MM-DD it shipped
  tone: Tone
  icon: 'doc' | 'chat' | 'mic' | 'book' | 'brush' | 'hand' | 'google' | 'people' | 'bell' | 'spark' | 'github' | 'tag' | 'swipe'
  where?: string     // "Find it in ..." on the slide
  to?: string        // where Try it goes
  go?: string        // the link's label on the list
  art?: Art          // the picture on the slide (highlights only)
}

export interface Release {
  id: string         // YYYY-MM-DD, newest first
  range: string
  summary: string
  highlights: Update[]
  more: Update[]
}

export const RELEASES: Release[] = [
  {
    id: '2026-12-19',
    range: '19 December',
    summary: 'Today is now your whole day: your week at a glance, times in a column, a quick way to add a task, plus Undo after ticking and fixes for slow connections.',
    highlights: [
      {
        key: 'today', art: 'today', tone: 'coral', icon: 'spark', date: '2026-12-19',
        title: 'Today is your day, and + adds a task',
        short: 'Overdue, due today, to review and all your tasks sit under Today, and + adds a task to any project.',
        headline: 'Everything that’s yours, on Today',
        text: 'Your overdue, due today, to review and all your tasks are one tap away under the date. Tap + to add a task to any project in a few seconds. Projects now shows just your projects, and Settings lives behind your photo.',
        where: 'Today', to: '/', go: 'Open Today',
      },
      {
        key: 'week', art: 'week', tone: 'navy', icon: 'spark', date: '2026-12-19',
        title: 'Your week at a glance',
        short: 'Seven days on Today with a dot per task due, and every task’s time lined up on the left.',
        headline: 'See your whole week',
        text: 'The next seven days sit under the date with a dot for each task due. Tap a day to see just that day. Below, times line up on the left like a calendar, each task carries its project’s color, and the countdown card shows the project’s cover.',
        where: 'Today', to: '/', go: 'Open Today',
      },
      {
        key: 'polish', art: 'polish', tone: 'blue', icon: 'spark', date: '2026-12-19',
        title: 'Undo, easier taps and small fixes',
        short: 'Undo after ticking a task, bigger tap areas, clearer empty screens and Khotta suggestions you can see.',
        headline: 'Ticked it by mistake? Undo',
        text: 'Ticking a task now shows Undo for a few seconds. The circles and Settings pickers are easier to tap, empty screens tell you what to do next, Khotta’s suggestions are all visible, and new tasks start in To do.',
        where: 'Today and every project', to: '/', go: 'Open Today',
      },
    ],
    more: [
      {
        key: 'projectpage', tone: 'navy', icon: 'chat', date: '2026-12-19',
        title: 'Chat and Study on every project',
        headline: 'Chat and Study on every project',
        text: 'A project’s Chat and Study now sit under its people, with unread messages counted, and the switch below only changes how you see the tasks: List, Board or Timeline. Task names are a little bigger too.',
        to: '/projects', go: 'Open Projects',
      },
      {
        key: 'offline', tone: 'orange', icon: 'spark', date: '2026-12-19',
        title: 'Better on a bad connection',
        headline: 'Better on a bad connection',
        text: 'If Khotta can’t be reached when you open it, you stay signed in and get Try again instead of the sign-in screen. A slow start tells you it’s waking up, lists that fail to load offer Try again, and every screen refreshes when you come back to the app.',
      },
      {
        key: 'chatroom', tone: 'green', icon: 'chat', date: '2026-12-19',
        title: 'More room in group chats, and tidier screens',
        headline: 'More room in group chats',
        text: 'The tab bar steps aside inside a group chat, like in the Khotta chat. Timeline names show in full, late tasks are in view, the task sheet has an Edit button, and Activity groups “You added 5 tasks” into one row.',
        to: '/chats', go: 'Open Chats',
      },
    ],
  },
  {
    id: '2026-12-18',
    range: '14 to 18 December',
    summary: 'Your GitHub work as tasks, imported tasks that show where they came from and a calmer dark mode.',
    highlights: [
      {
        key: 'github', art: 'github', tone: 'navy', icon: 'github', date: '2026-12-18',
        title: 'GitHub issues and reviews as tasks',
        short: 'Assigned issues, review requests and mentions land in your own GitHub project, and finish themselves.',
        headline: 'Your GitHub, in your plan',
        text: 'Connect GitHub once. Issues assigned to you, pull requests waiting for your review and @mentions become tasks with a notification, and they tick themselves off when they’re closed, merged or reviewed.',
        where: 'Settings, GitHub', to: '/settings#github', go: 'Connect GitHub',
      },
      {
        key: 'source', art: 'source', tone: 'green', icon: 'tag', date: '2026-12-18',
        title: 'Imported tasks show where they’re from',
        short: 'GitHub and Classroom tasks show the repo or class, their state, and a button to open them there.',
        headline: 'See where a task came from',
        text: 'GitHub and Classroom tasks now show the repo or class, Open, Merged, Missing or Turned in, who asked, and one tap to open it there.',
        where: 'any task from GitHub or Classroom', to: '/projects', go: 'Open Projects',
      },
      {
        key: 'graphite', art: 'look', tone: 'navy', icon: 'brush', date: '2026-12-18',
        title: 'A calmer dark mode',
        short: 'Dark mode is now near-black and gray instead of navy blue, and your chat bubbles are gray.',
        headline: 'A calmer dark mode',
        text: 'Dark mode is now near-black and soft gray, like the rest of your iPhone, with cream text and buttons. Your own chat bubbles are gray instead of bright cream, and the deadline card keeps a little navy.',
        where: 'Settings, Appearance', to: '/settings#appearance', go: 'Try dark mode',
      },
    ],
    more: [
      {
        key: 'drag', tone: 'blue', icon: 'swipe', date: '2026-12-14',
        title: 'Drag sheets down to close',
        headline: 'Drag sheets down to close',
        text: 'Pull a task or any sheet down and it closes, like on iPhone. Let go early and it springs back.',
      },
    ],
  },
  {
    id: '2026-12-13',
    range: '6 to 13 December',
    summary: 'Group chats, Study, Classroom deadlines and a whole new look.',
    highlights: [
      {
        key: 'classroom', art: 'classroom', tone: 'green', icon: 'doc', date: '2026-12-13',
        title: 'Classroom deadlines as tasks',
        short: 'Sync once and assignments land in the right project. Hand in there, done here.',
        headline: 'Classroom deadlines, now tasks',
        text: 'Tap Sync once and every assignment from Google Classroom lands in the right project with its due date. Hand it in there, and the next sync marks your part done here.',
        where: 'Settings, Google Classroom', to: '/settings#classroom', go: 'Connect Classroom',
      },
      {
        key: 'chat', art: 'chat', tone: 'coral', icon: 'chat', date: '2026-12-12',
        title: 'A group chat for every project',
        short: 'Voice notes written out, photos, files, replies and reactions, live. Say @Khotta when you need it.',
        headline: 'A group chat for every project',
        text: 'Voice notes written out, photos, files, replies and reactions, all live. Say @Khotta and it joins in, in your language.',
        where: 'the Chats tab', to: '/chats', go: 'Open Chats',
      },
      {
        key: 'voice', art: 'voice', tone: 'orange', icon: 'mic', date: '2026-12-12',
        title: 'Voice note to tasks',
        short: 'Hold a voice note or a long "Dr. said..." message and tap Make tasks from this.',
        headline: 'Turn a voice note into tasks',
        text: 'Press and hold a voice note or a long "Dr. said..." message and tap Make tasks from this. Anyone in the project can approve them.',
        where: 'any group chat, press and hold a message', to: '/chats', go: 'Open Chats',
      },
      {
        key: 'study', art: 'study', tone: 'purple', icon: 'book', date: '2026-12-12',
        title: 'Study from your slides',
        short: 'Add the lecture PDF, ask in Franko, get answers that point to the slide, and quiz yourself.',
        headline: 'Study from your own slides',
        text: 'Add the lecture PDF, ask in Franko or English, and get answers that point to the slide. Then quiz yourself, with every answer checked against the slides.',
        where: 'a project, then Study', to: '/projects', go: 'Pick a project',
      },
      {
        key: 'look', art: 'look', tone: 'navy', icon: 'brush', date: '2026-12-12',
        title: 'A whole new look',
        short: 'Navy, cream and coral, dark mode, a tab bar you can slide, and photos and covers.',
        headline: 'A whole new look',
        text: 'Navy, cream and coral, with dark mode, a tab bar you can press and slide, covers for every project, and your own photo.',
        where: 'Settings, Appearance', to: '/settings#appearance', go: 'Try dark mode',
      },
      {
        key: 'nudge', art: 'nudge', tone: 'coral', icon: 'hand', date: '2026-12-12',
        title: 'Nudge a teammate',
        short: 'Remind whoever hasn\u2019t finished their part, once a day per task.',
        headline: 'Nudge, don’t nag',
        text: 'One tap on a task reminds whoever hasn’t finished their part. Once a day per task, so nobody gets spammed.',
        where: 'a task, or the countdown on Today', to: '/', go: 'Go to Today',
      },
    ],
    more: [
      {
        key: 'google', tone: 'blue', icon: 'google', date: '2026-12-13',
        title: 'Sign in with Google',
        headline: 'Sign in with Google',
        text: 'One tap on the sign-in page. Your Google account links to your Khotta account if the email matches.',
      },
      {
        key: 'shared', tone: 'navy', icon: 'people', date: '2026-12-08',
        title: 'Several people on one task',
        headline: 'Several people on one task',
        text: 'Put two people, or the whole squad, on a task. Each person marks their own part done.',
        to: '/projects', go: 'Open Projects',
      },
      {
        key: 'reminders', tone: 'orange', icon: 'bell', date: '2026-12-07',
        title: 'Reminders you can tune',
        headline: 'Reminders you can tune',
        text: 'Every 1 to 6 hours, or off, with quiet hours so nothing buzzes at night.',
        to: '/settings', go: 'Set reminders',
      },
      {
        key: 'plan', tone: 'green', icon: 'spark', date: '2026-12-06',
        title: 'Plan a project from one idea',
        headline: 'Plan a project from one idea',
        text: 'Describe the idea and Khotta plans it like a tech lead: tasks, owners, order and buffer. Due today, Overdue, Mine and Needs review now open their own pages too.',
        to: '/assistant', go: 'Ask Khotta',
      },
    ],
  },
]

export const LATEST = RELEASES[0]

/** "13 Dec" */
export function shortDate(d: string) {
  return new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

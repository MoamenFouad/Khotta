/**
 * What's new: the updates screen. Add a release at the top of RELEASES each time something ships,
 * and set LATEST in backend/app/whatsnew.py to its id (a test checks they match).
 * People who were here before a release see its highlights once, full screen; everyone can open
 * the full list from Settings → What's new.
 */

export type Tone = 'green' | 'coral' | 'orange' | 'purple' | 'navy' | 'blue'
export type Art = 'classroom' | 'chat' | 'voice' | 'study' | 'look' | 'nudge'

export interface Update {
  key: string
  title: string      // short, for the list
  headline: string   // bigger, for the slide
  text: string
  short?: string     // shorter text for the list on the page
  date: string       // YYYY-MM-DD it shipped
  tone: Tone
  icon: 'doc' | 'chat' | 'mic' | 'book' | 'brush' | 'hand' | 'google' | 'people' | 'bell' | 'spark'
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

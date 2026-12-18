/**
 * Ready-made wordings for the composer. Picking one fills the title and the
 * message; the desk then fills in the parts in [brackets].
 *
 * Plain ASCII on purpose -- no curly quotes, no dashes: one character above
 * 127 turns the whole SMS into Unicode, 70 characters a part instead of 160,
 * and every one of these is meant to fit one SMS once {{name}} is filled in.
 */
export type AnnouncementTemplate = {
  id: string
  /** The chip. */
  label: string
  title: string
  body: string
  /** Who it is usually for. Set on pick, and said so, so it can be changed. */
  audience?: { audience: 'members'; statuses: string[] }
}

export const ANNOUNCEMENT_TEMPLATES: AnnouncementTemplate[] = [
  {
    id: 'holiday',
    label: 'Holiday closure',
    title: 'Closed for [festival]',
    body: 'Hi {{name}}, {{gym_name}} is closed on [day] for [festival]. We open again on [day] at [time]. Happy [festival]!',
  },
  {
    id: 'hours',
    label: 'New hours',
    title: 'New opening hours',
    body: 'Hi {{name}}, new hours at {{gym_name}} from [date]: [6am-9pm] Sun-Fri, [7am-11am] Sat. See you there!',
  },
  {
    id: 'reopening',
    label: 'Reopening',
    title: 'Open again',
    body: 'Hi {{name}}, {{gym_name}} is open again from [day] at [time]. See you at the gym!',
  },
  {
    id: 'offer',
    label: 'Renewal offer',
    title: 'Renewal offer',
    body: 'Hi {{name}}, renew at {{gym_name}} by [date] and get [10%] off any plan. Ask at the desk.',
  },
  {
    id: 'welcome-back',
    label: 'Welcome back',
    title: 'Welcome back offer',
    body: 'Hi {{name}}, we miss you at {{gym_name}}! Come back by [date] and get [offer]. Ask at the desk.',
    audience: { audience: 'members', statuses: ['expired'] },
  },
  {
    id: 'new-class',
    label: 'New class or trainer',
    title: 'New [class]',
    body: 'Hi {{name}}, [new class] with [trainer] starts at {{gym_name}} on [day], [time]. Ask at the desk to join.',
  },
  {
    id: 'maintenance',
    label: 'Power cut / repairs',
    title: 'Closed for [repairs]',
    body: 'Hi {{name}}, {{gym_name}} {{branch_name}} is closed on [day] from [time] to [time] for [repairs]. Sorry for the trouble.',
  },
  {
    id: 'reminder',
    label: 'General reminder',
    title: 'Reminder',
    body: 'Hi {{name}}, a reminder from {{gym_name}}: [your message].',
  },
]

/** A `[part]` still waiting to be filled in. */
export const UNFILLED_PART = /\[[^\]\n]{1,40}\]/

import type { ExpiredRange } from '@/components/announcements/expired-range'
import type { AnnouncementMemberStatus } from '@/lib/validation/announcements'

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
  audience?: {
    audience: 'members'
    statuses: AnnouncementMemberStatus[]
    /** Only with expired members: how long ago the plan ended. */
    expired?: ExpiredRange
  }
  /** Promises money off. There are no coupon codes: the desk takes it off by
   * hand at renewal, and the composer says so. */
  offer?: true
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
    offer: true,
  },
  {
    id: 'welcome-back',
    label: 'Welcome back',
    title: 'Welcome back offer',
    body: 'Hi {{name}}, we miss you at {{gym_name}}! Come back by [date] and get [offer]. Ask at the desk.',
    audience: { audience: 'members', statuses: ['expired'] },
    offer: true,
  },
  {
    id: 'comeback-500',
    label: 'Rs 500 off (31-60 days)',
    title: 'Rs 500 off a renewal',
    body: 'Hi {{name}}, we miss you at {{gym_name}}! Renew by [date] and get Rs 500 off. Show this SMS at the desk.',
    audience: {
      audience: 'members',
      statuses: ['expired'],
      expired: { min: 31, max: 60 },
    },
    offer: true,
  },
  {
    id: 'comeback-1000',
    label: 'Rs 1000 off 6 months',
    title: 'Rs 1000 off a 6-month plan',
    body: 'Hi {{name}}, come back to {{gym_name}}! Get Rs 1000 off a 6-month plan by [date]. Show this SMS at the desk.',
    audience: {
      audience: 'members',
      statuses: ['expired'],
      expired: { min: 61, max: null },
    },
    offer: true,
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

/** Anything in `[brackets]`: worth a warning, since brackets are rare in a
 * real SMS, but the desk may have typed one on purpose. */
export const BRACKETED_PART = /\[[^\]\n]{1,40}\]/

/**
 * The parts of a template that must be replaced before it is sent: a word in
 * brackets, like `[date]` or `[new class]`. Sample values such as `[6am-9pm]`
 * or `[10%]` are left out -- they read fine as they are, so they only warn.
 */
export function templatePlaceholders(template: AnnouncementTemplate): string[] {
  const parts = template.body.match(/\[[a-z ]+\]/g) ?? []
  return [...new Set(parts)]
}

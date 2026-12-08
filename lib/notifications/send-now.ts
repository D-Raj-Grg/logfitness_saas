import type { NotificationEvent } from '@/lib/db/notifications'

/** The automatic messages the owner can also send by hand from Settings. */
export const SEND_NOW_EVENTS = [
  'renewal_reminder',
  'dues_reminder',
  'birthday_greeting',
  'visitor_follow_up',
] as const satisfies readonly NotificationEvent[]
export type SendNowEvent = (typeof SEND_NOW_EVENTS)[number]

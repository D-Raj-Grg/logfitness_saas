/**
 * The words the console uses for a notification's status, reason and channel.
 *
 * They live here rather than in the filter component because both a Server
 * Component and a Client Component need them, and a plain constant exported
 * from a `'use client'` module does not survive that crossing: the server sees
 * the client reference rather than the object, and every lookup comes back
 * undefined. That is what left the summary chips reading ": 2" with no word in
 * front of the number.
 */
export const NOTIFICATION_STATUSES = {
  all: 'Every message',
  queued: 'Waiting to go',
  sending: 'Going out now',
  sent: 'Delivered to the gateway',
  failed: 'Failed',
  skipped: 'Not sent',
  cancelled: 'Cancelled',
} as const

/** The same statuses in the short form a badge or a chip has room for. */
export const NOTIFICATION_STATUS_SHORT = {
  queued: 'Waiting',
  sending: 'Going out',
  sent: 'Delivered',
  failed: 'Failed',
  skipped: 'Not sent',
  cancelled: 'Cancelled',
} as const

export const NOTIFICATION_EVENTS = {
  all: 'Every reason',
  renewal_reminder: 'Renewal reminder',
  dues_reminder: 'Dues reminder',
  birthday_greeting: 'Birthday greeting',
  staff_invite: 'Staff invitation',
  test_message: 'Test message',
  custom_message: 'Sent by hand',
  visitor_welcome: 'Visitor welcome',
  visitor_follow_up: 'Visitor follow-up',
  announcement: 'Announcement',
  member_welcome: 'New member welcome',
  payment_received: 'Payment receipt',
  dues_cleared: 'Balance cleared',
  membership_renewed: 'Membership renewed',
  // Not a template: the database writes the body and masks the PIN once sent.
  pin_reset: 'App PIN reset',
  // Templates that must keep {{pin}}; the database masks the PIN once sent.
  app_invite: 'App invite',
  app_invite_ios: 'App invite — iPhone link',
  app_invite_android: 'App invite — Android link',
} as const

export const NOTIFICATION_CHANNELS = {
  all: 'Every channel',
  sms: 'SMS',
  viber: 'Viber',
  email: 'Email',
} as const

/** What carried a message, by `notification_messages.provider`. */
export const NOTIFICATION_PROVIDERS = {
  sparrow_sms: 'Sparrow SMS',
  aakash_sms: 'Aakash SMS',
  smspasal_sms: 'SMSPasal',
  viber_business: 'Viber Business',
  resend_email: 'Resend',
  custom_http: 'Custom gateway',
  log_only: 'Log only',
  device_sim: 'SIM (on device)',
} as const

/** The delivery log's "Via" filter, over `notification_messages.route`. */
export const NOTIFICATION_ROUTES = {
  all: 'Any route',
  sim: 'SIM (on device)',
  gateway: 'Paid gateway',
} as const

import { z } from 'zod'

import { pageSchema, pageSizeSchema } from '@/lib/validation/pagination'

export const notificationChannelSchema = z.enum(['sms', 'viber', 'email'])
export const notificationEventSchema = z.enum([
  'renewal_reminder',
  'dues_reminder',
  'birthday_greeting',
  'staff_invite',
  'test_message',
  'custom_message',
  'visitor_welcome',
  'visitor_follow_up',
  'member_welcome',
  'payment_received',
  'dues_cleared',
  'membership_renewed',
  'app_invite',
  'app_invite_ios',
  'app_invite_android',
])

/** The invite wordings: each must keep {{pin}} (the database refuses it too). */
export const APP_INVITE_EVENTS = ['app_invite', 'app_invite_ios', 'app_invite_android'] as const
export const APP_INVITE_PIN_MESSAGE =
  'The invite must include {{pin}} on its own, with a space or punctuation around it.'
export const APP_INVITE_PIN_SUBJECT_MESSAGE =
  'Keep {{pin}} out of the subject; it goes in the message only.'
export const APP_INVITE_PIN_HINT = 'Put a space before {{pin}} and a space (or . , ! then a space) after it.'

/**
 * Mirrors public.app_invite_pin_ok(): {{pin}} is present and no letter, digit
 * or other placeholder touches it, so scrubbing the 6 digits leaves nothing of
 * the PIN behind.
 */
export function appInvitePinOk(text: string) {
  return (
    text.includes('{{pin}}') &&
    // Mirrors public.app_invite_pin_ok: before {{pin}} only the start or a
    // space; after it the end, a space, or one of . , ! ; : ) followed by a
    // space or the end -- so the PIN can never sit inside an address.
    !/\S\{\{pin\}\}/u.test(text) &&
    !/\{\{pin\}\}([^\s.,!;:)]|[.,!;:)]\S)/u.test(text)
  )
}

/**
 * The four a staff member may raise from a member's screen. The other two
 * events are not addressed to a member at all, and the database refuses them
 * as well -- this is the same line drawn where the form can say why.
 */
export const manualNotificationEventSchema = z.enum([
  'dues_reminder',
  'renewal_reminder',
  'birthday_greeting',
  'custom_message',
])

/**
 * `log_only` is deliberately absent. It exists in the database so the pipeline
 * can be exercised with no gateway account, and it is what the sender falls
 * back to; offering it in the settings form would let an owner switch messages
 * off in a way that looks like they are switching them on.
 */
/**
 * The three a staff member may raise from the visitor log. A walk-in has no
 * membership and no invoice, so a renewal or a dues reminder would have
 * nothing to say -- `send_visitor_notification` refuses them as well.
 */
export const visitorMessageEventSchema = z.enum([
  'visitor_welcome',
  'visitor_follow_up',
  'custom_message',
])

export const notificationProviderSchema = z.enum([
  'sparrow_sms',
  'aakash_sms',
  'smspasal_sms',
  'viber_business',
  'resend_email',
  'custom_http',
])

export const notificationStatusSchema = z.enum([
  'queued',
  'sending',
  'sent',
  'failed',
  'cancelled',
  'skipped',
])

/**
 * An optional text field. `nullish`, not `optional`: a field that is not on the
 * screen at all -- the sender ID on a senderless gateway, the campaign id on a
 * gateway that has none -- arrives from `formData.get` as null, and a schema
 * that only tolerated undefined refused the whole form over an input the owner
 * could not see.
 */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value ? value : null))

/**
 * A gateway carries a token in every request it makes, so its endpoint has to
 * be TLS. The database says the same thing in a CHECK; this is here so the form
 * can refuse it readably instead of surfacing a constraint name.
 */
const httpsUrl = z
  .string()
  .trim()
  .max(400)
  .nullish()
  .transform((value) => (value ? value : null))
  .refine(
    (value) => value === null || value.startsWith('https://'),
    'The address must start with https:// -- the gateway token travels in the request'
  )

/**
 * A gateway's own id for a campaign or a route. Digits in practice, but the
 * gateway owns the format, so this only refuses the shapes that could not
 * survive a query string.
 */
const idLikeText = z
  .string()
  .trim()
  .max(32)
  .regex(/^[A-Za-z0-9_-]*$/, 'Use only letters, numbers, dashes or underscores')
  .nullish()
  .transform((value) => (value ? value : null))

/** A sender ID as an operator registers it: short, and not free text. */
const senderIdText = z
  .string()
  .trim()
  .max(32)
  .regex(/^[A-Za-z0-9_.-]*$/, 'Use only letters, numbers, dots, dashes or underscores')
  .nullish()
  .transform((value) => (value ? value : null))

export const notificationProviderFormSchema = z
  .object({
    providerId: z.union([z.uuid(), z.literal('')]).optional(),
    channel: notificationChannelSchema,
    provider: notificationProviderSchema,
    senderId: optionalText(32),
    endpointUrl: httpsUrl,
    // Blank means "leave the stored token alone". There is no way to read one
    // back, so a form that round-tripped it would have to send a placeholder
    // and then guess whether the owner meant it.
    apiToken: z
      .string()
      .trim()
      .max(500)
      .nullish()
      .transform((value) => (value ? value : null)),
    isActive: z.coerce.boolean().default(true),
    configJson: z
      .string()
      .trim()
      .nullish()
      .transform((value) => (value ? value : null)),
    // SMSPasal only. Account-specific ids, and blank is meaningful: it means
    // "use whatever the account defaults to", which is not the same request as
    // sending the parameter empty.
    campaign: idLikeText,
    routeid: idLikeText,
    // A sender ID registered with one operator. Blank means the gateway's own
    // sender is used for that carrier's numbers too.
    senderNtc: senderIdText,
    senderNcell: senderIdText,
  })
  .refine(
    (value) => value.provider !== 'smspasal_sms' || value.senderId !== null,
    { path: ['senderId'], message: 'SMSPasal needs a sender ID approved on your account' }
  )
  .refine(
    (value) => value.provider !== 'custom_http' || value.endpointUrl !== null,
    { path: ['endpointUrl'], message: 'A custom gateway needs an address to call' }
  )
  .refine(
    (value) => {
      if (!value.configJson) return true
      try {
        const parsed: unknown = JSON.parse(value.configJson)
        return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      } catch {
        return false
      }
    },
    { path: ['configJson'], message: 'The gateway settings must be a JSON object' }
  )

/**
 * One rule's timing, saved a field at a time as the owner leaves each input.
 * Every field is optional: only what was edited is sent and written.
 */
export const notificationRuleFieldsSchema = z
  .object({
    ruleId: z.uuid(),
    sendAtLocal: z
      .string()
      .trim()
      .regex(/^\d{2}:\d{2}$/, 'Enter the time as HH:MM')
      .optional(),
    // Rupees on screen; the action turns it into paisa.
    minAmount: z
      .number({ error: 'Enter an amount' })
      .min(0, 'Cannot be negative')
      .max(10_000_000, 'That is too large')
      .optional(),
    repeatAfterDays: z
      .number({ error: 'Enter a number of days' })
      .int('Whole days only')
      .min(1, 'At least 1 day')
      .max(365, 'At most 365 days')
      .optional(),
  })
  .refine(
    (value) =>
      value.sendAtLocal !== undefined ||
      value.minAmount !== undefined ||
      value.repeatAfterDays !== undefined,
    'Nothing to save'
  )

export const notificationRuleEnabledSchema = z.object({
  ruleId: z.uuid(),
  enabled: z.boolean(),
})

export const providerActiveSchema = z.object({
  providerId: z.uuid(),
  active: z.boolean(),
})

/**
 * The one SMS route the org sends on (org setting `sms_route`). No fallback:
 * a message on the SIM route waits for the SIM, it never spills to the gateway.
 */
export const smsRouteSchema = z.enum(['sim', 'gateway'])
export type SmsRoute = z.infer<typeof smsRouteSchema>

/** Org settings `sms_retry_max` and `sms_give_up_hours`; bounds mirror set_org_setting. */
export const smsRetryPolicySchema = z.object({
  retryMax: z
    .number({ error: 'Enter a number' })
    .int('Whole numbers only')
    .min(1, 'At least 1 try')
    .max(10, 'At most 10 tries'),
  giveUpHours: z
    .number({ error: 'Enter a number of hours' })
    .int('Whole hours only')
    .min(1, 'At least 1 hour')
    .max(72, 'At most 72 hours'),
})
  // Each field saves on its own: sending both would let a stale value of the
  // other field (props not yet revalidated) undo an edit made a moment ago.
  .partial()
  .refine((value) => value.retryMax !== undefined || value.giveUpHours !== undefined, {
    message: 'Nothing to save',
  })

export const SMS_RETRY_DEFAULTS = { retryMax: 4, giveUpHours: 24 } as const

export const notificationTemplateFormSchema = z.object({
  event: notificationEventSchema,
  channel: notificationChannelSchema,
  locale: z.enum(['en', 'ne']).default('en'),
  subject: optionalText(200),
  body: z
    .string()
    .trim()
    .min(1, 'The message cannot be empty')
    .max(1000, 'The message is too long for one send'),
}).superRefine((value, ctx) => {
  if (
    !(APP_INVITE_EVENTS as readonly string[]).includes(value.event)
  ) {
    return
  }
  if (!appInvitePinOk(value.body)) {
    ctx.addIssue({ code: 'custom', path: ['body'], message: APP_INVITE_PIN_MESSAGE })
  }
  if (value.subject?.includes('{{pin}}')) {
    ctx.addIssue({ code: 'custom', path: ['subject'], message: APP_INVITE_PIN_SUBJECT_MESSAGE })
  }
})

export const notificationTestSendSchema = z.object({
  channel: notificationChannelSchema,
  to: z.string().trim().min(3, 'Who should this go to?').max(254),
})

export const notificationIdSchema = z.object({ notificationId: z.uuid() })

/**
 * One message to one member. `body` is what the desk actually has on screen --
 * edited or not -- because what was sent and what was stored have to be the
 * same sentence. 1000 characters is the column's own ceiling.
 */
export const memberMessageSchema = z.object({
  memberId: z.uuid(),
  event: manualNotificationEventSchema,
  channel: notificationChannelSchema.default('sms'),
  body: z
    .string()
    .trim()
    .min(1, 'Write the message first')
    .max(1000, 'That is too long for one message'),
})

/** One message to one walk-in. The member schema's twin; see the note there. */
export const visitorMessageSchema = z.object({
  visitorId: z.uuid(),
  event: visitorMessageEventSchema,
  channel: notificationChannelSchema.default('sms'),
  body: z
    .string()
    .trim()
    .min(1, 'Write the message first')
    .max(1000, 'That is too long for one message'),
})

/**
 * The delivery log's own query. Every field falls back rather than throwing, so
 * a hand-edited URL never 500s the screen.
 */
export const notificationListQuerySchema = z.object({
  status: z.enum(['all', 'queued', 'sending', 'sent', 'failed', 'cancelled', 'skipped'])
    .catch('all')
    .default('all'),
  event: z.enum(['all', 'renewal_reminder', 'dues_reminder', 'birthday_greeting', 'staff_invite', 'test_message', 'custom_message', 'visitor_welcome', 'visitor_follow_up', 'announcement', 'member_welcome', 'payment_received', 'dues_cleared', 'membership_renewed', 'pin_reset', 'app_invite', 'app_invite_ios', 'app_invite_android'])
    .catch('all')
    .default('all'),
  channel: z.enum(['all', 'sms', 'viber', 'email']).catch('all').default('all'),
  via: z.enum(['all', 'sim', 'gateway']).catch('all').default('all'),
  q: z.string().trim().max(120).optional().default(''),
  page: pageSchema,
  pageSize: pageSizeSchema,
})

/** "Retry selected" (ticked rows) or "all failed" under the log's filters. */
export const bulkRetrySchema = z.union([
  z.object({ ids: z.array(z.uuid()).min(1).max(500) }),
  z.object({
    filter: notificationListQuerySchema.pick({ event: true, channel: true, via: true, q: true }),
    branch: z.string().max(64).optional(),
  }),
])

export type BulkRetryInput = z.infer<typeof bulkRetrySchema>

export const retryShownSchema = z.array(z.uuid()).min(1).max(1000)

export const retryOptionsSchema = z.object({
  skipEvents: z.array(z.string().max(40)).max(40),
  includeOld: z.boolean(),
  includeSettled: z.boolean(),
  includeLeft: z.boolean(),
  limit: z.number().int().min(1).max(1000).nullable(),
})
export type MemberMessageInput = z.infer<typeof memberMessageSchema>
export type VisitorMessageInput = z.infer<typeof visitorMessageSchema>
export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>
export type NotificationProviderInput = z.infer<typeof notificationProviderFormSchema>
export type NotificationTemplateInput = z.infer<typeof notificationTemplateFormSchema>

// --------------------------------------------------------------------------
// SIM modem (docs/sms-modem.md). The bounds mirror the sms_modems checks, so a
// value the database would refuse is refused here with a sentence instead.
// --------------------------------------------------------------------------

export const smsModemSettingsSchema = z.object({
  deviceId: z.uuid(),
  dailyLimit: z.coerce
    .number({ error: 'Enter a number' })
    .int('Whole numbers only')
    .min(1, 'At least 1')
    .max(2000, 'At most 2000 a day'),
  balanceUssd: z
    .string()
    .trim()
    .max(20)
    .nullish()
    .transform((value) => (value ? value : null))
    .refine(
      (value) => value === null || /^[*#0-9]{2,20}$/.test(value),
      'Only digits, * and #, e.g. *400#'
    ),
  sendGapSec: z.coerce
    .number({ error: 'Enter a number' })
    .int('Whole seconds only')
    .min(5, 'At least 5 seconds')
    .max(300, 'At most 300 seconds'),
  networkPauseMin: z.coerce
    .number({ error: 'Enter a number' })
    .int('Whole minutes only')
    .min(0, '0 turns it off')
    .max(240, 'At most 240 minutes'),
})

/** The SIM's own on/off (sms_modems.enabled), separate from its settings form. */
export const smsModemEnabledSchema = z.object({
  deviceId: z.uuid(),
  enabled: z.boolean(),
})

export const deviceCommandKindSchema = z.enum([
  'restart_sim',
  'restart_device',
  'check_balance',
  'test_sms',
])

export const smsModemCommandSchema = z.discriminatedUnion('command', [
  z.object({
    deviceId: z.uuid(),
    command: z.enum(['restart_sim', 'restart_device', 'check_balance']),
  }),
  z.object({
    deviceId: z.uuid(),
    command: z.literal('test_sms'),
    to: z
      .string()
      .trim()
      .min(7, 'Enter a mobile number')
      .max(20, 'That number is too long')
      .regex(/^\+?[\d\s-]+$/, 'Digits only, e.g. 98XXXXXXXX'),
    body: z
      .string()
      .trim()
      .min(1, 'Write something to send')
      .max(320, 'Keep a test to two SMS (320 characters)'),
  }),
])

export const setDeviceSmsModemSchema = z.object({
  deviceId: z.uuid(),
  on: z.boolean(),
})

export type SmsModemSettingsInput = z.infer<typeof smsModemSettingsSchema>
export type SmsModemCommandInput = z.infer<typeof smsModemCommandSchema>

/** "Send now" from Settings: one of the four automatic messages, to everyone it applies to. */
export const sendNowEventSchema = z.enum([
  'renewal_reminder',
  'dues_reminder',
  'birthday_greeting',
  'visitor_follow_up',
])

export const sendNowSchema = z.object({
  event: sendNowEventSchema,
  includeRecent: z.boolean(),
})

/** A one-off test of the exact wording to the owner's own number. */
export const sendNowTestSchema = z.object({
  body: z.string().trim().min(1, 'Nothing to send yet.').max(1000),
  to: z.string().trim().min(3, 'Which number?').max(20),
})

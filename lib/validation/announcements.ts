import { z } from 'zod'

import { EXPIRED_DAYS_MAX } from '@/lib/reports/expired'
import { pageSchema, pageSizeSchema } from '@/lib/validation/pagination'

export const announcementAudienceSchema = z.enum(['members', 'visitors', 'both'])

/**
 * SMS only, for now. The enum in the database is wider because the outbox is
 * shared, but a gym has one gateway per channel and only the SMS one is what
 * anybody in Nepal has an account for. Offering Viber here would be offering a
 * send that ends as `skipped`.
 */
export const announcementChannelSchema = z.enum(['sms'])

/**
 * Not `left`. Somebody who has left the gym is not told when it reopens, and
 * an empty selection means the database's own default -- every status but
 * `left` -- rather than nobody.
 */
export const announcementMemberStatusSchema = z.enum(['active', 'expired', 'frozen'])
export type AnnouncementMemberStatus = z.infer<typeof announcementMemberStatusSchema>

/** How many days ago the plan ended. */
const expiredDaysSchema = z.coerce
  .number('Use whole days')
  .int('Use whole days')
  .min(1, 'Use 1 day or more')
  .max(EXPIRED_DAYS_MAX, `Use ${EXPIRED_DAYS_MAX} days or fewer`)

type ExpiredFilter = {
  audience: 'members' | 'visitors' | 'both'
  memberStatuses?: string[]
  expiredMinDays?: number | null
  expiredMaxDays?: number | null
}

/**
 * "Plan ended N days ago" only means something for expired members, and the
 * database refuses it for anybody else. The count and the send share these two
 * rules, so a filter one accepts is never refused by the other.
 */
function expiredRangeAllowed(value: ExpiredFilter) {
  if (value.expiredMinDays == null && value.expiredMaxDays == null) return true
  return (
    value.audience !== 'visitors' &&
    value.memberStatuses?.length === 1 &&
    value.memberStatuses[0] === 'expired'
  )
}

function expiredRangeOrdered(value: ExpiredFilter) {
  return (
    value.expiredMinDays == null ||
    value.expiredMaxDays == null ||
    value.expiredMaxDays >= value.expiredMinDays
  )
}

const EXPIRED_ALLOWED_ISSUE = {
  path: ['expiredMinDays'],
  message: 'Days since a plan ended only apply to expired members.',
}
const EXPIRED_ORDERED_ISSUE = {
  path: ['expiredMaxDays'],
  message: 'The second number must be the same or higher.',
}

/**
 * `notification_messages.body` caps at 1,000, so anything longer would be
 * silently truncated at the point where it is too late to see it. The composer
 * shows the segment count; this is only the hard stop.
 */
export const announcementComposeSchema = z
  .object({
    title: z.string().trim().min(1, 'Give the announcement a title').max(120),
    body: z.string().trim().min(1, 'The message cannot be blank').max(1000),
    audience: announcementAudienceSchema,
    channel: announcementChannelSchema.default('sms'),
    branchId: z.uuid().nullable().optional(),
    memberStatuses: z.array(announcementMemberStatusSchema).optional(),
    /** Null is every open visitor. */
    visitorDays: z.coerce.number().int().min(1).max(3650).nullable().optional(),
    expiredMinDays: expiredDaysSchema.nullable().optional(),
    expiredMaxDays: expiredDaysSchema.nullable().optional(),
    /**
     * Absent is "send now". A local `datetime-local` value arrives without a
     * zone, so the form sends an ISO string built in the browser's zone --
     * which is the gym's, because the desk is standing in it.
     */
    scheduledFor: z.iso.datetime({ offset: true }).nullable().optional(),
    /** One per intended announcement. The database sends a repeated id once. */
    requestId: z.uuid(),
  })
  .refine(
    (value) => value.audience !== 'visitors' || !value.memberStatuses?.length,
    { path: ['memberStatuses'], message: 'That filter does not apply to visitors.' }
  )
  .refine((value) => value.audience !== 'members' || value.visitorDays == null, {
    path: ['visitorDays'],
    message: 'That filter does not apply to members.',
  })
  .refine(expiredRangeAllowed, EXPIRED_ALLOWED_ISSUE)
  .refine(expiredRangeOrdered, EXPIRED_ORDERED_ISSUE)

export type AnnouncementCompose = z.infer<typeof announcementComposeSchema>

/** What the composer asks for before anything is spent. Nothing is written. */
export const announcementAudienceQuerySchema = z
  .object({
    audience: announcementAudienceSchema,
    branchId: z.uuid().nullable().optional(),
    memberStatuses: z.array(announcementMemberStatusSchema).optional(),
    visitorDays: z.coerce.number().int().min(1).max(3650).nullable().optional(),
    expiredMinDays: expiredDaysSchema.nullable().optional(),
    expiredMaxDays: expiredDaysSchema.nullable().optional(),
    channel: announcementChannelSchema.default('sms'),
  })
  .refine(expiredRangeAllowed, EXPIRED_ALLOWED_ISSUE)
  .refine(expiredRangeOrdered, EXPIRED_ORDERED_ISSUE)

/**
 * The test send. The number is checked in Postgres by `normalise_msisdn` --
 * the same function the real send uses, so a number this form accepts and the
 * gateway refuses cannot exist. This only keeps obvious nonsense off the wire.
 */
export const announcementTestSchema = z.object({
  body: z.string().trim().min(1, 'Write the message first').max(1000),
  to: z.string().trim().min(7, 'Give a mobile number').max(32),
  title: z.string().trim().max(120).optional(),
})

export const announcementListQuerySchema = z.object({
  page: pageSchema,
  pageSize: pageSizeSchema,
})

export type AnnouncementListQuery = z.infer<typeof announcementListQuerySchema>

const linkValue = z.union([z.string(), z.array(z.string())]).optional().catch(undefined)

/** Undefined only when the link does not mention it at all. */
function firstOf(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

// Long enough to see what was wrong with it, short enough for the box.
function shown(value: string | undefined) {
  return (value ?? '').trim().slice(0, 12)
}

/**
 * What a link may fill in on /announcements/new. Nothing unreadable is ever
 * refused, and nothing unreadable ever widens the audience either: a filter the
 * link named but got wrong is handed to the form unpicked, which holds Send
 * back until somebody chooses.
 */
export const announcementPrefillSchema = z
  .object({
    audience: linkValue,
    status: linkValue,
    expiredFrom: linkValue,
    expiredTo: linkValue,
    template: linkValue,
    branch: linkValue,
  })
  .transform((value) => {
    const templateId = firstOf(value.template)
    const branch = firstOf(value.branch)?.trim().toLowerCase()

    const from = firstOf(value.expiredFrom)
    const to = firstOf(value.expiredTo)
    const hasDays = from !== undefined || to !== undefined
    // "Up to 60 days ago" starts at one. A first number that is there but
    // unusable stays as it is.
    const days = hasDays ? { from: from === undefined ? '1' : shown(from), to: shown(to) } : null

    const parsedAudience = announcementAudienceSchema.safeParse(firstOf(value.audience))
    const audience = parsedAudience.success ? parsedAudience.data : undefined
    const statuses = [
      ...new Set(
        [value.status ?? []].flat().flatMap((item) => {
          const status = announcementMemberStatusSchema.safeParse(item)
          return status.success ? [status.data] : []
        })
      ),
    ]

    let who: AnnouncementPrefillWho | null = null
    if (days) {
      // Days only mean expired members. Said alongside anybody else, the link
      // contradicts itself, so the days are asked for again.
      const agrees =
        audience !== 'visitors' &&
        (statuses.length === 0 || (statuses.length === 1 && statuses[0] === 'expired'))
      who = {
        audience: audience === 'both' ? 'both' : 'members',
        statuses: ['expired'],
        days: agrees ? days : { from: '', to: '' },
      }
    } else if (value.status !== undefined && statuses.length === 0 && audience !== 'visitors') {
      // A status was named and is not one: "no status" would mean everybody.
      who = { audience: '', statuses: [], days: null }
    } else if (audience || statuses.length > 0) {
      // Statuses with no audience mean members: a link about expired members
      // must not quietly add every visitor.
      who = {
        audience: audience ?? 'members',
        statuses: audience === 'visitors' ? [] : statuses,
        days: null,
      }
    }

    return {
      /** Null when the link did not say; a template may then choose. */
      who,
      /** It named an audience that does not exist, and nothing else says who. */
      audienceUnclear: value.audience !== undefined && !audience,
      templateId,
      branch,
    }
  })

/** `audience` is empty when somebody still has to pick it. */
export type AnnouncementPrefillWho = {
  audience: 'members' | 'visitors' | 'both' | ''
  statuses: AnnouncementMemberStatus[]
  days: { from: string; to: string } | null
}

import { z } from 'zod'

import { pageSchema } from '@/lib/validation/pagination'

/**
 * The Phone page's inputs. The database normalises and judges every number
 * (`normalise_msisdn`) and raises a readable sentence when it will not do, so
 * these only keep obvious junk from reaching it.
 */

export const PHONE_TABS = ['messages', 'calls', 'settings'] as const
export type PhoneTab = (typeof PHONE_TABS)[number]

/** A number as typed: digits with optional +, spaces and hyphens. */
const typedNumber = z
  .string()
  .trim()
  .min(7, 'Enter a mobile number')
  .max(20, 'That number is too long')
  .regex(/^\+?[\d\s-]+$/, 'Digits only, e.g. 98XXXXXXXX')
  .transform((value) => value.replace(/[\s-]/g, ''))

/**
 * A thread key from the URL. Usually 98XXXXXXXX, but an inbound SMS can come
 * from a short code or an operator's sender name, so letters are allowed.
 */
export const msisdnParamSchema = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[0-9A-Za-z+]+$/)

export const phoneQuerySchema = z.object({
  tab: z.enum(PHONE_TABS).catch('messages').default('messages'),
  q: z.string().trim().max(60).catch('').default(''),
  n: msisdnParamSchema.optional().catch(undefined),
  page: pageSchema,
})

export const phoneSendSchema = z.object({
  to: typedNumber,
  body: z
    .string()
    .trim()
    .min(1, 'Write a message first')
    .max(1000, 'A message is at most 1000 characters'),
})

/** A reply in an open thread: the number is the thread's own, not typed. */
export const phoneReplySchema = z.object({
  to: msisdnParamSchema,
  body: phoneSendSchema.shape.body,
})

export const callForwardingSchema = z.object({
  deviceId: z.uuid(),
  number: typedNumber,
  afterSec: z.coerce
    .number()
    .int()
    .refine((value) => [5, 10, 15, 20, 25, 30].includes(value), 'Pick 5 to 30 seconds'),
})

export const smscSchema = z.object({
  deviceId: z.uuid(),
  number: z
    .string()
    .transform((value) => value.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^\+977\d{9,10}$/, 'Enter it with +977, like +9779800009000')),
})

export const deviceIdOnlySchema = z.object({ deviceId: z.uuid() })

export const deliveryReportsSchema = z.object({
  deviceId: z.uuid(),
  on: z.boolean(),
})

export const optOutSchema = z.object({
  msisdn: typedNumber,
  out: z.boolean(),
})

export const callerLookupSchema = z.object({
  memberId: z.uuid().nullable().optional(),
  visitorId: z.uuid().nullable().optional(),
})

export const recipientSearchSchema = z.string().trim().min(2).max(40)

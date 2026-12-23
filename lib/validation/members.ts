import { z } from 'zod'

import { BLOOD_GROUPS } from '@/lib/members'
import { pageSchema, pageSizeSchema } from '@/lib/validation/pagination'
import { paymentMethodSchema } from '@/lib/validation/payments'
import {
  COUPON_OR_DISCOUNT,
  couponCodeSchema,
  couponDiscountSchema,
  discountNoteSchema,
  discountReasonSchema,
  optionalRupeesSchema,
} from '@/lib/validation/plans'

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value ? value : null))

export const phoneSchema = z
  .string()
  .trim()
  .min(5, 'Phone number is too short')
  .max(32, 'Phone number is too long')
  .regex(/^[+\d][\d\s-]*$/, 'Phone number may only contain digits, spaces, + and -')

export const memberSchema = z.object({
  fullName: z.string().trim().min(1, 'Name is required').max(120, 'Name is too long'),
  phone: phoneSchema,
  email: z
    .string()
    .trim()
    .max(254)
    .optional()
    .transform((value) => (value ? value.toLowerCase() : null))
    .refine((value) => value === null || value.includes('@'), 'Enter a valid email'),
  homeBranchId: z.uuid('Pick a home branch'),
  dateOfBirth: z
    .string()
    .trim()
    .optional()
    .transform((value) => (value ? value : null))
    .refine(
      (value) => value === null || /^\d{4}-\d{2}-\d{2}$/.test(value),
      'Enter the date as YYYY-MM-DD'
    ),
  gender: z.enum(['male', 'female', 'other']).optional().nullable(),
  address: optionalText(500),
  emergencyContactName: optionalText(120),
  emergencyContactPhone: optionalText(32),
  notes: optionalText(2000),
  profession: z
    .string()
    .trim()
    .max(80, 'Keep the profession under 80 characters')
    .optional()
    .transform((value) => (value ? value : null)),
  // Blank means not recorded. The database's check constraint holds the same list.
  bloodGroup: z
    .enum(BLOOD_GROUPS, 'Pick a blood group from the list')
    .optional()
    .or(z.literal(''))
    .transform((value) => (value ? value : null)),
  // A member who asks not to be texted must have somewhere for that to be
  // recorded. Every enqueue job checks it before writing a message.
  notificationsOptOut: z.boolean().default(false),
})

export const updateMemberSchema = memberSchema.extend({
  memberId: z.uuid(),
})

export const memberLeaveSchema = z.object({
  memberId: z.uuid(),
  reason: optionalText(500),
})

export const memberIdSchema = z.object({ memberId: z.uuid() })

export const memberArchiveSchema = z.object({
  memberId: z.uuid(),
  reason: optionalText(500),
})

/**
 * Deleting is irreversible and takes the member's money with it, so the dialog
 * makes the person type the member's name and this checks it matched. A
 * confirmation the server never sees would be decoration.
 */
export const memberDeleteSchema = z.object({
  memberId: z.uuid(),
  confirmName: z.string().trim().min(1, 'Type the member\'s name to confirm'),
})

/**
 * `code` is the entry feed: member codes are minted in a per-org sequence, so
 * newest-first by code is registration order, and it is unique, which makes it
 * the tiebreak for every other sort as well.
 */
export const memberSortSchema = z
  .enum(['code', 'name', 'dues', 'expiry'])
  .optional()
  .default('code')

export const memberSortDirSchema = z.enum(['asc', 'desc']).optional()

export const memberListQuerySchema = z
  .object({
    q: z.string().trim().max(120).optional().default(''),
    status: z
      .enum(['active', 'expired', 'frozen', 'left', 'expiring', 'dues', 'archived'])
      .optional(),
    sort: memberSortSchema,
    dir: memberSortDirSchema,
    page: pageSchema,
    pageSize: pageSizeSchema,
  })
  // Each column has the direction someone actually wants first: the newest
  // members, the biggest debts, the soonest expiries, and names from A.
  .transform((value) => ({
    ...value,
    dir: value.dir ?? (value.sort === 'name' ? 'asc' : 'desc'),
  }))

/** Only these four fields; the list view does not carry the rest of the record. */
export const memberQuickEditSchema = z.object({
  memberId: z.uuid(),
  fullName: z.string().trim().min(1, 'Name is required').max(120, 'Name is too long'),
  phone: phoneSchema,
  email: z
    .string()
    .trim()
    .max(254)
    .optional()
    .transform((value) => (value ? value.toLowerCase() : null))
    .refine((value) => value === null || value.includes('@'), 'Enter a valid email'),
  homeBranchId: z.uuid('Pick a home branch'),
})

export type MemberInput = z.infer<typeof memberSchema>
export type MemberListQuery = z.infer<typeof memberListQuerySchema>
export type MemberSort = z.infer<typeof memberSortSchema>
export type MemberSortDir = 'asc' | 'desc'

/**
 * The optional sale on the registration form. The fields ride along in the same
 * submission as the member's details but are only checked when `sell` is on, so
 * a plain registration cannot be blocked by a half-filled sale the desk thought
 * better of.
 *
 * Parsed separately from memberSchema rather than extending it: the cross-field
 * reference rule would turn the member schema into a ZodEffects and stop it
 * being extendable elsewhere. The field paths are deliberately unprefixed --
 * they are what the form reads back out of fieldErrors, not the FormData keys.
 */
export const memberSaleSchema = z
  .object({
    sell: z
      .enum(['true', 'false'])
      .default('false')
      .transform((value) => value === 'true'),
    planId: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value ? value : null)),
    discountPaisa: optionalRupeesSchema,
    discountReason: discountReasonSchema,
    discountNote: discountNoteSchema,
    couponCode: couponCodeSchema,
    couponDiscountPaisa: couponDiscountSchema,
    amountPaidPaisa: optionalRupeesSchema,
    method: paymentMethodSchema.default('cash'),
    referenceNo: z
      .string()
      .trim()
      .max(120)
      .optional()
      .transform((value) => (value ? value : null)),
    // Blank means today, which is what the RPC does with a null.
    startDate: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value ? value : null))
      .refine(
        (value) => value === null || /^\d{4}-\d{2}-\d{2}$/.test(value),
        'Enter the date as YYYY-MM-DD'
      ),
  })
  .superRefine((value, ctx) => {
    if (!value.sell) return

    if (!value.planId || !z.uuid().safeParse(value.planId).success) {
      ctx.addIssue({ code: 'custom', message: 'Pick a plan', path: ['planId'] })
    }

    // Cash needs nothing; every digital rail needs the transaction reference.
    if (value.amountPaidPaisa > 0 && value.method !== 'cash' && !value.referenceNo) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter the transaction reference',
        path: ['referenceNo'],
      })
    }

    if (value.couponCode && (value.discountPaisa > 0 || value.discountReason)) {
      ctx.addIssue({ code: 'custom', message: COUPON_OR_DISCOUNT, path: ['couponCode'] })
      return
    }

    // Money off has to be explainable. Inside the sell guard, because a
    // registration with no sale has no discount to account for.
    if (value.discountPaisa > 0 && !value.discountReason) {
      ctx.addIssue({
        code: 'custom',
        message: 'Choose a reason for the discount',
        path: ['discountReason'],
      })
    }

    if (value.discountPaisa === 0 && value.discountReason) {
      ctx.addIssue({
        code: 'custom',
        message: 'There is no discount to give a reason for',
        path: ['discountReason'],
      })
    }

    if (value.discountReason === 'other' && !value.discountNote) {
      ctx.addIssue({
        code: 'custom',
        message: 'Describe the discount reason',
        path: ['discountNote'],
      })
    }
  })

export type MemberSaleInput = z.infer<typeof memberSaleSchema>

/**
 * Invite to the app (invite_member_to_app). `page` / `ios` / `android` use the
 * gym's own wording; `custom` is the text typed in the dialog, which must keep
 * {{pin}} -- the RPC checks that and the link too, this only catches a
 * malformed submission before the round trip.
 */
export const APP_INVITE_FORMATS = ['page', 'ios', 'android', 'custom'] as const
export type AppInviteFormat = (typeof APP_INVITE_FORMATS)[number]
export const APP_INVITE_CUSTOM_MAX = 480

export const appInviteSchema = z.object({
  memberId: z.uuid(),
  channel: z.enum(['sms', 'email']),
  format: z.enum(APP_INVITE_FORMATS),
  customBody: z.string().max(APP_INVITE_CUSTOM_MAX, 'The invite text is too long (480 characters at most).').optional(),
})

export type AppInviteInput = z.infer<typeof appInviteSchema>

export const APP_INVITE_AUDIENCES = [
  'not_on_app',
  'never_invited',
  'invited_waiting',
  'quiet',
  'all_active',
] as const
export type AppInviteAudience = (typeof APP_INVITE_AUDIENCES)[number]

export const appInviteBulkCountSchema = z.object({
  audience: z.enum(APP_INVITE_AUDIENCES),
  channel: z.enum(['sms', 'email']),
  /** Leave out anyone messaged about the app within this many days. */
  gapDays: z.number().int().min(0).max(365),
  /** A reminder keeps the member's PIN. */
  reminder: z.boolean(),
})

export const appInviteBulkSchema = appInviteBulkCountSchema.omit({ reminder: true }).extend({
  format: z.enum([...APP_INVITE_FORMATS, 'reminder']),
  limit: z.number().int().min(1).max(1000).nullable(),
  customBody: z.string().max(APP_INVITE_CUSTOM_MAX, 'The invite text is too long (480 characters at most).').optional(),
})

export type AppInviteBulkInput = z.infer<typeof appInviteBulkSchema>

export const appReminderPreviewSchema = z.object({
  memberId: z.uuid(),
  customBody: z.string().max(APP_INVITE_CUSTOM_MAX, 'The text is too long (480 characters at most).').optional(),
})

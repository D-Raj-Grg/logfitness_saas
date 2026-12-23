import { z } from 'zod'

import { isRealIsoDate } from '@/lib/format'
import { rupeesSchema } from '@/lib/validation/plans'

const MAX_PAISA = 100_000_000_00

const priceSchema = rupeesSchema
  .refine((paisa) => paisa > 0, 'Enter more than 0')
  .refine((paisa) => paisa <= MAX_PAISA, 'That amount is too large')

const discountSchema = priceSchema.refine((paisa) => paisa % 100 === 0, 'Whole rupees only')

const blank = z
  .string()
  .trim()
  .length(0)
  .transform(() => null)

/** A whole number from 1 up, or blank for "no limit". */
function optionalCount(max: number) {
  return z
    .string()
    .trim()
    .transform((value, ctx) => {
      if (value === '') return null
      const count = /^\d+$/.test(value) ? Number(value) : 0
      if (count < 1) {
        ctx.addIssue({ code: 'custom', message: 'Enter a whole number, 1 or more' })
        return z.NEVER
      }
      if (count > max) {
        ctx.addIssue({ code: 'custom', message: `At most ${max}` })
        return z.NEVER
      }
      return count
    })
}

const daysSchema = optionalCount(3650)

/** What stays editable once a coupon has been used. */
const openFields = {
  name: z.string().trim().min(1, 'Enter a name').max(80, 'At most 80 characters'),
  startsOn: z.string().refine(isRealIsoDate, 'Pick the first day'),
  endsOn: blank.or(z.string().refine(isRealIsoDate, 'Pick a real date')),
  maxUses: optionalCount(1_000_000),
  maxUsesPerMember: optionalCount(1_000),
  isActive: z.boolean(),
}

function checkDates(
  value: { startsOn: string; endsOn: string | null },
  ctx: z.RefinementCtx
) {
  if (value.endsOn && value.endsOn < value.startsOn) {
    ctx.addIssue({
      code: 'custom',
      path: ['endsOn'],
      message: 'The last day is before the first day',
    })
  }
}

export const usedCouponSchema = z.object(openFields).superRefine(checkDates)

const percentSchema = z
  .string()
  .trim()
  .regex(/^\d+$/, 'Enter a whole number from 1 to 100')
  .transform(Number)
  .refine((value) => value >= 1 && value <= 100, 'Enter a whole number from 1 to 100')

const ignored = z.unknown().transform(() => null)

/**
 * Mirrors the check constraints on public.coupons, so each error lands on its
 * field. Built from the choices made, because something left behind in a box the
 * form has since hidden must neither block the save nor be stored.
 */
export function couponSchemaFor(choice: {
  kind: string
  audience: string
  planMode: string
}) {
  const fixed = choice.kind === 'fixed'
  const expired = choice.audience === 'expired'

  return z
    .object({
      ...openFields,
      code: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z0-9]{4,20}$/, 'Use 4 to 20 letters and digits, no spaces'),
      kind: z.enum(['fixed', 'percent']),
      amount: fixed ? discountSchema : ignored,
      percent: fixed ? ignored : percentSchema,
      maxDiscount: fixed ? ignored : blank.or(discountSchema),
      audience: z.enum(['anyone', 'new', 'renewing', 'expired']),
      expiredMinDays: expired ? daysSchema : ignored,
      expiredMaxDays: expired ? daysSchema : ignored,
      planIds:
        choice.planMode === 'chosen'
          ? z.array(z.uuid()).min(1, 'Pick at least one plan')
          : z.unknown().transform((): string[] => []),
      minDurationDays: daysSchema,
      minPrice: blank.or(priceSchema),
      branchIds: z.array(z.uuid()),
    })
    .superRefine((value, ctx) => {
      checkDates(value, ctx)
      const { expiredMinDays: min, expiredMaxDays: max } = value
      if (min && max && max < min) {
        ctx.addIssue({
          code: 'custom',
          path: ['expiredMaxDays'],
          message: 'The second number must be the larger one',
        })
      }
    })
}

export type CouponInput = z.output<ReturnType<typeof couponSchemaFor>>

export const couponIdSchema = z.object({ couponId: z.uuid() })

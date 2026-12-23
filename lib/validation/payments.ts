import { z } from 'zod'

import { isRealIsoDate } from '@/lib/format'

import {
  couponCodeSchema,
  couponDiscountSchema,
  discountNoteSchema,
  discountReasonSchema,
  refineDiscount,
  rupeesSchema,
} from '@/lib/validation/plans'

export const paymentMethodSchema = z.enum([
  'cash',
  'esewa',
  'khalti',
  'fonepay',
  'bank',
  'card',
])

const referenceSchema = z
  .string()
  .trim()
  .max(120)
  .optional()
  .transform((value) => (value ? value : null))

const notesSchema = z
  .string()
  .trim()
  .max(2000)
  .optional()
  .transform((value) => (value ? value : null))

/** Cash needs nothing; every digital rail needs the transaction reference. */
const requireReferenceForDigital = <T extends { method: string; referenceNo: string | null }>(
  value: T
) => value.method === 'cash' || Boolean(value.referenceNo)

/**
 * Money taken by two methods for one sale -- Rs 4,000 cash and Rs 2,000 by
 * FonePay. Each line becomes its own payments row inside renew_membership /
 * register_member (`p_payments`), which re-checks every rule here and is where
 * they bind. Whether the lines add up to the total ("paid in full") or less
 * ("part paid") is the form's job: only the database knows the total, and it
 * refuses more than it.
 */
export const splitPaymentLineSchema = z.object({
  amountPaisa: rupeesSchema.refine((value) => value > 0, 'Enter an amount above zero'),
  method: paymentMethodSchema,
  referenceNo: referenceSchema,
})

export const splitPaymentsSchema = z
  .array(splitPaymentLineSchema)
  .min(1, 'Enter what came in')
  .max(2, 'Two methods at most')
  .superRefine((lines, ctx) => {
    if (lines.length === 2 && lines[0].method === lines[1].method) {
      ctx.addIssue({ code: 'custom', message: 'Pick two different methods' })
    }
    for (const line of lines) {
      if (!requireReferenceForDigital(line)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Enter the transaction reference for every digital payment',
        })
        return
      }
    }
  })

export type SplitPaymentLine = z.infer<typeof splitPaymentLineSchema>

/** The p_payments shape the sale RPCs take. */
export function toRpcPayments(lines: SplitPaymentLine[]) {
  return lines.map((line) => ({
    amount_paisa: line.amountPaisa,
    method: line.method,
    reference_no: line.referenceNo,
  }))
}

/**
 * Reads the split rows a form submitted (`splitPayment` = 'true', then
 * `split0Amount` / `split0Method` / `split0Reference` and the same for 1).
 * Returns null when the form is not splitting, so the single-amount fields
 * apply as before. A second row left blank is simply not sent.
 */
export function readSplitPayments(formData: FormData) {
  if (formData.get('splitPayment') !== 'true') return null
  const text = (key: string) => {
    const value = formData.get(key)
    return typeof value === 'string' ? value : undefined
  }
  const raw = [0, 1]
    .map((index) => ({
      amountPaisa: text(`split${index}Amount`) ?? '',
      method: text(`split${index}Method`),
      referenceNo: text(`split${index}Reference`),
    }))
    .filter((line, index) => index === 0 || line.amountPaisa.trim() !== '')
  return splitPaymentsSchema.safeParse(raw)
}

/**
 * Every message from a refused split, for the one error slot under the rows.
 * The issues sit at nested paths (`[1].referenceNo`), which the form has no
 * field for, so they are flattened to sentences rather than keyed.
 */
export function splitPaymentErrors(error: z.ZodError) {
  return [...new Set(error.issues.map((issue) => issue.message))]
}

export const renewMembershipSchema = refineDiscount(
  z
  .object({
    memberId: z.uuid(),
    planId: z.uuid('Pick a plan'),
    branchId: z.uuid('Pick a branch'),
    startDate: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value ? value : null))
      .refine(
        (value) => value === null || /^\d{4}-\d{2}-\d{2}$/.test(value),
        'Enter the date as YYYY-MM-DD'
      ),
    discountPaisa: z
      .string()
      .trim()
      .optional()
      .transform((value) => value ?? '')
      .pipe(z.union([z.literal(''), rupeesSchema]))
      .transform((value) => (value === '' ? 0 : value)),
    discountReason: discountReasonSchema,
    discountNote: discountNoteSchema,
    couponCode: couponCodeSchema,
    couponDiscountPaisa: couponDiscountSchema,
    amountPaidPaisa: z
      .string()
      .trim()
      .optional()
      .transform((value) => value ?? '')
      .pipe(z.union([z.literal(''), rupeesSchema]))
      .transform((value) => (value === '' ? 0 : value)),
    method: paymentMethodSchema.default('cash'),
    referenceNo: referenceSchema,
    notes: notesSchema,
  })
  .refine(
    (value) => value.amountPaidPaisa === 0 || requireReferenceForDigital(value),
    { message: 'Enter the transaction reference', path: ['referenceNo'] }
  )
)

export const recordPaymentSchema = z
  .object({
    invoiceId: z.uuid(),
    amountPaisa: rupeesSchema,
    method: paymentMethodSchema.default('cash'),
    referenceNo: referenceSchema,
    notes: notesSchema,
  })
  .refine(requireReferenceForDigital, {
    message: 'Enter the transaction reference',
    path: ['referenceNo'],
  })

export const refundPaymentSchema = z.object({
  paymentId: z.uuid(),
  amountPaisa: rupeesSchema,
  reason: z.string().trim().min(3, 'Say why the money is going back').max(500),
  method: paymentMethodSchema.optional(),
  referenceNo: referenceSchema,
})

/**
 * Reversing a payment that never arrived. The amount is what did NOT come in,
 * not what was kept: an entry rung up at 2,500 against 1,000 in hand is
 * corrected by taking 1,500 back, and the invoice falls to part paid on its
 * own. Left empty, the whole entry goes back, which is the old behaviour and
 * still the common one.
 */
export const reversePaymentSchema = z.object({
  paymentId: z.uuid(),
  reason: z.string().trim().min(3, 'Say why it is being reversed').max(500),
  amountPaisa: z
    .string()
    .trim()
    .optional()
    .transform((value) => value ?? '')
    .pipe(z.union([z.literal(''), rupeesSchema]))
    .transform((value) => (value === '' ? null : value)),
})

export const membershipIdSchema = z.object({ membershipId: z.uuid() })

/**
 * A freeze carries the day the membership resumes. The nightly sweep unfreezes
 * it on that day; the RPC refuses a date that is not after today or more than
 * 7 days out, so the form only checks the shape here.
 */
export const freezeMembershipSchema = membershipIdSchema.extend({
  notes: notesSchema,
  frozenUntil: z
    .string()
    .trim()
    .refine(isRealIsoDate, 'Pick the day the membership resumes'),
})

/**
 * Moving the window of a membership already sold. The reason is mandatory: free
 * days are money, and the row keeps the sentence that explains them.
 *
 * The end date is nullable because a session pack can be sold without one; the
 * RPC refuses a null against a membership that has an end date, and vice versa.
 */
const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date as YYYY-MM-DD')

export const adjustMembershipDatesSchema = membershipIdSchema.extend({
  startDate: isoDateSchema,
  endDate: isoDateSchema.optional().transform((value) => value ?? null),
  reason: z.string().trim().min(3, 'Say why the dates are changing').max(500),
})

/**
 * Lowering the price of a membership already sold. The desk types the new
 * price; the form works out the discount against the invoice subtotal it was
 * rendered with, so what reaches the RPC is the same shape a sale uses and the
 * two validations cannot drift.
 *
 * The reason is mandatory and separate from discountReason: the enum says what
 * kind of discount it is, the sentence says why it was agreed after the fact.
 */
export const adjustMembershipDiscountSchema = refineDiscount(
  membershipIdSchema.extend({
    discountPaisa: rupeesSchema,
    discountReason: discountReasonSchema,
    discountNote: discountNoteSchema,
    reason: z.string().trim().min(3, 'Say why the price is changing').max(500),
  })
)

export const cancelMembershipSchema = membershipIdSchema.extend({
  reason: z.string().trim().min(3, 'Say why it is being cancelled').max(500),
})

export const collectionQuerySchema = z.object({
  on: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isRealIsoDate, 'That is not a real date')
    .optional(),
  to: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine(isRealIsoDate, 'That is not a real date')
    .optional(),
  branchId: z.uuid().optional(),
})

export const arrearsQuerySchema = z.object({
  branchId: z.uuid().optional(),
  bucket: z.enum(['0-30', '31-60', '61-90', '90+']).optional(),
})

export type RenewMembershipInput = z.infer<typeof renewMembershipSchema>
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>
export type RefundPaymentInput = z.infer<typeof refundPaymentSchema>

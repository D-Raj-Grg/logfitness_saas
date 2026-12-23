'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { requirePermission } from '@/lib/auth'
import {
  adjustMembershipDates as adjustMembershipDatesRow,
  adjustMembershipDiscount as adjustMembershipDiscountRow,
  cancelMembership as cancelMembershipRow,
  couponRefusal,
  couponSaleProblem,
  freezeMembership as freezeMembershipRow,
  renewMembership as renewMembershipRow,
  unfreezeMembership as unfreezeMembershipRow,
} from '@/lib/db/memberships'
import {
  recordPayment as recordPaymentRow,
  refundPayment as refundPaymentRow,
  reversePayment as reversePaymentRow,
} from '@/lib/db/payments'
import { getFeeContext, listActiveFees } from '@/lib/db/fees'
import { listPlansForBranch } from '@/lib/db/plans'
import { formatDate, formatMoney } from '@/lib/format'
import type { CatalogueFee } from '@/lib/plan-pricing'
import { rpcErrorMessage } from '@/lib/rpc-error'
import {
  adjustMembershipDatesSchema,
  adjustMembershipDiscountSchema,
  cancelMembershipSchema,
  freezeMembershipSchema,
  membershipIdSchema,
  recordPaymentSchema,
  refundPaymentSchema,
  readSplitPayments,
  renewMembershipSchema,
  reversePaymentSchema,
  splitPaymentErrors,
} from '@/lib/validation/payments'

export type MembershipActionState = {
  error?: string
  success?: string
  fieldErrors?: Record<string, string[]>
  /**
   * Set when the action produced something worth handing over on paper, so the
   * panel can offer the print view while the desk still has the member there.
   */
  document?: { href: string; label: string }
}


function revalidateMember(memberId: string) {
  revalidatePath(`/members/${memberId}`)
  revalidatePath('/members/[id]', 'page')
  revalidatePath('/members')
  revalidatePath('/payments')
  revalidatePath('/')
}

function optional(formData: FormData, key: string) {
  const value = formData.get(key)
  return value === null ? undefined : String(value)
}

/**
 * Plans on sale at one branch, for the renew dialog to swap in as the branch
 * changes. A read, but exposed as an action so the panel needs no route.
 */
export async function loadPlansForBranch(branchId: string) {
  const staff = await requirePermission('payments.collect')

  const empty = {
    plans: [],
    fees: [] as CatalogueFee[],
    catalogueEnabled: false,
    standardSignupFeePaisa: 0,
  }

  const parsed = z.uuid().safeParse(branchId)
  if (!parsed.success) return empty

  if (staff.role !== 'owner' && !staff.branchIds.includes(parsed.data)) {
    return empty
  }

  // The fee setup travels with the plans because the counter has to quote the
  // same total the RPC will charge and the invoice will print. Fees are fetched
  // once for the org and matched to the chosen plan on the client, so picking a
  // different plan needs no round trip.
  const [plans, fees, feeContext] = await Promise.all([
    listPlansForBranch(parsed.data),
    listActiveFees(),
    getFeeContext(staff.orgId),
  ])

  return {
    catalogueEnabled: feeContext.catalogueEnabled,
    standardSignupFeePaisa: feeContext.standardSignupFeePaisa,
    fees: fees.map(
      (fee): CatalogueFee => ({
        id: fee.id,
        name: fee.name,
        charge_rule: fee.charge_rule,
        amount_paisa: fee.amount_paisa,
        all_plans: fee.all_plans,
        plan_ids: fee.plan_ids,
        sort_order: fee.sort_order,
      })
    ),
    plans: plans.map((plan) => ({
      id: plan.id,
      name: plan.name,
      plan_type: plan.plan_type,
      duration_days: plan.duration_days,
      session_count: plan.session_count,
      price_paisa: plan.price_paisa,
      signup_fee_paisa: plan.signup_fee_paisa,
    })),
  }
}

export async function renewMembership(
  _prevState: MembershipActionState,
  formData: FormData
): Promise<MembershipActionState> {
  const staff = await requirePermission('payments.collect')

  const parsed = renewMembershipSchema.safeParse({
    memberId: formData.get('memberId'),
    planId: formData.get('planId'),
    branchId: formData.get('branchId'),
    startDate: optional(formData, 'startDate'),
    discountPaisa: optional(formData, 'discountPaisa'),
    discountReason: optional(formData, 'discountReason'),
    discountNote: optional(formData, 'discountNote'),
    couponCode: optional(formData, 'couponCode'),
    couponDiscountPaisa: optional(formData, 'couponDiscountPaisa'),
    amountPaidPaisa: optional(formData, 'amountPaidPaisa'),
    method: formData.get('method') ?? undefined,
    referenceNo: optional(formData, 'referenceNo'),
    notes: optional(formData, 'notes'),
  })

  // Money taken by two methods. When present its lines are the whole payment
  // and the single amount box was never mounted, so it parsed as 0.
  const split = readSplitPayments(formData)

  if (!parsed.success || (split && !split.success)) {
    return {
      fieldErrors: {
        ...(parsed.success ? {} : z.flattenError(parsed.error).fieldErrors),
        ...(split && !split.success ? { splitPayments: splitPaymentErrors(split.error) } : {}),
      },
    }
  }
  const splitPayments = split?.success ? split.data : null

  // RLS would reject the insert anyway, but as an opaque policy error. Saying
  // it here keeps the message on the field that caused it.
  if (staff.role !== 'owner' && !staff.branchIds.includes(parsed.data.branchId)) {
    return { fieldErrors: { branchId: ['You can only sell at your own branch.'] } }
  }

  if (parsed.data.couponCode) {
    const problem = await couponSaleProblem({
      code: parsed.data.couponCode,
      shownPaisa: parsed.data.couponDiscountPaisa,
      planId: parsed.data.planId,
      branchId: parsed.data.branchId,
      memberId: parsed.data.memberId,
    })
    if (problem) return { fieldErrors: { couponCode: [problem] } }
  }

  let result: Awaited<ReturnType<typeof renewMembershipRow>>
  try {
    result = await renewMembershipRow({
      memberId: parsed.data.memberId,
      planId: parsed.data.planId,
      branchId: parsed.data.branchId,
      startDate: parsed.data.startDate,
      discountPaisa: parsed.data.discountPaisa,
      discountReason: parsed.data.discountReason,
      discountNote: parsed.data.discountNote,
      couponCode: parsed.data.couponCode,
      amountPaidPaisa: splitPayments ? 0 : parsed.data.amountPaidPaisa,
      method: splitPayments ? 'cash' : parsed.data.method,
      referenceNo: splitPayments ? null : parsed.data.referenceNo,
      notes: parsed.data.notes,
      payments: splitPayments,
    })
  } catch (error) {
    const message = rpcErrorMessage(error, 'The membership could not be sold.')
    const coupon = couponRefusal(message)
    if (coupon) return { fieldErrors: { couponCode: [coupon] } }
    // A split has no single amount box; its refusals sit under the two rows.
    if (splitPayments && /payment|method|reference/i.test(message)) {
      return { fieldErrors: { splitPayments: [message] } }
    }
    return { error: message }
  }

  revalidateMember(parsed.data.memberId)

  const due =
    result.due_paisa > 0
      ? `${formatMoney(result.due_paisa)} still due.`
      : 'Paid in full.'

  return {
    success: `Invoice ${result.invoice_no} raised for ${formatMoney(result.total_paisa)}. ${due}`,
    document: { href: `/invoices/${result.invoice_id}/print`, label: 'Print invoice' },
  }
}

export async function recordPayment(
  _prevState: MembershipActionState,
  formData: FormData
): Promise<MembershipActionState> {
  await requirePermission('payments.collect')

  const memberId = z.uuid().safeParse(formData.get('memberId'))

  const parsed = recordPaymentSchema.safeParse({
    invoiceId: formData.get('invoiceId'),
    amountPaisa: formData.get('amountPaisa'),
    method: formData.get('method') ?? undefined,
    referenceNo: optional(formData, 'referenceNo'),
    notes: optional(formData, 'notes'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  let result: Awaited<ReturnType<typeof recordPaymentRow>>
  try {
    result = await recordPaymentRow(parsed.data)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The payment could not be recorded.') }
  }

  if (memberId.success) revalidateMember(memberId.data)

  return {
    success:
      result.due_paisa > 0
        ? `${formatMoney(parsed.data.amountPaisa)} recorded. ${formatMoney(result.due_paisa)} still due.`
        : `${formatMoney(parsed.data.amountPaisa)} recorded. Invoice settled.`,
    document: { href: `/receipts/${result.payment_id}/print`, label: 'Print receipt' },
  }
}

export async function refundPayment(
  _prevState: MembershipActionState,
  formData: FormData
): Promise<MembershipActionState> {
  await requirePermission('payments.refund')

  const memberId = z.uuid().safeParse(formData.get('memberId'))

  const parsed = refundPaymentSchema.safeParse({
    paymentId: formData.get('paymentId'),
    amountPaisa: formData.get('amountPaisa'),
    reason: formData.get('reason'),
    method: formData.get('method') ?? undefined,
    referenceNo: optional(formData, 'referenceNo'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  let refund: Awaited<ReturnType<typeof refundPaymentRow>>
  try {
    refund = await refundPaymentRow(parsed.data)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The refund could not be recorded.') }
  }

  if (memberId.success) revalidateMember(memberId.data)

  return {
    success: `${formatMoney(parsed.data.amountPaisa)} refunded.`,
    document: {
      href: `/receipts/${refund.refund_id}/print`,
      label: 'Print refund receipt',
    },
  }
}

export async function freezeMembership(
  _prevState: MembershipActionState,
  formData: FormData
): Promise<MembershipActionState> {
  await requirePermission('memberships.freeze')

  const memberId = z.uuid().safeParse(formData.get('memberId'))

  const parsed = freezeMembershipSchema.safeParse({
    membershipId: formData.get('membershipId'),
    notes: optional(formData, 'notes'),
    frozenUntil: formData.get('frozenUntil'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  let result: Awaited<ReturnType<typeof freezeMembershipRow>>
  try {
    result = await freezeMembershipRow(
      parsed.data.membershipId,
      parsed.data.notes,
      parsed.data.frozenUntil
    )
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The membership could not be frozen.') }
  }

  if (memberId.success) revalidateMember(memberId.data)

  const days = result.days ?? 0
  return {
    success: `Membership frozen for ${days} day${days === 1 ? '' : 's'}. It unfreezes on its own on ${formatDate(parsed.data.frozenUntil)}.`,
  }
}

export async function unfreezeMembership(
  _prevState: MembershipActionState,
  formData: FormData
): Promise<MembershipActionState> {
  await requirePermission('memberships.freeze')

  const memberId = z.uuid().safeParse(formData.get('memberId'))

  const parsed = membershipIdSchema.safeParse({
    membershipId: formData.get('membershipId'),
  })

  if (!parsed.success) {
    return { error: 'That membership could not be found.' }
  }

  let result: Awaited<ReturnType<typeof unfreezeMembershipRow>>
  try {
    result = await unfreezeMembershipRow(parsed.data.membershipId)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The membership could not be unfrozen.') }
  }

  if (memberId.success) revalidateMember(memberId.data)

  const days = result.paused_days
  return {
    success:
      days > 0
        ? `Membership active again. End date moved out by ${days} day${days === 1 ? '' : 's'}.`
        : 'Membership active again.',
  }
}

export async function cancelMembership(
  _prevState: MembershipActionState,
  formData: FormData
): Promise<MembershipActionState> {
  await requirePermission('memberships.cancel')

  const memberId = z.uuid().safeParse(formData.get('memberId'))

  const parsed = cancelMembershipSchema.safeParse({
    membershipId: formData.get('membershipId'),
    reason: formData.get('reason'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  try {
    await cancelMembershipRow(parsed.data.membershipId, parsed.data.reason)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The membership could not be cancelled.') }
  }

  if (memberId.success) revalidateMember(memberId.data)

  return { success: 'Membership cancelled.' }
}


/**
 * Moving -- or correcting -- the window of a membership already sold. Owners
 * and managers only, checked here so the button can be hidden and again inside
 * the RPC, which is what the Flutter app will hit.
 */
export async function adjustMembershipDates(
  _prevState: MembershipActionState,
  formData: FormData
): Promise<MembershipActionState> {
  await requirePermission('memberships.adjust')

  const memberId = z.uuid().safeParse(formData.get('memberId'))

  const parsed = adjustMembershipDatesSchema.safeParse({
    membershipId: formData.get('membershipId'),
    startDate: formData.get('startDate'),
    endDate: optional(formData, 'endDate') || undefined,
    reason: formData.get('reason'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  let result: Awaited<ReturnType<typeof adjustMembershipDatesRow>>
  try {
    result = await adjustMembershipDatesRow(parsed.data)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The dates could not be changed.') }
  }

  if (memberId.success) revalidateMember(memberId.data)

  // Two separate facts, and the desk cares about both: where it runs now, and
  // whether the member ended up with more or fewer days than they paid for.
  const moved = result.days_moved
  const changed = result.days_changed
  const term = changed - moved

  const window = result.end_date
    ? `Runs ${formatDate(result.start_date)} to ${formatDate(result.end_date)}.`
    : `Starts ${formatDate(result.start_date)}.`

  const movement =
    moved !== 0
      ? ` Pushed back ${Math.abs(moved)} day${Math.abs(moved) === 1 ? '' : 's'}${
          term === 0 ? ', same length' : ''
        }.`
      : ''

  const length =
    term !== 0
      ? ` ${term > 0 ? 'Gained' : 'Lost'} ${Math.abs(term)} day${Math.abs(term) === 1 ? '' : 's'}.`
      : ''

  return { success: `${window}${movement}${length}` }
}


/**
 * The price agreed again after the sale. The member negotiated 6,600 down to
 * 6,000 and the owner said yes, so the discount grows and the invoice total
 * falls with it; the plan's price stays what it was. Owners and managers only,
 * checked here so the button can be hidden and again inside the RPC, which is
 * what the Flutter app will hit.
 */
export async function adjustMembershipDiscount(
  _prevState: MembershipActionState,
  formData: FormData
): Promise<MembershipActionState> {
  await requirePermission('memberships.adjust')

  const memberId = z.uuid().safeParse(formData.get('memberId'))

  const parsed = adjustMembershipDiscountSchema.safeParse({
    membershipId: formData.get('membershipId'),
    discountPaisa: formData.get('discountPaisa'),
    discountReason: optional(formData, 'discountReason'),
    discountNote: optional(formData, 'discountNote'),
    reason: formData.get('reason'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  let result: Awaited<ReturnType<typeof adjustMembershipDiscountRow>>
  try {
    result = await adjustMembershipDiscountRow(parsed.data)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The price could not be changed.') }
  }

  if (memberId.success) revalidateMember(memberId.data)

  const due =
    result.due_paisa > 0
      ? `${formatMoney(result.due_paisa)} still due.`
      : 'Nothing outstanding.'

  return {
    success: `Invoice ${result.invoice_no} is now ${formatMoney(result.total_paisa)}. ${due}`,
    // The member is standing there having just agreed a different number, so
    // the corrected bill is the thing they should walk out with.
    document: { href: `/invoices/${result.invoice_id}/print`, label: 'Print invoice' },
  }
}


/**
 * The payment that was rung up but never handed over. Owner and manager only,
 * checked here and again in the RPC; the front desk records money, it does not
 * decide that money never came.
 */
export async function reversePayment(
  _prevState: MembershipActionState,
  formData: FormData
): Promise<MembershipActionState> {
  await requirePermission('payments.reverse')

  const memberId = z.uuid().safeParse(formData.get('memberId'))

  const parsed = reversePaymentSchema.safeParse({
    paymentId: formData.get('paymentId'),
    reason: formData.get('reason'),
    amountPaisa: optional(formData, 'amountPaisa'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  let result: Awaited<ReturnType<typeof reversePaymentRow>>
  try {
    result = await reversePaymentRow(parsed.data)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The payment could not be reversed.') }
  }

  if (memberId.success) revalidateMember(memberId.data)

  // The amount comes back negative from the RPC; the desk reads it as money.
  const takenBack = formatMoney(Math.abs(result.amount_paisa))

  return {
    success:
      result.invoice_no && result.due_paisa !== null
        ? `${takenBack} taken back. Invoice ${result.invoice_no} owes ${formatMoney(result.due_paisa)}.`
        : `${takenBack} taken back. It no longer counts against the drawer.`,
    // A correction is the one document the member is most likely to argue
    // about, so offer it on the spot like every other outcome here rather
    // than making the desk hunt for it in the history table.
    document: {
      href: `/receipts/${result.reversal_id}/print`,
      label: 'Print correction note',
    },
  }
}

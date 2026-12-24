import type { CouponCheck } from '@/lib/coupons'
import { checkCoupon } from '@/lib/db/coupons'
import { formatMoney } from '@/lib/format'
import { createClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/types/database'
import { toRpcPayments, type SplitPaymentLine } from '@/lib/validation/payments'

type DiscountReason = Database['public']['Enums']['discount_reason']

export type MembershipRow = Database['public']['Tables']['memberships']['Row']
export type InvoiceRow = Database['public']['Tables']['invoices']['Row']
export type PaymentMethod = Database['public']['Enums']['payment_method']

type RpcResult = Record<string, string | number | null>

function unwrap<T>(result: { data: unknown; error: { message: string; code?: string } | null }) {
  if (result.error) throw result.error
  return result.data as T
}

/** Newest first. This is the history strip on the member profile. */
export async function listMembershipsForMember(memberId: string) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('memberships')
    .select('*')
    .eq('member_id', memberId)
    .order('start_date', { ascending: false })
    .order('created_at', { ascending: false })

  if (error) throw error
  return data
}

export async function listInvoicesForMember(memberId: string) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('invoices')
    .select('*')
    .eq('member_id', memberId)
    .order('issued_on', { ascending: false })
    .order('created_at', { ascending: false })

  if (error) throw error
  return data
}

// Every write below is a single Postgres RPC, so the membership, its invoice,
// and any payment either all land or none do. See supabase/migrations for the
// function bodies; these are thin, typed wrappers.

/**
 * The newest memberships sold across the scope, named and priced.
 *
 * Ordered by created_at rather than start_date: this answers "what was sold",
 * and a membership keyed today for a start date next week was still today's
 * sale. previous_membership_id is what separates a new member from a renewal
 * -- the caller reads it rather than a flag, because that column is already
 * the chain the rest of the system walks.
 */
export async function recentMemberships(args: {
  branchIds?: string[] | null
  limit?: number
} = {}) {
  const supabase = await createClient()

  let request = supabase
    .from('memberships')
    // The fkey resolves to both members and the overview view, so the embed
    // names the relation alongside the key.
    .select(
      'id, member_id, plan_name, price_paisa, discount_paisa, signup_fee_paisa, signup_fee_waived_paisa, start_date, end_date, previous_membership_id, created_at, cancelled_at, member:members!memberships_member_fkey(full_name, member_code), branch:branches!memberships_branch_fkey(name), seller:staff!memberships_sold_by_fkey(full_name)'
    )
    .is('cancelled_at', null)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(args.limit ?? 6)

  if (args.branchIds) {
    request = request.in('branch_id', args.branchIds)
  }

  const { data, error } = await request

  if (error) throw error
  return data ?? []
}

/**
 * Active (non-void) invoices for a small batch of recent memberships, keyed by
 * membership_id. Filters by member_id alongside membership_id so Postgres can
 * use invoices_member_idx.
 */
export async function invoicesForMemberships(
  memberships: Array<{ id: string; member_id: string }>
) {
  if (memberships.length === 0) return {}

  const supabase = await createClient()
  const memberIds = [...new Set(memberships.map((m) => m.member_id))]
  const membershipIds = memberships.map((m) => m.id)

  const { data, error } = await supabase
    .from('invoices')
    .select(
      'membership_id, invoice_no, total_paisa, paid_paisa, due_paisa, discount_paisa, status'
    )
    .in('member_id', memberIds)
    .in('membership_id', membershipIds)
    .neq('status', 'void')

  if (error) throw error

  const map: Record<string, (typeof data)[number]> = {}
  for (const row of data ?? []) {
    if (row.membership_id && !(row.membership_id in map)) {
      map[row.membership_id] = row
    }
  }
  return map
}

/**
 * The last look before a coupon sale: a reason not to go ahead, or null. The
 * sale works the amount out for itself, so a coupon edited while the form was
 * open would charge a figure the desk never saw.
 */
export async function couponSaleProblem(sale: {
  code: string
  shownPaisa: number | undefined
  planId: string
  branchId: string
  memberId: string | null
}): Promise<string | null> {
  let check: CouponCheck
  try {
    check = await checkCoupon(sale.code, sale)
  } catch {
    return `${sale.code} could not be checked. Try again, or sell without it.`
  }
  if (!check.ok) return check.reason
  if (sale.shownPaisa !== undefined && check.discount_paisa !== sale.shownPaisa) {
    return `${check.code} now takes off ${formatMoney(check.discount_paisa)}, not ${formatMoney(sale.shownPaisa)}. Add it again to use it.`
  }
  return null
}

/** The sentence of a sale the database refused over its coupon, or null. */
export function couponRefusal(message: string | undefined) {
  return message?.match(/^(?:[A-Z0-9]{5}:\s*)?Coupon: ([\s\S]+)$/)?.[1] ?? null
}

export async function renewMembership(args: {
  memberId: string
  planId: string
  branchId: string
  startDate?: string | null
  discountPaisa?: number
  discountReason?: DiscountReason | null
  discountNote?: string | null
  /** Instead of a discount: the database works out the amount. */
  couponCode?: string | null
  amountPaidPaisa?: number
  method?: PaymentMethod
  referenceNo?: string | null
  notes?: string | null
  /** Money split across two methods; sent as p_payments. */
  payments?: SplitPaymentLine[] | null
}) {
  const supabase = await createClient()

  return unwrap<{
    membership_id: string
    invoice_id: string
    invoice_no: string
    payment_id: string | null
    payment_ids: string[]
    start_date: string
    end_date: string | null
    total_paisa: number
    due_paisa: number
  }>(
    await supabase.rpc('renew_membership', {
      p_member_id: args.memberId,
      p_plan_id: args.planId,
      p_branch_id: args.branchId,
      p_start_date: args.startDate ?? undefined,
      p_discount_paisa: args.discountPaisa ?? 0,
      p_discount_reason: args.discountReason ?? undefined,
      p_discount_note: args.discountNote ?? undefined,
      p_coupon_code: args.couponCode ?? undefined,
      p_amount_paid_paisa: args.amountPaidPaisa ?? 0,
      p_method: args.method ?? 'cash',
      p_reference_no: args.referenceNo ?? undefined,
      p_notes: args.notes ?? undefined,
      p_payments: args.payments ? toRpcPayments(args.payments) : undefined,
    })
  )
}

export async function freezeMembership(
  membershipId: string,
  notes: string | null,
  frozenUntil: string
) {
  const supabase = await createClient()
  return unwrap<{
    membership_id: string
    frozen_on: string
    frozen_until: string | null
    days: number | null
  }>(
    await supabase.rpc('freeze_membership', {
      p_membership_id: membershipId,
      p_notes: notes ?? undefined,
      p_frozen_until: frozenUntil,
    })
  )
}

/**
 * Every freeze this member has had, newest first, with the plan it paused.
 * Written by a trigger on memberships, so it is complete from 2026-12-02;
 * freezes before that survive only as memberships.frozen_days.
 */
export async function listFreezesForMember(memberId: string) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('membership_freezes')
    .select(
      'id, membership_id, frozen_on, planned_until, resumed_on, days, ended_by, notes, created_at, membership:memberships!membership_freezes_membership_fkey(plan_name)'
    )
    .eq('member_id', memberId)
    .order('frozen_on', { ascending: false })
    .order('created_at', { ascending: false })

  if (error) throw error
  return data ?? []
}

export async function unfreezeMembership(membershipId: string) {
  const supabase = await createClient()
  return unwrap<{ membership_id: string; paused_days: number; end_date: string | null }>(
    await supabase.rpc('unfreeze_membership', { p_membership_id: membershipId })
  )
}

/**
 * The window moves; the sale does not. Plan, price, discount and branch are
 * still refused by guard_membership_immutability, and the start date only moves
 * through this RPC, only before anyone has checked in against it.
 */
export async function adjustMembershipDates(args: {
  membershipId: string
  startDate: string
  endDate: string | null
  reason: string
}) {
  const supabase = await createClient()

  return unwrap<{
    membership_id: string
    member_id: string
    previous_start_date: string
    previous_end_date: string | null
    start_date: string
    end_date: string | null
    days_moved: number
    days_changed: number
    status: Database['public']['Enums']['membership_status']
  }>(
    await supabase.rpc('adjust_membership_dates', {
      p_membership_id: args.membershipId,
      p_start_date: args.startDate,
      // A session pack sold without a validity window genuinely has no end
      // date, and the RPC takes a null for it. The generated Args type has no
      // way to say that -- a date argument with no default reads as non-null.
      p_end_date: args.endDate as string,
      p_reason: args.reason,
    })
  )
}

/**
 * The price comes down after the sale. price_paisa and the invoice subtotal do
 * not move -- the plan's price is a fact -- so what changes is the discount,
 * on the membership and on the invoice the member is handed. Owner or branch
 * manager only, and never below what has already been collected.
 */
export async function adjustMembershipDiscount(args: {
  membershipId: string
  discountPaisa: number
  discountReason: Database['public']['Enums']['discount_reason'] | null
  discountNote: string | null
  reason: string
}) {
  const supabase = await createClient()

  return unwrap<{
    membership_id: string
    member_id: string
    invoice_id: string
    invoice_no: string
    subtotal_paisa: number
    previous_discount_paisa: number
    discount_paisa: number
    discount_reason: Database['public']['Enums']['discount_reason'] | null
    total_paisa: number
    paid_paisa: number
    due_paisa: number
    status: Database['public']['Enums']['invoice_status']
  }>(
    await supabase.rpc('adjust_membership_discount', {
      p_membership_id: args.membershipId,
      p_discount_paisa: args.discountPaisa,
      // The RPC refuses a null reason itself, with the same sentence the sale
      // uses. The generated Args type reads it as non-null because it has no
      // default.
      p_discount_reason: args.discountReason as Database['public']['Enums']['discount_reason'],
      p_reason: args.reason,
      p_discount_note: args.discountNote ?? undefined,
    })
  )
}

export async function cancelMembership(membershipId: string, reason: string) {
  const supabase = await createClient()
  return unwrap<RpcResult>(
    await supabase.rpc('cancel_membership', {
      p_membership_id: membershipId,
      p_reason: reason,
    })
  )
}

export async function setMemberLeft(memberId: string, reason?: string | null) {
  const supabase = await createClient()
  return unwrap<RpcResult>(
    await supabase.rpc('set_member_left', {
      p_member_id: memberId,
      p_reason: reason ?? undefined,
    })
  )
}

export async function reactivateMember(memberId: string) {
  const supabase = await createClient()
  return unwrap<RpcResult>(
    await supabase.rpc('reactivate_member', { p_member_id: memberId })
  )
}

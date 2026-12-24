import { createClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/types/database'

export type PaymentRow = Database['public']['Tables']['payments']['Row']
export type PaymentMethod = Database['public']['Enums']['payment_method']

function unwrap<T>(result: { data: unknown; error: { message: string; code?: string } | null }) {
  if (result.error) throw result.error
  return result.data as T
}

export type LastPayment = { paid_at: string; amount_paisa: number }

/**
 * Each member's most recent payment (refunds excluded), keyed by member id.
 * Members with no payment are absent from the map. One query for the whole
 * page of the members list rather than one per row; paid_at can be backdated,
 * so "last" is by paid_at, not insertion.
 */
export async function lastPaymentsForMembers(memberIds: string[]) {
  const latest: Record<string, LastPayment> = {}
  if (memberIds.length === 0) return latest

  const supabase = await createClient()

  const { data, error } = await supabase
    .from('payments')
    .select('member_id, paid_at, amount_paisa')
    .in('member_id', memberIds)
    .eq('kind', 'payment')
    .order('paid_at', { ascending: false })
    .order('id', { ascending: false })

  if (error) throw error

  // Newest first, so the first row seen for a member is their last payment.
  for (const row of data ?? []) {
    if (!(row.member_id in latest)) {
      latest[row.member_id] = { paid_at: row.paid_at, amount_paisa: row.amount_paisa }
    }
  }
  return latest
}

/** Payments and refunds for one member, newest first. */
export async function listPaymentsForMember(memberId: string) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('payments')
    .select('*, collector:staff!payments_collected_by_fkey(full_name)')
    .eq('member_id', memberId)
    .order('paid_at', { ascending: false })

  if (error) throw error
  return data
}

/**
 * The newest payments across the scope, named. The dashboard's activity strip
 * -- a handful of rows answering "what came in just now", which the daily
 * collection sheet answers for a whole day at a time.
 *
 * Refunds and reversals ride in the same table under `kind`, and they are left
 * in on purpose: money going back out is the row a desk most wants to notice
 * without being told.
 */
export async function recentPayments(args: {
  branchIds?: string[] | null
  limit?: number
} = {}) {
  const supabase = await createClient()

  let request = supabase
    .from('payments')
    // The fkey is ambiguous on its own -- it resolves to both members and the
    // overview view -- so the embed names the relation as well as the key.
    .select(
      'id, member_id, membership_id, amount_paisa, method, kind, paid_at, reference_no, reason, member:members!payments_member_fkey(full_name, member_code), collector:staff!payments_collected_by_fkey(full_name), branch:branches!payments_branch_fkey(name), invoice:invoices!payments_invoice_fkey(invoice_no, total_paisa, paid_paisa, due_paisa, status), membership:memberships!payments_membership_fkey(plan_name)'
    )
    .order('paid_at', { ascending: false })
    // paid_at can be backdated and rows written together share it, so the id
    // is the tiebreak that keeps the strip stable between renders.
    .order('id', { ascending: false })
    .limit(args.limit ?? 6)

  if (args.branchIds) {
    request = request.in('branch_id', args.branchIds)
  }

  const { data, error } = await request

  if (error) throw error
  return data ?? []
}

export async function recordPayment(args: {
  invoiceId: string
  amountPaisa: number
  method?: PaymentMethod
  referenceNo?: string | null
  notes?: string | null
}) {
  const supabase = await createClient()

  return unwrap<{
    payment_id: string
    invoice_id: string
    paid_paisa: number
    due_paisa: number
    status: Database['public']['Enums']['invoice_status']
  }>(
    await supabase.rpc('record_payment', {
      p_invoice_id: args.invoiceId,
      p_amount_paisa: args.amountPaisa,
      p_method: args.method ?? 'cash',
      p_reference_no: args.referenceNo ?? undefined,
      p_notes: args.notes ?? undefined,
    })
  )
}

export async function refundPayment(args: {
  paymentId: string
  amountPaisa: number
  reason: string
  method?: PaymentMethod
  referenceNo?: string | null
}) {
  const supabase = await createClient()

  return unwrap<{ refund_id: string; amount_paisa: number }>(
    await supabase.rpc('refund_payment', {
      p_payment_id: args.paymentId,
      p_amount_paisa: args.amountPaisa,
      p_reason: args.reason,
      p_method: args.method ?? undefined,
      p_reference_no: args.referenceNo ?? undefined,
    })
  )
}

/**
 * A payment that was recorded but never received. Mechanically a refund -- a
 * negative row the invoice totals follow straight back into a due -- but its
 * own kind, so the collection sheet can tell money given back from money that
 * never arrived. Owner and manager only; the RPC enforces that.
 */
export async function reversePayment(args: {
  paymentId: string
  reason: string
  /** What never arrived. Null takes the whole entry back. */
  amountPaisa?: number | null
}) {
  const supabase = await createClient()

  return unwrap<{
    reversal_id: string
    payment_id: string
    amount_paisa: number
    invoice_id: string | null
    invoice_no: string | null
    due_paisa: number | null
    status: Database['public']['Enums']['invoice_status'] | null
  }>(
    await supabase.rpc('reverse_payment', {
      p_payment_id: args.paymentId,
      p_reason: args.reason,
      p_amount_paisa: args.amountPaisa ?? undefined,
    })
  )
}

/** The drawer sheet: one row per branch, collector, method, and kind. */
export async function dailyCollection(
  args: { on?: string; to?: string; branchIds?: string[] | null } = {}
) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('daily_collection', {
    p_on: args.on ?? undefined,
    p_to: args.to ?? undefined,
    p_branch_ids: args.branchIds ?? undefined,
  })

  if (error) throw error
  return data
}

/**
 * The same day, one row per branch plus a totals row: gross, refunds, net, what
 * should be in the cash box, who paid, and what was billed. A separate call
 * from dailyCollection because it answers a different question at a different
 * grain -- see 20260920130000.
 *
 * The totals row is the one with a null branch_id.
 */
export async function dailyCollectionSummary(
  args: { on?: string; to?: string; branchIds?: string[] | null } = {}
) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('daily_collection_summary', {
    p_on: args.on ?? undefined,
    p_to: args.to ?? undefined,
    p_branch_ids: args.branchIds ?? undefined,
  })

  if (error) throw error
  return data ?? []
}

/**
 * Every payment taken on one day, named and timed. The whole day in one call:
 * the sheet expands rows on the client, and a query per expanded row would be a
 * round trip per click.
 */
export async function dailyCollectionDetail(
  args: { on?: string; to?: string; branchIds?: string[] | null } = {}
) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('daily_collection_detail', {
    p_on: args.on ?? undefined,
    p_to: args.to ?? undefined,
    p_branch_ids: args.branchIds ?? undefined,
  })

  if (error) throw error
  return data ?? []
}

export async function arrearsReport(branchIds?: string[] | null) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('arrears_report', {
    p_branch_ids: branchIds ?? undefined,
  })

  if (error) throw error
  return data
}

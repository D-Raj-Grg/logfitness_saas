import { parseCardNo } from '@/lib/cards/card-no'
import { orIlike } from '@/lib/db/like'
import { isRangeNotSatisfiable, lastPageFor } from '@/lib/db/paging'
import { createClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/types/database'
import { toRpcPayments, type SplitPaymentLine } from '@/lib/validation/payments'

type DiscountReason = Database['public']['Enums']['discount_reason']
import type { MemberListQuery } from '@/lib/validation/members'

export type MemberRow = Database['public']['Tables']['members']['Row']
export type MemberInsert = Database['public']['Tables']['members']['Insert']
export type MemberUpdate = Database['public']['Tables']['members']['Update']

/**
 * One row of the member_overview view. Every column is nullable in the
 * generated types because Postgres cannot prove view columns non-null, so the
 * list narrows the ones that are structurally guaranteed by the view.
 */
export type MemberOverviewRow = Omit<
  Database['public']['Views']['member_overview']['Row'],
  'id' | 'org_id' | 'member_code' | 'full_name' | 'phone' | 'status' | 'home_branch_id' | 'home_branch_name' | 'joined_on' | 'due_paisa'
> & {
  id: string
  org_id: string
  member_code: string
  full_name: string
  phone: string
  status: Database['public']['Enums']['member_status']
  home_branch_id: string
  home_branch_name: string
  joined_on: string
  due_paisa: number
}

export type MemberListResult = {
  rows: MemberOverviewRow[]
  total: number
  page: number
  pageSize: number
}

/**
 * A short run of digits ("4", "0004", "no. 4") is also the number printed on
 * a member's card, so the search finds the holder of card 0004 as well as the
 * phones that start with 4. Anything that is not a card number adds nothing.
 */
function cardNoClause(term: string) {
  if (!/^(no\.?\s*)?\d{1,4}$/i.test(term.trim())) return ''
  const n = parseCardNo(term)
  return n === null ? '' : `,card_no.eq.${n}`
}

function memberOr(term: string) {
  const prefix = orIlike(term, 'starts')
  return `phone.ilike.${prefix},member_code.ilike.${prefix},full_name.ilike.${orIlike(term, 'contains')}${cardNoClause(term)}`
}

/**
 * Server-side search, filter, and pagination over the overview view. The
 * search term matches the phone prefix, the member code prefix, or any part of
 * the name -- the three things a front desk is ever told.
 */
export async function listMembers(
  query: MemberListQuery,
  branchIds?: string[] | null
): Promise<MemberListResult> {
  const supabase = await createClient()

  const build = () => {
    let request = supabase
      .from('member_overview')
      .select('*', { count: 'exact' })

    // Archived members are hidden everywhere except the filter that asks for
    // them. They are still rows, still auditable, still restorable -- just not in
    // the list the desk works from all day.
    request =
      query.status === 'archived'
        ? request.not('archived_at', 'is', null)
        : request.is('archived_at', null)

    const term = query.q.trim()
    if (term) request = request.or(memberOr(term))

    // null means every branch RLS allows (an owner's aggregate); an array is a
    // real filter, whether the whole org (a multi-branch manager's aggregate)
    // or a single selected branch.
    if (branchIds) {
      request = request.in('home_branch_id', branchIds)
    }

    switch (query.status) {
      case 'archived':
        break
      case 'active':
      case 'expired':
      case 'frozen':
      case 'left':
        request = request.eq('status', query.status)
        break
      case 'expiring':
        request = request.eq('status', 'active').lte('days_to_expiry', 7)
        break
      case 'dues':
        request = request.gt('due_paisa', 0)
        break
    }

    const ascending = query.dir === 'asc'

    switch (query.sort) {
      case 'name':
        request = request.order('full_name', { ascending })
        break
      case 'dues':
        request = request.order('due_paisa', { ascending })
        break
      case 'expiry':
        // A member with no end date has no expiry to be sorted by, so they sit
        // after everyone who does, whichever way the column points.
        request = request.order('days_to_expiry', { ascending, nullsFirst: false })
        break
      case 'code':
        break
    }

    // Names and amounts repeat -- duplicates, common names, a table of members
    // who all owe nothing. Without a unique final sort key the page boundary is
    // undefined, so a member can show up on two pages while another shows up on
    // none. member_code is unique per org and is the entry feed in its own
    // right, which is why the default sort needs nothing but this line. It is
    // text, so the ordering is lexicographic -- correct while the counter is
    // padded to five digits, which is 99,999 members in one org.
    return request.order('member_code', { ascending: query.sort === 'code' ? ascending : true })
  }

  let page = query.page
  let from = (page - 1) * query.pageSize
  let { data, error, count } = await build().range(from, from + query.pageSize - 1)

  // A page past the end (a stale link, rows since filtered away): the last
  // real page instead of an error.
  if (error && isRangeNotSatisfiable(error)) {
    const { count: total } = await build().range(0, 0)
    page = lastPageFor(total ?? 0, query.pageSize)
    from = (page - 1) * query.pageSize
    ;({ data, error, count } = await build().range(from, from + query.pageSize - 1))
  }
  if (error) throw error

  return {
    rows: (data ?? []) as MemberOverviewRow[],
    total: count ?? 0,
    page,
    pageSize: query.pageSize,
  }
}

/**
 * The check-in box. Deliberately not listMembers(): the desk types a phone
 * number and wants a handful of hits back in one round trip, not a paginated
 * page with a count query attached to it.
 */
export async function searchMembersForCheckIn(term: string, limit = 8) {
  const cleaned = term.trim()
  if (!cleaned) return [] as MemberOverviewRow[]

  const supabase = await createClient()

  const { data, error } = await supabase
    .from('member_overview')
    .select('*')
    .is('archived_at', null)
    .or(memberOr(cleaned))
    .order('full_name')
    .limit(limit)

  if (error) throw error
  return (data ?? []) as MemberOverviewRow[]
}

export async function getMember(memberId: string) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('members')
    .select('*')
    .eq('id', memberId)
    .maybeSingle()

  if (error) throw error
  return data
}

export async function getMemberOverview(memberId: string) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('member_overview')
    .select('*')
    .eq('id', memberId)
    .maybeSingle()

  if (error) throw error
  return data as MemberOverviewRow | null
}

export type RegisterMemberResult = {
  member_id: string
  member_code: string
  sold: boolean
  /** Present only when a plan was sold. Mirrors renew_membership's own shape. */
  membership_id?: string
  invoice_id?: string
  invoice_no?: string
  payment_id?: string | null
  /** Every payments row the sale wrote: two when the money was split. */
  payment_ids?: string[]
  start_date?: string
  end_date?: string | null
  total_paisa?: number
  due_paisa?: number
}

/**
 * Registration and the optional first sale, in one transaction. A sale that is
 * refused registers nobody -- see the register_member migration for why that
 * matters at the desk.
 *
 * The error carries a `hint` of 'member' or 'sale' saying which half refused,
 * which is how the Server Action lands the message on the right field.
 */
export async function registerMember(args: {
  fullName: string
  phone: string
  homeBranchId: string
  email?: string | null
  dateOfBirth?: string | null
  gender?: Database['public']['Enums']['member_gender'] | null
  address?: string | null
  emergencyContactName?: string | null
  emergencyContactPhone?: string | null
  notes?: string | null
  profession?: string | null
  bloodGroup?: string | null
  planId?: string | null
  discountPaisa?: number
  discountReason?: DiscountReason | null
  discountNote?: string | null
  /** Instead of a discount: the database works out the amount. */
  couponCode?: string | null
  amountPaidPaisa?: number
  method?: Database['public']['Enums']['payment_method']
  referenceNo?: string | null
  /** Sale only. Null lets the RPC resolve it, which for a new member is today. */
  startDate?: string | null
  /**
   * Sale only: the money split across two methods. Sent as p_payments, and
   * then amountPaidPaisa / method / referenceNo are left at their defaults.
   */
  payments?: SplitPaymentLine[] | null
}): Promise<RegisterMemberResult> {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('register_member', {
    p_full_name: args.fullName,
    p_phone: args.phone,
    p_home_branch_id: args.homeBranchId,
    p_email: args.email ?? undefined,
    p_date_of_birth: args.dateOfBirth ?? undefined,
    p_gender: args.gender ?? undefined,
    p_address: args.address ?? undefined,
    p_emergency_contact_name: args.emergencyContactName ?? undefined,
    p_emergency_contact_phone: args.emergencyContactPhone ?? undefined,
    p_notes: args.notes ?? undefined,
    p_plan_id: args.planId ?? undefined,
    p_discount_paisa: args.discountPaisa ?? 0,
    p_discount_reason: args.discountReason ?? undefined,
    p_discount_note: args.discountNote ?? undefined,
    p_coupon_code: args.couponCode ?? undefined,
    p_amount_paid_paisa: args.amountPaidPaisa ?? 0,
    p_method: args.method ?? 'cash',
    p_reference_no: args.referenceNo ?? undefined,
    p_start_date: args.startDate ?? undefined,
    p_payments: args.payments ? toRpcPayments(args.payments) : undefined,
    p_profession: args.profession ?? undefined,
    p_blood_group: args.bloodGroup ?? undefined,
  })

  if (error) throw error
  return data as unknown as RegisterMemberResult
}

export async function insertMember(values: MemberInsert) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('members')
    .insert(values)
    .select('id, member_code')
    .single()

  if (error) throw error
  return data
}

export async function updateMember(memberId: string, values: MemberUpdate) {
  const supabase = await createClient()

  // RLS turns a refused update into "no rows", not an error. Callers delete the
  // old photo after this returns, so silence here would lose it.
  const { data, error } = await supabase
    .from('members')
    .update(values)
    .eq('id', memberId)
    .select('id')

  if (error) throw error
  if (data.length === 0) throw new Error('Member not updated: no access to their branch.')
}

/**
 * Archiving hides a member from every default list without touching a single
 * membership, invoice or payment. Restoring puts them back. Both are RPCs
 * because the audit trail and the "already archived" rule belong next to the
 * write, where the Flutter app will reach them too.
 */
export async function archiveMember(memberId: string, reason?: string | null) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('archive_member', {
    p_member_id: memberId,
    p_reason: reason ?? undefined,
  })

  if (error) throw error
  return data as unknown as { member_id: string; archived_at: string }
}

export async function restoreMember(memberId: string) {
  const supabase = await createClient()

  const { error } = await supabase.rpc('restore_member', { p_member_id: memberId })

  if (error) throw error
}

/**
 * The real delete, and the reason archiving exists. The row goes, and the
 * cascade takes its memberships, invoices and payments with it. No RPC: the
 * "owners delete members" policy is the whole rule, so a non-owner's delete
 * simply matches nothing -- which is why the caller checks the count rather
 * than trusting a silent success.
 */
export async function deleteMember(memberId: string) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('members')
    .delete()
    .eq('id', memberId)
    .select('id')

  if (error) throw error
  return (data ?? []).length > 0
}

/** Counts for the dashboard tiles: expiring within 7 days, expired, frozen. */
export async function memberStatusCounts(branchIds?: string[] | null) {
  const supabase = await createClient()

  const base = () => {
    let request = supabase
      .from('member_overview')
      .select('id', { count: 'exact', head: true })
      .is('archived_at', null)
    if (branchIds) request = request.in('home_branch_id', branchIds)
    return request
  }

  const [active, expiring, expired, frozen, dues] = await Promise.all([
    base().eq('status', 'active'),
    base().eq('status', 'active').lte('days_to_expiry', 7),
    base().eq('status', 'expired'),
    base().eq('status', 'frozen'),
    base().gt('due_paisa', 0),
  ])

  for (const result of [active, expiring, expired, frozen, dues]) {
    if (result.error) throw result.error
  }

  return {
    active: active.count ?? 0,
    expiring: expiring.count ?? 0,
    expired: expired.count ?? 0,
    frozen: frozen.count ?? 0,
    withDues: dues.count ?? 0,
  }
}

// --------------------------------------------------------------------------
// member app: who was invited, who signed in
// --------------------------------------------------------------------------

export type MemberAppState = {
  invited_at: string | null
  first_login_at: string | null
  last_login_at: string | null
}

/** App invite / sign-in state for one page of members, in one query. */
export async function appStateForMembers(memberIds: string[]) {
  const state: Record<string, MemberAppState> = {}
  if (memberIds.length === 0) return state
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('members')
    .select('id, app_invited_at, app_first_login_at, app_last_login_at')
    .in('id', memberIds)
  if (error) throw error
  for (const row of data ?? []) {
    state[row.id] = {
      invited_at: row.app_invited_at,
      first_login_at: row.app_first_login_at,
      last_login_at: row.app_last_login_at,
    }
  }
  return state
}

export type AppAdoption = { signedIn: number; invitedWaiting: number; notInvited: number }

/** Active members split by app state, within the branches in view. */
export async function appAdoption(branchIds?: string[] | null): Promise<AppAdoption> {
  const supabase = await createClient()
  const base = () => {
    let q = supabase
      .from('members')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'active')
      .is('archived_at', null)
    if (branchIds && branchIds.length > 0) q = q.in('home_branch_id', branchIds)
    return q
  }
  const [signedIn, invitedWaiting, notInvited] = await Promise.all([
    base().not('app_first_login_at', 'is', null),
    base().is('app_first_login_at', null).not('app_invited_at', 'is', null),
    base().is('app_first_login_at', null).is('app_invited_at', null),
  ])
  for (const r of [signedIn, invitedWaiting, notInvited]) if (r.error) throw r.error
  return {
    signedIn: signedIn.count ?? 0,
    invitedWaiting: invitedWaiting.count ?? 0,
    notInvited: notInvited.count ?? 0,
  }
}

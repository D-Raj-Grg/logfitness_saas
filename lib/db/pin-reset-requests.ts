import { createClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/types/database'

export type PinResetRequestRow = Database['public']['Tables']['pin_reset_requests']['Row']

/**
 * A member waiting for a new app PIN, with the member it is about. The member
 * half comes from member_overview (the table cannot embed a view), the same
 * shape the renewal requests use, minus the plan.
 */
export type PendingPinResetRequest = PinResetRequestRow & {
  member: {
    id: string
    full_name: string
    member_code: string
    phone: string
    home_branch_id: string
    card_no: number | null
  } | null
}

type OverviewSlice = NonNullable<PendingPinResetRequest['member']>

function unwrap<T>(result: {
  data: unknown
  error: { message: string; code?: string } | null
}) {
  if (result.error) throw result.error
  return result.data as T
}

const OVERVIEW_COLUMNS = 'id, full_name, member_code, phone, home_branch_id, card_no'

/**
 * Everyone waiting for a PIN, newest ask first. `branchIds` is the header's
 * branch scope (null = every branch RLS allows), as listPendingRenewalRequests.
 */
export async function listPendingPinResetRequests(
  branchIds?: string[] | null
): Promise<PendingPinResetRequest[]> {
  const supabase = await createClient()

  const requests =
    unwrap<PinResetRequestRow[]>(
      await supabase
        .from('pin_reset_requests')
        .select('*')
        .eq('status', 'pending')
        .order('last_requested_at', { ascending: false })
    ) ?? []
  if (requests.length === 0) return []

  let overview = supabase
    .from('member_overview')
    .select(OVERVIEW_COLUMNS)
    .in('id', [...new Set(requests.map((row) => row.member_id))])
  if (branchIds) overview = overview.in('home_branch_id', branchIds)

  const members = new Map(
    (unwrap<OverviewSlice[]>(await overview) ?? []).map((member) => [member.id, member])
  )

  // Outside the branch filter: not on this screen. Unreadable member: still
  // listed, so a waiting member is never silently dropped.
  return requests
    .filter((row) => !branchIds || members.has(row.member_id))
    .map((row) => ({ ...row, member: members.get(row.member_id) ?? null }))
}

/** How many are waiting, with the same branch filter as the list. */
export async function countPendingPinResetRequests(
  branchIds?: string[] | null
): Promise<number> {
  const supabase = await createClient()

  if (!branchIds) {
    const { count, error } = await supabase
      .from('pin_reset_requests')
      .select('id', { head: true, count: 'exact' })
      .eq('status', 'pending')
    if (error) throw error
    return count ?? 0
  }

  const pending = unwrap<{ member_id: string }[]>(
    await supabase.from('pin_reset_requests').select('member_id').eq('status', 'pending')
  )
  if (!pending || pending.length === 0) return 0

  const { count, error } = await supabase
    .from('member_overview')
    .select('id', { head: true, count: 'exact' })
    .in('id', [...new Set(pending.map((row) => row.member_id))])
    .in('home_branch_id', branchIds)
  if (error) throw error
  return count ?? 0
}

/**
 * Issue a new PIN and queue it by SMS to the phone on the member's record.
 * Returns the masked number ("98172xxxxx") -- never the PIN. Any pending
 * request for the member closes by itself (delivery 'sms').
 */
export async function sendMemberPinSms(memberId: string): Promise<{ to: string }> {
  const supabase = await createClient()
  const result = unwrap<{ result?: string; to?: string } | null>(
    await supabase.rpc('send_member_pin_sms', { p_member_id: memberId })
  )
  return { to: result?.to ?? '' }
}

/** Dismiss a pending request (status rejected). Raises if it is already closed. */
export async function dismissPinResetRequest(requestId: string) {
  const supabase = await createClient()
  const { error } = await supabase.rpc('handle_pin_reset_request', {
    p_request_id: requestId,
  })
  if (error) throw error
}

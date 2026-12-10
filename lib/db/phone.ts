import { createClient } from '@/lib/supabase/server'
import { escapeLike } from '@/lib/db/like'
import { isRangeNotSatisfiable, lastPageFor } from '@/lib/db/paging'
import type { Database, Json } from '@/lib/types/database'

/**
 * The Phone page: SMS threads, the call log and opt-outs on the gym's SIM
 * (docs/sms-modem.md § Phone). Reads and replies go through the security-
 * definer RPCs in migration 20261206130300, which refuse anyone but the owner
 * and managers; the call log and opt-outs are read straight from their tables
 * under the same RLS rule.
 */

function unwrap<T>(result: { data: unknown; error: { message: string; code?: string } | null }) {
  if (result.error) throw result.error
  return result.data as T
}

export type PhoneConversation = {
  msisdn: string
  member_id: string | null
  member_name: string | null
  visitor_id: string | null
  visitor_name: string | null
  last_at: string
  last_body: string
  last_dir: 'in' | 'out'
  last_status: string | null
  last_delivery: 'pending' | 'delivered' | 'failed' | null
  unread: number
}

export type PhoneInboundMessage = {
  id: string
  dir: 'in'
  body: string
  at: string
  parts: number
  keyword: 'stop' | 'start' | null
  read: boolean
}

export type PhoneOutboundStatus = Database['public']['Enums']['notification_status']

export type PhoneOutboundMessage = {
  id: string
  dir: 'out'
  body: string
  at: string
  sent_at: string | null
  status: PhoneOutboundStatus
  delivery_status: 'pending' | 'delivered' | 'failed' | null
  delivered_at: string | null
  route: 'sim' | 'gateway' | null
  provider: string | null
  event: Database['public']['Enums']['notification_event']
  last_error: string | null
}

export type PhoneMessage = PhoneInboundMessage | PhoneOutboundMessage

export type PhoneThread = {
  msisdn: string
  member: { id: string; name: string; code: string | null } | null
  visitor: { id: string; name: string } | null
  opted_out: boolean
  messages: PhoneMessage[]
}

export async function listPhoneConversations(search?: string, limit = 50) {
  const supabase = await createClient()
  return (
    unwrap<PhoneConversation[] | null>(
      await supabase.rpc('phone_conversations', {
        // The RPC puts this straight into ILIKE.
        p_search: escapeLike(search?.trim() ?? '') || undefined,
        p_limit: limit,
      })
    ) ?? []
  )
}

export async function getPhoneThread(msisdn: string, limit = 100) {
  const supabase = await createClient()
  return unwrap<PhoneThread>(
    await supabase.rpc('phone_thread', { p_msisdn: msisdn, p_limit: limit })
  )
}

export async function markPhoneThreadRead(msisdn: string) {
  const supabase = await createClient()
  return unwrap<number>(await supabase.rpc('phone_mark_read', { p_msisdn: msisdn }))
}

export async function markPhoneCallsSeen() {
  const supabase = await createClient()
  return unwrap<number>(await supabase.rpc('phone_mark_calls_seen'))
}

/** Unread SMS and unseen calls, for the sidebar badge and the tab counts. */
export async function phoneUnreadCounts() {
  const supabase = await createClient()
  const counts = unwrap<{ sms?: number; calls?: number } | null>(
    await supabase.rpc('phone_unread_counts')
  )
  return { sms: Number(counts?.sms ?? 0), calls: Number(counts?.calls ?? 0) }
}

export async function sendPhoneSms(to: string, body: string) {
  const supabase = await createClient()
  return unwrap<{ id: string; status: string; to: string }>(
    await supabase.rpc('phone_send', { p_to: to, p_body: body })
  )
}

// --------------------------------------------------------------------------
// call log
// --------------------------------------------------------------------------

export type SimCallRow = Database['public']['Tables']['sim_calls']['Row']

export type SimCallView = SimCallRow & {
  member_name: string | null
  visitor_name: string | null
}

export type SimCallListResult = {
  rows: SimCallView[]
  total: number
  page: number
  pageSize: number
}

/**
 * The call log, newest first. Names are looked up in one query per kind
 * rather than through an embed: both foreign keys are composite (id, org_id)
 * and the join hint is a worse thing to maintain than a map.
 */
export async function listSimCalls(page: number, pageSize: number): Promise<SimCallListResult> {
  const supabase = await createClient()

  const query = (target: number) => {
    const from = (target - 1) * pageSize
    return supabase
      .from('sim_calls')
      .select('*', { count: 'exact' })
      .order('started_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, from + pageSize - 1)
  }

  let current = page
  let result = await query(current)
  if (isRangeNotSatisfiable(result.error)) {
    const { count } = await supabase.from('sim_calls').select('id', { count: 'exact', head: true })
    current = lastPageFor(count ?? 0, pageSize)
    result = await query(current)
  }
  if (result.error) throw result.error

  const rows = result.data ?? []
  const memberIds = [...new Set(rows.map((row) => row.member_id).filter((id): id is string => !!id))]
  const visitorIds = [
    ...new Set(rows.map((row) => row.visitor_id).filter((id): id is string => !!id)),
  ]

  const [members, visitors] = await Promise.all([
    memberIds.length
      ? supabase.from('members').select('id, full_name').in('id', memberIds)
      : Promise.resolve({ data: [], error: null }),
    visitorIds.length
      ? supabase.from('visitors').select('id, full_name').in('id', visitorIds)
      : Promise.resolve({ data: [], error: null }),
  ])
  // A name the caller's RLS hides (another branch's member, for a manager)
  // just falls back to the number.
  const memberNames = new Map((members.data ?? []).map((row) => [row.id, row.full_name]))
  const visitorNames = new Map((visitors.data ?? []).map((row) => [row.id, row.full_name]))

  return {
    rows: rows.map((row) => ({
      ...row,
      member_name: row.member_id ? (memberNames.get(row.member_id) ?? null) : null,
      visitor_name: row.visitor_id ? (visitorNames.get(row.visitor_id) ?? null) : null,
    })),
    total: result.count ?? 0,
    page: current,
    pageSize,
  }
}

// --------------------------------------------------------------------------
// settings (owner only in the RPCs)
// --------------------------------------------------------------------------

export type SmsOptOutRow = Database['public']['Tables']['sms_opt_outs']['Row']

export async function listSmsOptOuts(limit = 500) {
  const supabase = await createClient()
  return (
    unwrap<SmsOptOutRow[] | null>(
      await supabase
        .from('sms_opt_outs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit)
    ) ?? []
  )
}

export async function setPhoneOptOut(msisdn: string, out: boolean) {
  const supabase = await createClient()
  unwrap(await supabase.rpc('phone_set_opt_out', { p_msisdn: msisdn, p_out: out }))
}

/** An empty number turns forwarding off. Queues a device command either way. */
export async function setCallForwarding(deviceId: string, number: string, afterSec: number) {
  const supabase = await createClient()
  return unwrap<Json>(
    await supabase.rpc('set_call_forwarding', {
      p_device_id: deviceId,
      p_number: number,
      p_after_sec: afterSec,
    })
  )
}

export async function setSmsDeliveryReports(deviceId: string, on: boolean) {
  const supabase = await createClient()
  unwrap(await supabase.rpc('set_sms_delivery_reports', { p_device_id: deviceId, p_on: on }))
}

/** The display name for a realtime toast; null when RLS hides the row. */
export async function phoneCallerName(memberId?: string | null, visitorId?: string | null) {
  const supabase = await createClient()
  if (memberId) {
    const { data } = await supabase
      .from('members')
      .select('full_name')
      .eq('id', memberId)
      .maybeSingle()
    if (data?.full_name) return data.full_name
  }
  if (visitorId) {
    const { data } = await supabase
      .from('visitors')
      .select('full_name')
      .eq('id', visitorId)
      .maybeSingle()
    if (data?.full_name) return data.full_name
  }
  return null
}

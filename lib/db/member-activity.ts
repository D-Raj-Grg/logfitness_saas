import { createClient } from '@/lib/supabase/server'
import { todayInTimezone } from '@/lib/format'

/** Follow-up notes on one member, newest first. */
export async function listMemberNotes(memberId: string) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('member_notes')
    .select('id, body, follow_up_on, done_at, created_at, author:staff!member_notes_created_by_fkey(full_name)')
    .eq('member_id', memberId)
    .order('created_at', { ascending: false })
    .limit(50)
  if (error) throw error
  return data
}

export async function addMemberNote(memberId: string, body: string, followUpOn: string | null) {
  const supabase = await createClient()
  const { error } = await supabase
    .from('member_notes')
    .insert({ member_id: memberId, body, follow_up_on: followUpOn })
  if (error) throw error
}

export async function completeMemberNote(noteId: string) {
  const supabase = await createClient()
  const { error } = await supabase
    .from('member_notes')
    .update({ done_at: new Date().toISOString() })
    .eq('id', noteId)
    .is('done_at', null)
  if (error) throw error
}

/** Open follow-ups due today or earlier, oldest first, for the dashboard. */
export async function listDueFollowUps(branchIds: string[] | null) {
  const supabase = await createClient()
  let request = supabase
    .from('member_notes')
    .select('id, body, follow_up_on, member_id, member:members!member_notes_member_id_org_id_fkey!inner(full_name, phone, home_branch_id, archived_at)')
    .is('done_at', null)
    .not('follow_up_on', 'is', null)
    .lte('follow_up_on', todayInTimezone())
    .is('member.archived_at', null)
    .order('follow_up_on')
    .limit(100)
  if (branchIds) request = request.in('member.home_branch_id', branchIds)
  const { data, error } = await request
  if (error) throw error
  return data
}

/** Texts the member sent the gym's SIM. RLS returns nothing below manager. */
export async function listInboundForMember(memberId: string) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('sms_inbound')
    .select('id, body, received_at')
    .eq('member_id', memberId)
    .order('received_at', { ascending: false })
    .limit(50)
  if (error) throw error
  return data
}

/** Calls the member made to the gym's SIM. RLS returns nothing below manager. */
export async function listCallsForMember(memberId: string) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('sim_calls')
    .select('id, started_at, rings')
    .eq('member_id', memberId)
    .order('started_at', { ascending: false })
    .limit(50)
  if (error) throw error
  return data
}

/** Walk-in records for this person: linked by conversion, or the same phone. */
export async function listWalkinsForMember(memberId: string, phone: string | null) {
  const supabase = await createClient()
  const digits = (phone ?? '').replace(/\D/g, '').slice(-10)
  const filters = [`converted_member_id.eq.${memberId}`]
  if (digits.length >= 9) filters.push(`phone.ilike.%${digits}`)
  const { data, error } = await supabase
    .from('visitors')
    .select('id, kind, note, visited_on, created_at')
    .or(filters.join(','))
    .order('visited_on', { ascending: false })
    .limit(10)
  if (error) throw error
  return data
}

/** The days this member checked in over the last `days` days, newest first. */
export async function listVisitDays(memberId: string, from: string) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('attendance')
    .select('attended_on')
    .eq('member_id', memberId)
    .gte('attended_on', from)
    .order('attended_on', { ascending: false })
    .limit(500)
  if (error) throw error
  return data.map((row) => row.attended_on)
}

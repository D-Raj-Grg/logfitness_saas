import { inviteMemberToApp } from '@/lib/db/app-invite'
import { listNotifications, listPinMessagesWaiting, retryNotification } from '@/lib/db/notifications'
import { sendMemberPinSms } from '@/lib/db/pin-reset-requests'
import { PIN_EVENTS, planBulkRetry } from '@/lib/notifications/bulk-retry'
import { createClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/types/database'
import type { BulkRetryInput } from '@/lib/validation/notifications'

type Row = Database['public']['Tables']['notification_messages']['Row']

/** The API's own row cap; more than this takes a second press. */
const ALL_LIMIT = 1000
/** Keeps `in (...)` lists short enough for a URL. */
const CHUNK = 100

function chunks<T>(items: T[], size: number) {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
    items.slice(i * size, (i + 1) * size)
  )
}

async function selectedRows(input: BulkRetryInput, branchIds: string[] | null) {
  if ('ids' in input) {
    const supabase = await createClient()
    const rows: Row[] = []
    for (const ids of chunks(input.ids, CHUNK)) {
      const { data, error } = await supabase.from('notification_messages').select('*').in('id', ids)
      if (error) throw error
      rows.push(...(data ?? []))
    }
    return rows
  }

  const { event, channel, via, q } = input.filter
  const result = await listNotifications({
    branchIds,
    // "All" means all failed: cancelled and skipped were left unsent on purpose.
    status: 'failed',
    event: event === 'all' ? undefined : event,
    channel: channel === 'all' ? undefined : channel,
    via: via === 'all' ? undefined : via,
    q,
    page: 1,
    pageSize: ALL_LIMIT,
  })
  return result.rows
}

/** Every log row to these numbers for these events, newest first. */
async function textHistory(rows: Row[]) {
  const plain = rows.filter((row) => !PIN_EVENTS.includes(row.event))
  const events = [...new Set(plain.map((row) => row.event))]
  const supabase = await createClient()
  const history: Row[] = []
  for (const addresses of chunks([...new Set(plain.map((row) => row.to_address))], 50)) {
    const { data, error } = await supabase
      .from('notification_messages')
      .select('*')
      .in('to_address', addresses)
      .in('event', events)
      // If the API's row cap bites, it drops the oldest, which decide nothing.
      .order('created_at', { ascending: false })
    if (error) throw error
    history.push(...(data ?? []))
  }
  return history
}

export async function planNotificationRetry(input: BulkRetryInput, branchIds: string[] | null) {
  const rows = await selectedRows(input, branchIds)
  const memberIds = [
    ...new Set(
      rows.flatMap((row) => (PIN_EVENTS.includes(row.event) && row.member_id ? [row.member_id] : []))
    ),
  ]
  const texts = await textHistory(rows)
  if (memberIds.length === 0) return planBulkRetry(rows, [], [], new Date(), texts)

  const supabase = await createClient()
  const history: { member_id: string | null; created_at: string }[] = []
  for (const ids of chunks(memberIds, CHUNK)) {
    const { data, error } = await supabase
      .from('notification_messages')
      .select('member_id, created_at')
      .in('member_id', ids)
      .in('event', PIN_EVENTS as Row['event'][])
    if (error) throw error
    history.push(...(data ?? []))
  }
  // The waiting list stops at 500; the member's own stamps do not.
  for (const ids of chunks(memberIds, CHUNK)) {
    const { data, error } = await supabase
      .from('members')
      .select('id, app_invited_at, app_last_login_at')
      .in('id', ids)
    if (error) throw error
    for (const member of data ?? []) {
      // Signed in since the failed text: their PIN works, so leave it alone.
      for (const stamp of [member.app_invited_at, member.app_last_login_at]) {
        if (stamp) history.push({ member_id: member.id, created_at: stamp })
      }
    }
  }
  const waiting = await listPinMessagesWaiting(null)
  return planBulkRetry(
    rows,
    history,
    waiting.flatMap((row) => (row.member_id ? [row.member_id] : [])),
    new Date(),
    texts
  )
}

async function sendNewPin(row: Row) {
  const memberId = row.member_id!
  if (row.event === 'pin_reset') return sendMemberPinSms(memberId)
  return inviteMemberToApp({
    memberId,
    channel: row.channel === 'email' ? 'email' : 'sms',
    format:
      row.event === 'app_invite_ios' ? 'ios' : row.event === 'app_invite_android' ? 'android' : 'page',
  })
}

/** One bad row never stops the rest; the first refusal is reported back. */
export async function runNotificationRetry(
  input: BulkRetryInput,
  branchIds: string[] | null,
  allowPins: boolean
) {
  const plan = await planNotificationRetry(input, branchIds)
  let queued = 0
  let failed = 0
  let firstError: string | null = null

  const settle = (results: PromiseSettledResult<unknown>[]) => {
    for (const result of results) {
      if (result.status === 'fulfilled') queued += 1
      else {
        failed += 1
        firstError ??= (result.reason as { message?: string } | null)?.message ?? null
      }
    }
  }

  for (const batch of chunks(plan.resend, 10)) {
    settle(await Promise.allSettled(batch.map((row) => retryNotification(row.id))))
  }
  // One at a time: each of these writes a PIN.
  for (const row of allowPins ? plan.newPin : []) {
    settle(await Promise.allSettled([sendNewPin(row)]))
  }

  return { queued, failed, firstError }
}

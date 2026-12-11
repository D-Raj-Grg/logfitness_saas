'use server'

import { revalidatePath } from 'next/cache'

import { requirePermission } from '@/lib/auth'
import { inviteMemberToApp } from '@/lib/db/app-invite'
import { planNotificationRetry, retryItems, runNotificationRetry } from '@/lib/db/bulk-retry'
import {
  cancelNotification,
  prioritiseNotification,
  retryNotification,
} from '@/lib/db/notifications'
import { sendMemberPinSms } from '@/lib/db/pin-reset-requests'
import { getMyPermissions } from '@/lib/permissions'
import { resolveBranchScope } from '@/lib/scope'
import { createClient } from '@/lib/supabase/server'
import {
  bulkRetrySchema,
  notificationIdSchema,
  retryIdsSchema,
  retryWarnedSchema,
} from '@/lib/validation/notifications'

export type NotificationActionState = {
  error?: string
  success?: string
}

type DbError = { code?: string; message?: string }

/**
 * The RPCs raise sentences, not codes -- "only an owner or the branch manager
 * can resend a message" is the whole answer -- so the message is passed
 * through. Anything without one is mapped rather than leaked.
 */
function dbErrorMessage(error: unknown) {
  const { code, message } = (error ?? {}) as DbError
  if (code === '42501') {
    return 'You cannot resend a message raised at a branch you do not cover.'
  }
  if (code === 'P0002') return 'That message no longer exists.'
  if (message) return message
  return 'Something went wrong. Try again.'
}

/**
 * Owner and manager, stated here as well as enforced in the RPC. The database
 * is the boundary -- retry_notification refuses a front desk, a trainer, and a
 * manager of another branch, and the gate asserts it -- but every other action
 * in this console states its own rule too, and a screen whose server half
 * accepts more than its UI offers is a question someone has to answer later.
 */
export async function resendNotification(
  _prevState: NotificationActionState,
  formData: FormData
): Promise<NotificationActionState> {
  await requirePermission('notifications.view')

  const parsed = notificationIdSchema.safeParse({
    notificationId: formData.get('notificationId'),
  })
  if (!parsed.success) return { error: 'That message does not exist.' }

  try {
    await retryNotification(parsed.data.notificationId)
  } catch (error) {
    // Never swallowed. A manager whose branch does not cover the message is
    // refused by the database, and silence would look exactly like a resend
    // that worked.
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/notifications')
  return { success: 'Queued again. It goes out within a minute.' }
}

export async function sendNotificationNext(
  _prevState: NotificationActionState,
  formData: FormData
): Promise<NotificationActionState> {
  await requirePermission('notifications.view')

  const parsed = notificationIdSchema.safeParse({
    notificationId: formData.get('notificationId'),
  })
  if (!parsed.success) return { error: 'That message does not exist.' }

  try {
    await prioritiseNotification(parsed.data.notificationId)
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/notifications')
  return { success: 'Moved to the front of the queue.' }
}

export async function stopNotification(
  _prevState: NotificationActionState,
  formData: FormData
): Promise<NotificationActionState> {
  await requirePermission('notifications.view')

  const parsed = notificationIdSchema.safeParse({
    notificationId: formData.get('notificationId'),
  })
  if (!parsed.success) return { error: 'That message does not exist.' }

  try {
    await cancelNotification(parsed.data.notificationId)
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/notifications')
  return { success: 'Cancelled. It will not be sent.' }
}

const INVITE_FORMAT = {
  app_invite: 'page',
  app_invite_ios: 'ios',
  app_invite_android: 'android',
} as const

/**
 * An app invite or Forgot PIN text cannot be re-queued: its body has the PIN
 * blanked once final. "Send new" makes a new PIN and a fresh message for the
 * same member, the same way as the member page does (a custom invite goes
 * out in the Download page wording).
 */
export async function sendNewPinMessage(
  _prevState: NotificationActionState,
  formData: FormData
): Promise<NotificationActionState> {
  await requirePermission('notifications.view')

  const parsed = notificationIdSchema.safeParse({
    notificationId: formData.get('notificationId'),
  })
  if (!parsed.success) return { error: 'That message does not exist.' }

  const supabase = await createClient()
  const { data: row, error: readError } = await supabase
    .from('notification_messages')
    .select('member_id, event, channel')
    .eq('id', parsed.data.notificationId)
    .maybeSingle()
  if (readError || !row?.member_id) return { error: 'That message does not exist.' }

  try {
    if (row.event === 'pin_reset') {
      const { to } = await sendMemberPinSms(row.member_id)
      revalidatePath('/notifications')
      return { success: `New PIN queued to ${to}.` }
    }
    const format = INVITE_FORMAT[row.event as keyof typeof INVITE_FORMAT]
    if (!format) return { error: 'Only app invites and PIN texts can be sent new.' }
    const { to } = await inviteMemberToApp({
      memberId: row.member_id,
      channel: row.channel === 'email' ? 'email' : 'sms',
      format,
    })
    revalidatePath('/notifications')
    return { success: `New invite with a new PIN queued to ${to}.` }
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }
}

async function bulkRetryRequest(input: unknown) {
  const staff = await requirePermission('notifications.view')
  const parsed = bulkRetrySchema.safeParse(input)
  if (!parsed.success) return null
  const scope = await resolveBranchScope(parsed.data, staff)
  // Resetting PINs in bulk is its own permission; the RPCs only check the single one.
  const allowPins = (await getMyPermissions()).includes('members.app_invite_bulk')
  return { branchIds: scope.branchIds, allowPins }
}

/** What the confirm box shows before anything is sent. */
export async function previewBulkRetry(input: unknown) {
  const request = await bulkRetryRequest(input)
  if (!request) return { error: 'Pick the messages again.' } as const

  try {
    const plan = await planNotificationRetry(request.branchIds)
    const items = await retryItems(plan, request.allowPins)
    return {
      // The message text stays on the server.
      items: items.map(({ id, event, createdAt, name, to, old, pin, settled, left }) => ({
        id,
        event,
        createdAt,
        name,
        to,
        old,
        pin,
        settled,
        left,
      })),
      blockedPin: request.allowPins ? 0 : plan.newPin.length,
      superseded: plan.superseded,
      repeats: plan.repeats,
    }
  } catch (error) {
    return { error: dbErrorMessage(error) } as const
  }
}

export async function bulkRetryNotifications(
  input: unknown,
  ids: unknown,
  warned: unknown
): Promise<NotificationActionState> {
  const request = await bulkRetryRequest(input)
  const ticked = retryIdsSchema.safeParse(ids)
  const accepted = retryWarnedSchema.safeParse(warned)
  if (!request || !ticked.success || !accepted.success) return { error: 'Pick the messages again.' }

  try {
    const { queued, failed, firstError, skipped } = await runNotificationRetry(
      request.branchIds,
      request.allowPins,
      ticked.data,
      accepted.data
    )
    revalidatePath('/notifications')
    if (failed > 0) {
      return { error: `Queued ${queued}. ${failed} could not be sent: ${firstError ?? 'unknown error'}` }
    }
    const dropped = skipped > 0 ? ` Skipped ${skipped}: paid or replaced since you opened the list.` : ''
    return { success: `Queued ${queued}. They go out one by one.${dropped}` }
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }
}

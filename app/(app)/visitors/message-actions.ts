'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { requireRole } from '@/lib/auth'
import {
  previewVisitorNotification,
  sendVisitorNotification,
  type VisitorMessagePreview,
} from '@/lib/db/notifications'
import { getVisitor } from '@/lib/db/visitors'
import { isPendingAppBooking } from '@/lib/visitor-booking'
import {
  visitorMessageEventSchema,
  visitorMessageSchema,
} from '@/lib/validation/notifications'

export type VisitorMessageState = {
  error?: string
  success?: string
  fieldErrors?: Record<string, string[]>
}

type DbError = { code?: string; message?: string }

/**
 * The RPCs raise sentences -- "That visitor is a member now" is the whole
 * answer -- so the message is passed through, as the member send does.
 */
function dbErrorMessage(error: unknown) {
  const { code, message } = (error ?? {}) as DbError
  if (message) return message
  if (code === '42501') return 'You cannot message a visitor at a branch you do not cover.'
  if (code === 'P0002') return 'That visitor no longer exists.'
  return 'Something went wrong. Try again.'
}

/**
 * Owner, manager and front desk. A trainer may log a walk-in -- every role may
 * -- and is refused here and again by `visitor_message_target`, because the
 * database is the boundary and the screen should not offer what it will refuse.
 */
const MESSAGE_ROLES = ['owner', 'manager', 'front_desk'] as const

/**
 * Owner decision (2026-12-07): someone who booked a visit in the app gets no
 * text of any kind until the desk marks them Arrived. Postgres enforces it
 * (`visitor_message_target` refuses, which is what Gym Tross hits too); this
 * says it before the round trip, in the database's own words, and the row menu
 * hides the actions. Returns the sentence to show, or null when the visitor may
 * be messaged. A booking that has become a member is not "waiting": the
 * database answers that one ("message them from their profile").
 */
async function pendingBookingRefusal(visitorId: string) {
  try {
    const visitor = await getVisitor(visitorId)
    if (visitor && isPendingAppBooking(visitor)) {
      return 'That visitor booked in the app and has not arrived yet -- mark them Arrived first'
    }
    return null
  } catch {
    // Could not tell: the rule is the owner's, so nothing is sent on a guess.
    return 'Something went wrong. Try again.'
  }
}

export type VisitorMessagePreviewResult =
  | { preview: VisitorMessagePreview; error?: never }
  | { preview?: never; error: string }

/**
 * What the message would say, fetched when the dialog opens and again when the
 * reason changes. Not a form action: nothing is written, and the dialog needs
 * the answer before it can render anything.
 */
export async function previewVisitorMessage(
  visitorId: string,
  event: string
): Promise<VisitorMessagePreviewResult> {
  await requireRole(...MESSAGE_ROLES)

  const parsed = z
    .object({ visitorId: z.uuid(), event: visitorMessageEventSchema })
    .safeParse({ visitorId, event })
  if (!parsed.success) return { error: 'There is nothing to send.' }

  const refusal = await pendingBookingRefusal(parsed.data.visitorId)
  if (refusal) return { error: refusal }

  try {
    const preview = await previewVisitorNotification(parsed.data.visitorId, parsed.data.event)
    if (!preview) return { error: 'That visitor is not in your gym.' }
    return { preview }
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }
}

/**
 * The dialog's send: the body is whatever the desk has on screen, edited or
 * not, because what was sent and what the log stores have to be the same
 * sentence.
 */
export async function sendVisitorMessage(
  _prevState: VisitorMessageState,
  formData: FormData
): Promise<VisitorMessageState> {
  await requireRole(...MESSAGE_ROLES)

  const parsed = visitorMessageSchema.safeParse({
    visitorId: formData.get('visitorId'),
    event: formData.get('event'),
    channel: formData.get('channel') ?? 'sms',
    body: formData.get('body'),
  })
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  const refusal = await pendingBookingRefusal(parsed.data.visitorId)
  if (refusal) return { error: refusal }

  try {
    await sendVisitorNotification({
      visitorId: parsed.data.visitorId,
      event: parsed.data.event,
      channel: parsed.data.channel,
      body: parsed.data.body,
    })
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/visitors')
  revalidatePath('/notifications')
  return { success: 'Queued. It goes out within a minute.' }
}

/**
 * The one-click welcome from the row menu. No dialog, no preview: the gym's
 * own wording, rendered in Postgres, sent as it stands. A desk clearing a
 * morning's walk-ins should not have to read the same sentence six times.
 */
export async function sendVisitorWelcome(
  _prevState: VisitorMessageState,
  formData: FormData
): Promise<VisitorMessageState> {
  await requireRole(...MESSAGE_ROLES)

  const parsed = z.object({ visitorId: z.uuid() }).safeParse({
    visitorId: formData.get('visitorId'),
  })
  if (!parsed.success) {
    return { error: 'That visitor could not be found.' }
  }

  const refusal = await pendingBookingRefusal(parsed.data.visitorId)
  if (refusal) return { error: refusal }

  try {
    // No body: `send_visitor_notification` renders the template itself, which
    // is what keeps this identical to the automatic welcome.
    await sendVisitorNotification({
      visitorId: parsed.data.visitorId,
      event: 'visitor_welcome',
    })
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/visitors')
  revalidatePath('/notifications')
  return { success: 'Welcome SMS queued.' }
}

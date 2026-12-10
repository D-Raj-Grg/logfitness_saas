'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { requirePermission } from '@/lib/auth'
import { searchMembersForCheckIn } from '@/lib/db/members'
import {
  markPhoneCallsSeen,
  markPhoneThreadRead,
  phoneCallerName,
  sendPhoneSms,
  setCallForwarding,
  setPhoneOptOut,
  setSmsDeliveryReports,
} from '@/lib/db/phone'
import { queueDeviceCommand } from '@/lib/db/sms-modem'
import { rpcErrorMessage } from '@/lib/rpc-error'
import {
  callerLookupSchema,
  callForwardingSchema,
  smscSchema,
  deliveryReportsSchema,
  deviceIdOnlySchema,
  msisdnParamSchema,
  optOutSchema,
  phoneReplySchema,
  phoneSendSchema,
  recipientSearchSchema,
} from '@/lib/validation/phone'

// Reading needs phone.view and sending or replying needs phone.reply (owner and
// managers at most), the same ceiling the RPCs enforce (phone_staff_org).
// Forwarding, delivery reports and opt-out edits need phone.send (owner only),
// like every other SIM modem setting.

export type PhoneActionState = {
  error?: string
  success?: string
  fieldErrors?: Record<string, string[] | undefined>
  /** The normalised number a send went to, so the dialog can open its thread. */
  to?: string
}

function firstFieldError(fieldErrors: Record<string, string[] | undefined>) {
  return Object.values(fieldErrors).find((messages) => messages?.length)?.[0]
}

// --------------------------------------------------------------------------
// read state
// --------------------------------------------------------------------------

/**
 * Called from the open thread once it has painted. Revalidating re-renders
 * the shell too, which is what moves the sidebar badge.
 */
export async function markThreadRead(msisdn: string): Promise<void> {
  await requirePermission('phone.view')
  const parsed = msisdnParamSchema.safeParse(msisdn)
  if (!parsed.success) return
  try {
    const changed = await markPhoneThreadRead(parsed.data)
    if (changed > 0) revalidatePath('/phone')
  } catch {
    // A failed mark leaves the dot on; nothing the reader needs to act on.
  }
}

export async function markCallsSeen(): Promise<void> {
  await requirePermission('phone.view')
  try {
    const changed = await markPhoneCallsSeen()
    if (changed > 0) revalidatePath('/phone')
  } catch {
    // As above.
  }
}

// --------------------------------------------------------------------------
// sending
// --------------------------------------------------------------------------

export async function sendNewMessage(
  _prevState: PhoneActionState,
  formData: FormData
): Promise<PhoneActionState> {
  await requirePermission('phone.reply')

  const parsed = phoneSendSchema.safeParse({
    to: formData.get('to'),
    body: formData.get('body'),
  })
  if (!parsed.success) {
    const fieldErrors = z.flattenError(parsed.error).fieldErrors
    return { error: firstFieldError(fieldErrors) ?? 'Check the number and message.', fieldErrors }
  }

  try {
    const sent = await sendPhoneSms(parsed.data.to, parsed.data.body)
    revalidatePath('/phone')
    return { success: 'Queued. It goes out within a minute.', to: sent.to }
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The message could not be queued.') }
  }
}

export async function replyToThread(
  _prevState: PhoneActionState,
  formData: FormData
): Promise<PhoneActionState> {
  await requirePermission('phone.reply')

  const parsed = phoneReplySchema.safeParse({
    to: formData.get('to'),
    body: formData.get('body'),
  })
  if (!parsed.success) {
    const fieldErrors = z.flattenError(parsed.error).fieldErrors
    return { error: firstFieldError(fieldErrors) ?? 'Write a message first.', fieldErrors }
  }

  try {
    const sent = await sendPhoneSms(parsed.data.to, parsed.data.body)
    revalidatePath('/phone')
    return { success: 'Queued.', to: sent.to }
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The message could not be queued.') }
  }
}

export type PhoneRecipient = { id: string; name: string; phone: string; code: string | null }

/** Members by name, phone or code for the New message dialog. */
export async function searchPhoneRecipients(term: string): Promise<PhoneRecipient[]> {
  await requirePermission('phone.view')
  const parsed = recipientSearchSchema.safeParse(term)
  if (!parsed.success) return []
  // A failed query throws, so the dialog can say so instead of "no matches".
  const rows = await searchMembersForCheckIn(parsed.data, 6)
  return rows
    .filter((row) => row.id && row.full_name && row.phone)
    .map((row) => ({
      id: row.id as string,
      name: row.full_name as string,
      phone: row.phone as string,
      code: row.member_code ?? null,
    }))
}

/** The name for a live "New SMS from …" toast; null shows the number instead. */
export async function phoneAlertCallerName(input: unknown): Promise<string | null> {
  await requirePermission('phone.view')
  const parsed = callerLookupSchema.safeParse(input)
  if (!parsed.success) return null
  try {
    return await phoneCallerName(parsed.data.memberId, parsed.data.visitorId)
  } catch {
    return null
  }
}

// --------------------------------------------------------------------------
// settings (owner only)
// --------------------------------------------------------------------------

export async function saveCallForwarding(
  _prevState: PhoneActionState,
  formData: FormData
): Promise<PhoneActionState> {
  await requirePermission('phone.send')

  const parsed = callForwardingSchema.safeParse({
    deviceId: formData.get('deviceId'),
    number: formData.get('number'),
    afterSec: formData.get('afterSec'),
  })
  if (!parsed.success) {
    const fieldErrors = z.flattenError(parsed.error).fieldErrors
    return { error: firstFieldError(fieldErrors) ?? 'Check the number.', fieldErrors }
  }

  try {
    await setCallForwarding(parsed.data.deviceId, parsed.data.number, parsed.data.afterSec)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'Call forwarding could not be saved.') }
  }

  revalidatePath('/phone')
  return { success: 'Saved. The SIM sets it with the operator within a minute.' }
}

export async function turnOffCallForwarding(deviceId: string): Promise<PhoneActionState> {
  await requirePermission('phone.send')
  const parsed = deviceIdOnlySchema.safeParse({ deviceId })
  if (!parsed.success) return { error: 'That device does not exist.' }

  try {
    await setCallForwarding(parsed.data.deviceId, '', 15)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'Call forwarding could not be turned off.') }
  }

  revalidatePath('/phone')
  return { success: 'Turning off. The SIM tells the operator within a minute.' }
}

export async function checkCallForwarding(deviceId: string): Promise<PhoneActionState> {
  await requirePermission('phone.send')
  const parsed = deviceIdOnlySchema.safeParse({ deviceId })
  if (!parsed.success) return { error: 'That device does not exist.' }

  try {
    await queueDeviceCommand(parsed.data.deviceId, 'check_call_forward', {})
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The check could not be queued.') }
  }

  revalidatePath('/phone')
  return { success: 'Asked. The answer shows here within a minute or two.' }
}

export async function checkSmsCentre(deviceId: string): Promise<PhoneActionState> {
  await requirePermission('phone.send')
  const parsed = deviceIdOnlySchema.safeParse({ deviceId })
  if (!parsed.success) return { error: 'That device does not exist.' }

  try {
    await queueDeviceCommand(parsed.data.deviceId, 'check_smsc', {})
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The check could not be queued.') }
  }

  revalidatePath('/phone')
  return { success: 'Asked the SIM. Reload in a minute to see the number.' }
}

export async function saveSmsCentre(
  _prevState: PhoneActionState,
  formData: FormData
): Promise<PhoneActionState> {
  await requirePermission('phone.send')
  const parsed = smscSchema.safeParse({
    deviceId: formData.get('deviceId'),
    number: formData.get('number'),
  })
  if (!parsed.success) {
    const fieldErrors = z.flattenError(parsed.error).fieldErrors
    return { error: firstFieldError(fieldErrors) ?? 'Check the number.', fieldErrors }
  }

  try {
    await queueDeviceCommand(parsed.data.deviceId, 'set_smsc', { number: parsed.data.number })
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The number could not be changed.') }
  }

  revalidatePath('/phone')
  return { success: 'Sent to the SIM. Reload in a minute to confirm.' }
}

export async function saveDeliveryReports(input: unknown): Promise<PhoneActionState> {
  await requirePermission('phone.send')
  const parsed = deliveryReportsSchema.safeParse(input)
  if (!parsed.success) return { error: 'That device does not exist.' }

  try {
    await setSmsDeliveryReports(parsed.data.deviceId, parsed.data.on)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'Delivery reports could not be changed.') }
  }

  revalidatePath('/phone')
  return {
    success: parsed.data.on ? 'Delivery reports are on.' : 'Delivery reports are off.',
  }
}

export async function addOptOut(
  _prevState: PhoneActionState,
  formData: FormData
): Promise<PhoneActionState> {
  await requirePermission('phone.send')

  const parsed = optOutSchema.safeParse({ msisdn: formData.get('msisdn'), out: true })
  if (!parsed.success) {
    const fieldErrors = z.flattenError(parsed.error).fieldErrors
    return { error: firstFieldError(fieldErrors) ?? 'Check the number.', fieldErrors }
  }

  try {
    await setPhoneOptOut(parsed.data.msisdn, true)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The number could not be added.') }
  }

  revalidatePath('/phone')
  return { success: 'Added. That number gets no more offers.' }
}

export async function removeOptOut(msisdn: string): Promise<PhoneActionState> {
  await requirePermission('phone.send')
  const parsed = optOutSchema.safeParse({ msisdn, out: false })
  if (!parsed.success) return { error: 'That number is not valid.' }

  try {
    await setPhoneOptOut(parsed.data.msisdn, false)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The number could not be removed.') }
  }

  revalidatePath('/phone')
  return { success: 'Removed. Offers go to that number again.' }
}

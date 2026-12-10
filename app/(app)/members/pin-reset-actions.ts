'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { getCurrentStaff, requirePermission } from '@/lib/auth'
import {
  dismissPinResetRequest as dismissPinResetRequestRpc,
  sendMemberPinSms as sendMemberPinSmsRpc,
} from '@/lib/db/pin-reset-requests'
import { getMyPermissions } from '@/lib/permissions'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { createClient } from '@/lib/supabase/server'


const idSchema = z.uuid()

export type SendMemberPinSmsResult = { ok: true; to: string } | { ok?: never; error: string }
export type DismissPinResetResult = { ok: true } | { ok?: never; error: string }

function revalidateRequests() {
  revalidatePath('/members/requests')
  revalidatePath('/members')
  revalidatePath('/members/[id]', 'page')
  // The dashboard card counts pending requests too.
  revalidatePath('/')
}

/**
 * Text the member a new PIN at the phone on their record. The PIN never comes
 * back here: only the masked number, for the toast. The RPC's own sentence (no
 * mobile on file, SMS not set up, member not found) is the error.
 */
export async function sendMemberPinSms(memberId: string): Promise<SendMemberPinSmsResult> {
  await requirePermission('members.pin')

  const id = idSchema.safeParse(memberId)
  if (!id.success) return { error: 'That member could not be found.' }

  let to: string
  try {
    ;({ to } = await sendMemberPinSmsRpc(id.data))
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The PIN could not be sent.') }
  }

  revalidateRequests()
  return { ok: true, to }
}

/** Close a pending PIN request without sending anything. */
export async function dismissPinResetRequest(requestId: string): Promise<DismissPinResetResult> {
  await requirePermission('members.pin')

  const id = idSchema.safeParse(requestId)
  if (!id.success) return { error: 'That request could not be found.' }

  try {
    await dismissPinResetRequestRpc(id.data)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The request could not be updated.') }
  }

  revalidateRequests()
  return { ok: true }
}

/**
 * The name for a live "forgot their app PIN" toast, or null when there is
 * nothing to say. Reads the request as the caller (RLS keeps it to their
 * branches) and answers only while it is still pending: with auto-send on, a
 * request is opened and closed by SMS in one transaction, and the realtime
 * INSERT for it arrives after the commit -- that one is not the desk's to act on.
 */
export async function pinResetAlert(requestId: string): Promise<{ name: string } | null> {
  const id = idSchema.safeParse(requestId)
  if (!id.success) return null

  const staff = await getCurrentStaff()
  if (!staff || !(await getMyPermissions()).includes('members.view')) return null

  const supabase = await createClient()
  const { data: request } = await supabase
    .from('pin_reset_requests')
    .select('member_id, status')
    .eq('id', id.data)
    .maybeSingle()
  if (!request || request.status !== 'pending') return null

  const { data } = await supabase
    .from('member_overview')
    .select('full_name')
    .eq('id', request.member_id)
    .maybeSingle()
  return data?.full_name ? { name: data.full_name } : null
}

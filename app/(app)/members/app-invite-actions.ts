'use server'

import { revalidatePath } from 'next/cache'

import { requirePermission } from '@/lib/auth'
import {
  appInviteBulkCount as appInviteBulkCountRpc,
  inviteMemberToApp as inviteMemberToAppRpc,
  inviteMembersToAppBulk as inviteMembersToAppBulkRpc,
  previewAppInvite as previewAppInviteRpc,
  previewAppReminder as previewAppReminderRpc,
  type AppInviteBulkCount,
  type AppInviteBulkSummary,
  type AppInvitePreview,
} from '@/lib/db/app-invite'
import { rpcErrorMessage } from '@/lib/rpc-error'
import {
  appInviteBulkCountSchema,
  appInviteBulkSchema,
  appInviteSchema,
  appReminderPreviewSchema,
} from '@/lib/validation/members'


/**
 * The RPCs raise a sentence meant for the desk under these SQLSTATEs (no
 * mobile, email not set up, link missing, {{pin}} left out, member not found,
 * a staff-linked account). Anything else is unexpected and gets the fallback.
 */
const READABLE_CODES = new Set(['23514', 'P0002', '42501'])

function inviteErrorMessage(error: unknown, fallback: string) {
  const code = (error as { code?: string } | null)?.code
  return code && READABLE_CODES.has(code) ? rpcErrorMessage(error, fallback) : fallback
}

export type AppInvitePreviewResult =
  | { ok: true; preview: AppInvitePreview }
  | { ok?: never; error: string }

export type InviteMemberToAppResult = { ok: true; to: string } | { ok?: never; error: string }

/** The invite as it would go out, PIN masked. Read-only; nothing is queued. */
export async function previewAppInvite(input: unknown): Promise<AppInvitePreviewResult> {
  await requirePermission('members.app_invite')

  const parsed = appInviteSchema.safeParse(input)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'That invite could not be read.' }
  }

  try {
    return { ok: true, preview: await previewAppInviteRpc(parsed.data) }
  } catch (error) {
    return { error: inviteErrorMessage(error, 'The preview could not be loaded.') }
  }
}

/**
 * Make a new PIN and queue the invite by SMS or email. Only the masked
 * destination comes back, for the toast -- never the PIN.
 */
export async function inviteMemberToApp(input: unknown): Promise<InviteMemberToAppResult> {
  await requirePermission('members.app_invite')

  const parsed = appInviteSchema.safeParse(input)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'That invite could not be read.' }
  }

  let to: string
  try {
    ;({ to } = await inviteMemberToAppRpc(parsed.data))
  } catch (error) {
    return { error: inviteErrorMessage(error, 'The invite could not be sent.') }
  }

  revalidatePath(`/members/${parsed.data.memberId}`)
  revalidatePath('/')
  return { ok: true, to }
}


export type AppInviteBulkCountResult =
  | { ok: true; count: AppInviteBulkCount }
  | { ok?: never; error: string }

export type AppInviteBulkResult =
  | { ok: true; summary: AppInviteBulkSummary }
  | { ok?: never; error: string }

/** How many members a bulk invite would reach. Read-only. */
export async function appInviteBulkCount(input: unknown): Promise<AppInviteBulkCountResult> {
  await requirePermission('members.app_invite_bulk')
  const parsed = appInviteBulkCountSchema.safeParse(input)
  if (!parsed.success) return { error: 'Choose who to invite.' }
  try {
    return { ok: true, count: await appInviteBulkCountRpc(parsed.data) }
  } catch (error) {
    return { error: inviteErrorMessage(error, 'The members could not be counted.') }
  }
}

/** The reminder text for one member. Read-only. */
export async function previewAppReminder(
  input: unknown
): Promise<{ ok: true; body: string; subject: string; problem: string | null } | { ok?: never; error: string }> {
  await requirePermission('members.app_invite_bulk')
  const parsed = appReminderPreviewSchema.safeParse(input)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'That text could not be read.' }
  }
  try {
    return { ok: true, ...(await previewAppReminderRpc(parsed.data)) }
  } catch (error) {
    return { error: inviteErrorMessage(error, 'The preview could not be loaded.') }
  }
}

/** Invite every eligible member; only counts come back, never a PIN. */
export async function inviteMembersToAppBulk(input: unknown): Promise<AppInviteBulkResult> {
  await requirePermission('members.app_invite_bulk')
  const parsed = appInviteBulkSchema.safeParse(input)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'That invite could not be read.' }
  }
  let summary: AppInviteBulkSummary
  try {
    summary = await inviteMembersToAppBulkRpc(parsed.data)
  } catch (error) {
    return { error: inviteErrorMessage(error, 'The invites could not be sent.') }
  }
  revalidatePath('/members')
  revalidatePath('/')
  return { ok: true, summary }
}

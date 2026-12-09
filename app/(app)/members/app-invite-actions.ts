'use server'

import { revalidatePath } from 'next/cache'

import { requireRole } from '@/lib/auth'
import {
  inviteMemberToApp as inviteMemberToAppRpc,
  previewAppInvite as previewAppInviteRpc,
  type AppInvitePreview,
} from '@/lib/db/app-invite'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { appInviteSchema } from '@/lib/validation/members'

const DESK_ROLES = ['owner', 'manager', 'front_desk'] as const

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
  await requireRole(...DESK_ROLES)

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
  await requireRole(...DESK_ROLES)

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

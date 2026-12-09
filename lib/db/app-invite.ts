import { createClient } from '@/lib/supabase/server'
import type { AppInviteInput } from '@/lib/validation/members'

/**
 * What app_invite_preview() answers: the invite as the member would read it,
 * with the PIN shown as ••••••, plus which channels can carry it and why not.
 */
export type AppInvitePreview = {
  body: string
  subject: string | null
  link: string | null
  /** Why this text cannot go yet (a link not set up), or null. */
  problem: string | null
  /** The masked destination for the chosen channel ("98413xxxxx", "r***@x.com"). */
  to: string | null
  can_sms: boolean
  can_email: boolean
  sms_problem: string | null
  email_problem: string | null
  /** The gym's raw "Download page" wording, placeholders intact; Custom starts from it. */
  template: string | null
}

function unwrap<T>(result: { data: unknown; error: { message: string; code?: string } | null }) {
  if (result.error) throw result.error
  return result.data as T
}

/** The live preview. Desk roles only (member_pin_authorize inside the RPC). */
export async function previewAppInvite(input: AppInviteInput): Promise<AppInvitePreview> {
  const supabase = await createClient()
  return unwrap<AppInvitePreview>(
    await supabase.rpc('app_invite_preview', {
      p_member_id: input.memberId,
      p_format: input.format,
      p_custom_body: input.format === 'custom' ? input.customBody : undefined,
      p_channel: input.channel,
    })
  )
}

/**
 * Make a new PIN and queue the invite. Returns the masked destination, never
 * the PIN; the member's old PIN stops working.
 */
export async function inviteMemberToApp(input: AppInviteInput): Promise<{ to: string }> {
  const supabase = await createClient()
  const result = unwrap<{ result?: string; to?: string } | null>(
    await supabase.rpc('invite_member_to_app', {
      p_member_id: input.memberId,
      p_channel: input.channel,
      p_format: input.format,
      p_custom_body: input.format === 'custom' ? input.customBody : undefined,
    })
  )
  return { to: result?.to ?? '' }
}

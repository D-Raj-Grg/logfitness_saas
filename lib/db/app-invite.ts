import { createClient } from '@/lib/supabase/server'
import type { AppInviteBulkInput, AppInviteInput } from '@/lib/validation/members'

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

export type AppInviteBulkCount = {
  eligible: number
  no_contact: number
  opted_out: number
  recently_invited: number
  /** Reminders only: nobody to sign in as, they have no PIN. */
  no_pin: number
  /** Of the eligible, how many already use the app. */
  on_app: number
  /** One eligible member to render the preview with, or null. */
  sample_member_id: string | null
}

export type AppInviteBulkSummary = {
  sent: number
  skipped: number
  failed: number
  first_error: string | null
}

/** Who a bulk invite would reach. Owners and managers only (checked in the RPC). */
export async function appInviteBulkCount(input: {
  audience: AppInviteBulkInput['audience']
  channel: AppInviteBulkInput['channel']
  gapDays: number
  reminder: boolean
}): Promise<AppInviteBulkCount> {
  const supabase = await createClient()
  return unwrap<AppInviteBulkCount>(
    await supabase.rpc('app_invite_bulk_count', {
      p_audience: input.audience,
      p_channel: input.channel,
      p_gap_days: input.gapDays,
      p_reminder: input.reminder,
    })
  )
}

/** The "have you tried the app" text as one member would read it. No PIN. */
export async function previewAppReminder(input: { memberId: string; customBody?: string }) {
  const supabase = await createClient()
  return unwrap<{ subject: string; body: string; problem: string | null }>(
    await supabase.rpc('app_reminder_preview', {
      p_member_id: input.memberId,
      p_custom_body: input.customBody,
    })
  )
}

/** Invite every eligible member; each gets their own new PIN. */
export async function inviteMembersToAppBulk(input: AppInviteBulkInput): Promise<AppInviteBulkSummary> {
  const supabase = await createClient()
  return unwrap<AppInviteBulkSummary>(
    await supabase.rpc('invite_members_to_app_bulk', {
      p_audience: input.audience,
      p_channel: input.channel,
      p_format: input.format,
      // A reminder takes its own wording; without one the database has a standard text.
      p_custom_body:
        input.format === 'custom' || input.format === 'reminder' ? input.customBody : undefined,
      p_gap_days: input.gapDays,
      p_limit: input.limit ?? undefined,
    })
  )
}

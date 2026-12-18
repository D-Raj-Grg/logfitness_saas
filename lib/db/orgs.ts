import { cache } from 'react'

import { ORG_LOGO_BUCKET } from '@/lib/org-logo'
import { createClient } from '@/lib/supabase/server'
import type { Database, Json } from '@/lib/types/database'

export type OrgRow = Database['public']['Tables']['orgs']['Row']
export type OrgUpdate = Database['public']['Tables']['orgs']['Update']

/** The fields a printed document reads off the org. */
export type OrgLetterhead = Pick<
  OrgRow,
  | 'name'
  | 'legal_name'
  | 'address'
  | 'phone'
  | 'email'
  | 'pan_no'
  | 'tax_note'
  | 'invoice_terms'
  | 'logo_path'
  | 'currency'
  | 'timezone'
>

/**
 * RLS already scopes this to the caller's org, but every lib/db function names
 * the row it wants, and being explicit keeps this honest if a service-role
 * client ever calls it.
 *
 * Deduped per request with React cache(): the member profile asks for two
 * settings off this row (check-out, freeze), and a page plus its banners can
 * ask again -- one read serves them all.
 */
export const getOrgProfile = cache(async function getOrgProfile(orgId: string) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('orgs')
    .select('*')
    .eq('id', orgId)
    .maybeSingle()

  if (error) throw error
  return data
})

/**
 * Does this gym record check-OUT? Off unless the owner turned it on: a gym with
 * no exit reader never records one, so showing the Check out button, the "In the
 * gym now" list and an Out column would only show a roster that never empties.
 * No stored value means off. Staff clock-out (their own shifts) is a separate
 * feature and is not affected.
 */
export async function getTrackCheckOut(orgId: string): Promise<boolean> {
  const org = await getOrgProfile(orgId)
  const bag = org?.settings
  return (
    typeof bag === 'object' &&
    bag !== null &&
    !Array.isArray(bag) &&
    (bag as Record<string, unknown>).track_check_out === true
  )
}

/**
 * May the desk freeze memberships? On unless the owner turned it off (no stored
 * value means on). freeze_membership refuses on its own when it is off; this
 * only hides the buttons.
 */
export async function getFreezeEnabled(orgId: string): Promise<boolean> {
  const org = await getOrgProfile(orgId)
  const bag = org?.settings
  return !(
    typeof bag === 'object' &&
    bag !== null &&
    !Array.isArray(bag) &&
    (bag as Record<string, unknown>).freeze_enabled === false
  )
}

/**
 * Does a member's "Forgot your PIN?" text them a new one by itself? Off unless
 * the owner turned it on (no stored value means off). The database reads the
 * same key in public_pin_reset_request; this is for the console's own display.
 */
export async function getPinResetAutoSms(orgId: string): Promise<boolean> {
  const org = await getOrgProfile(orgId)
  const bag = org?.settings
  return (
    typeof bag === 'object' &&
    bag !== null &&
    !Array.isArray(bag) &&
    (bag as Record<string, unknown>).pin_reset_auto_sms === true
  )
}

/** Writes are owner-only; "owners update their own org" is what enforces it. */
export async function updateOrgProfile(orgId: string, values: OrgUpdate) {
  const supabase = await createClient()

  const { error } = await supabase.from('orgs').update(values).eq('id', orgId)

  if (error) throw error
}

export async function uploadOrgLogo(path: string, file: File) {
  const supabase = await createClient()

  const { error } = await supabase.storage
    .from(ORG_LOGO_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false })

  if (error) throw error
  return path
}

export async function removeOrgLogo(path: string) {
  const supabase = await createClient()
  const { error } = await supabase.storage.from(ORG_LOGO_BUCKET).remove([path])
  if (error) throw error
}

/**
 * Merges one allow-listed key into orgs.settings. The RPC is owner-only and
 * validates key and value; a direct orgs update would replace the whole bag.
 */
export async function setOrgSetting(key: string, value: Json) {
  const supabase = await createClient()

  const { error } = await supabase.rpc('set_org_setting', {
    _key: key,
    _value: value,
  })

  if (error) throw error
}

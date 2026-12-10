'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { requirePermission } from '@/lib/auth'
import {
  getOrgProfile,
  removeOrgLogo,
  setOrgSetting,
  updateOrgProfile,
  uploadOrgLogo,
} from '@/lib/db/orgs'
import { apkPublicUrl } from '@/lib/app-builds'
import { listAppBuilds } from '@/lib/db/app-builds'
import { ALLOWED_LOGO_TYPES, MAX_LOGO_BYTES, orgLogoPath } from '@/lib/org-logo'
import {
  memberAppLinksSchema,
  orgLetterheadSchema,
  orgPreferencesSchema,
  uploadedApkSchema,
} from '@/lib/validation/orgs'

export type SettingsFormState = {
  error?: string
  success?: string
  fieldErrors?: Record<string, string[] | undefined>
}

type DbError = { code?: string; message?: string }

/**
 * A logo is optional, so an empty file input is not an error. Anything present
 * has to pass the same limits the bucket enforces, checked here so a bad file
 * comes back as a field message rather than a storage exception.
 */
type LogoPick = { ok: true; file: File } | { ok: false; error: string }

function readLogo(formData: FormData): LogoPick | null {
  const file = formData.get('logo')
  if (!(file instanceof File) || file.size === 0) return null

  if (!ALLOWED_LOGO_TYPES.includes(file.type)) {
    return { ok: false, error: 'The logo must be a JPEG, PNG, or WebP image.' }
  }
  if (file.size > MAX_LOGO_BYTES) {
    return { ok: false, error: 'The logo must be 2 MB or smaller.' }
  }

  return { ok: true, file }
}

export async function updateOrgLetterhead(
  _prevState: SettingsFormState,
  formData: FormData
): Promise<SettingsFormState> {
  // Owner-only for clarity; "owners update their own org" is what enforces it.
  const staff = await requirePermission('settings.general')

  const parsed = orgLetterheadSchema.safeParse({
    name: formData.get('name'),
    legalName: formData.get('legalName'),
    address: formData.get('address'),
    phone: formData.get('phone'),
    email: formData.get('email'),
    panNo: formData.get('panNo'),
    taxNote: formData.get('taxNote'),
    invoiceTerms: formData.get('invoiceTerms'),
    standardSignupFeePaisa: formData.get('standardSignupFee'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  const logo = readLogo(formData)
  if (logo && !logo.ok) {
    return { fieldErrors: { logo: [logo.error] } }
  }

  const existing = await getOrgProfile(staff.orgId)
  if (!existing) {
    return { error: 'That gym could not be found.' }
  }

  const removeLogo = formData.get('removeLogo') === 'true'

  try {
    let logoPath = existing.logo_path

    if (logo) {
      logoPath = orgLogoPath(staff.orgId, logo.file.type)
      await uploadOrgLogo(logoPath, logo.file)
    } else if (removeLogo) {
      logoPath = null
    }

    await updateOrgProfile(staff.orgId, {
      name: parsed.data.name,
      legal_name: parsed.data.legalName,
      address: parsed.data.address,
      phone: parsed.data.phone,
      email: parsed.data.email,
      pan_no: parsed.data.panNo,
      tax_note: parsed.data.taxNote,
      invoice_terms: parsed.data.invoiceTerms,
      standard_signup_fee_paisa: parsed.data.standardSignupFeePaisa,
      logo_path: logoPath,
    })

    // Only after the row points somewhere else is the old object safe to drop.
    if (existing.logo_path && existing.logo_path !== logoPath) {
      await removeOrgLogo(existing.logo_path).catch(() => {})
    }
  } catch (error) {
    const { message } = (error ?? {}) as DbError
    return { error: message ?? 'Something went wrong. Please try again.' }
  }

  revalidatePath('/settings')
  // The gym's name is rendered in the console header on every page.
  revalidatePath('/', 'layout')

  return { success: 'Letterhead saved.' }
}

export async function updateOrgPreferences(
  _prevState: SettingsFormState,
  formData: FormData
): Promise<SettingsFormState> {
  // Owner-only for clarity; set_org_setting raises 42501 for anyone else.
  await requirePermission('settings.general')

  const parsed = orgPreferencesSchema.safeParse({
    classCancellationWindowMinutes: formData.get('classCancellationWindowMinutes'),
    notificationLocale: formData.get('notificationLocale'),
    // An unticked checkbox is simply absent from the form.
    trackCheckOut: formData.get('trackCheckOut') === 'on',
    freezeEnabled: formData.get('freezeEnabled') === 'on',
    pinResetAutoSms: formData.get('pinResetAutoSms') === 'on',
    balanceUrl: formData.get('balanceUrl') ?? undefined,
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  try {
    await setOrgSetting(
      'class_cancellation_window_minutes',
      parsed.data.classCancellationWindowMinutes
    )
    await setOrgSetting('notification_locale', parsed.data.notificationLocale)
    await setOrgSetting('track_check_out', parsed.data.trackCheckOut)
    await setOrgSetting('freeze_enabled', parsed.data.freezeEnabled)
    await setOrgSetting('pin_reset_auto_sms', parsed.data.pinResetAutoSms)
    // null clears it; the console's own balance page then serves the QR.
    await setOrgSetting('balance_url', parsed.data.balanceUrl)
  } catch (error) {
    const { message } = (error ?? {}) as DbError
    return { error: message ?? 'Something went wrong. Please try again.' }
  }

  revalidatePath('/settings')
  // The desk, the attendance lists and the member screen all read the switch.
  revalidatePath('/check-in')
  revalidatePath('/members', 'layout')
  revalidatePath('/staff', 'layout')
  // The card designer and the print sheet render the QR from balance_url.
  revalidatePath('/cards', 'layout')

  return { success: 'Preferences saved.' }
}

/** Pages that read the app links: the public download page and the invite dialog. */
function revalidateAppLinks() {
  revalidatePath('/settings')
  revalidatePath('/get-app', 'layout')
  revalidatePath('/members', 'layout')
}

export async function updateMemberAppLinks(
  _prevState: SettingsFormState,
  formData: FormData
): Promise<SettingsFormState> {
  // Owner-only for clarity; set_org_setting raises 42501 for anyone else.
  await requirePermission('settings.general')

  const parsed = memberAppLinksSchema.safeParse({
    iosUrl: formData.get('iosUrl') ?? undefined,
    androidUrl: formData.get('androidUrl') ?? undefined,
    downloadUrl: formData.get('downloadUrl') ?? undefined,
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  try {
    // null clears a link; an invite that needs it then refuses with a sentence.
    await setOrgSetting('app_ios_url', parsed.data.iosUrl)
    await setOrgSetting('app_android_url', parsed.data.androidUrl)
    await setOrgSetting('app_download_url', parsed.data.downloadUrl)
  } catch (error) {
    const { message } = (error ?? {}) as DbError
    return { error: message ?? 'Something went wrong. Please try again.' }
  }

  revalidateAppLinks()
  return { success: 'App links saved.' }
}

/**
 * The browser has just uploaded an APK to app-builds/<org_id>/… with the
 * owner's own session (the bucket's policies are the gate). This points
 * app_android_url at it -- only for a path inside the caller's own folder
 * that really exists.
 */
export async function saveUploadedApk(input: {
  path: string
}): Promise<SettingsFormState & { url?: string }> {
  const staff = await requirePermission('settings.general')

  const parsed = uploadedApkSchema.safeParse(input)
  if (!parsed.success) {
    return { error: 'That upload path does not look right.' }
  }

  const [folder, name] = parsed.data.path.split('/')
  if (folder !== staff.orgId) {
    return { error: 'That file is not in your gym’s folder.' }
  }

  const url = apkPublicUrl(parsed.data.path)
  if (!url) {
    return { error: 'Storage is not configured.' }
  }

  try {
    const builds = await listAppBuilds(staff.orgId)
    if (!builds.some((build) => build.name === name)) {
      return { error: 'The upload did not arrive. Please try again.' }
    }
    await setOrgSetting('app_android_url', url)
  } catch (error) {
    const { message } = (error ?? {}) as DbError
    return { error: message ?? 'Something went wrong. Please try again.' }
  }

  revalidateAppLinks()
  return { success: `Android app uploaded: ${name}`, url }
}

import { notFound } from 'next/navigation'

import { MemberAppForm } from '@/components/settings/member-app-form'
import { OrgPreferencesForm } from '@/components/settings/org-preferences-form'
import { OrgLetterheadForm } from '@/components/settings/org-letterhead-form'
import { requirePermission } from '@/lib/auth'
import { uploadedApkName } from '@/lib/app-builds'
import { defaultBalanceBase } from '@/lib/cards/balance-link'
import { listAppBuilds } from '@/lib/db/app-builds'
import { getOrgProfile } from '@/lib/db/orgs'
import { orgLogoUrl } from '@/lib/org-logo'
import { siteOrigin } from '@/lib/site-origin'

export default async function SettingsPage() {
  // Owner-only for clarity; "owners update their own org" is the enforcement.
  const staff = await requirePermission('settings.general')

  const org = await getOrgProfile(staff.orgId)
  if (!org) notFound()

  const bag =
    org.settings && typeof org.settings === 'object' && !Array.isArray(org.settings)
      ? org.settings
      : {}
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  const appLinks = {
    iosUrl: text(bag.app_ios_url),
    androidUrl: text(bag.app_android_url),
    downloadUrl: text(bag.app_download_url),
  }

  // Name, size and date of the uploaded APK the Android link points at, if any.
  // A listing failure only hides that line; the links still edit.
  const apkName = uploadedApkName(appLinks.androidUrl || null, org.id)
  const currentApk = apkName
    ? ((await listAppBuilds(org.id).catch(() => [])).find((b) => b.name === apkName) ?? {
        name: apkName,
        size: null,
        createdAt: null,
      })
    : null

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <OrgPreferencesForm
        settings={org.settings}
        defaultBalanceLink={defaultBalanceBase(siteOrigin(), org.slug)}
      />

      <MemberAppForm
        orgId={org.id}
        links={appLinks}
        consolePageUrl={`${siteOrigin().replace(/\/$/, '')}/get-app/${encodeURIComponent(org.slug)}`}
        currentApk={currentApk}
      />

      <OrgLetterheadForm org={org} logoUrl={orgLogoUrl(org.logo_path)} />
    </div>
  )
}

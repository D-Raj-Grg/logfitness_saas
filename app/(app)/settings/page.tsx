import { notFound } from 'next/navigation'

import { OrgPreferencesForm } from '@/components/settings/org-preferences-form'
import { OrgLetterheadForm } from '@/components/settings/org-letterhead-form'
import { requireRole } from '@/lib/auth'
import { defaultBalanceBase } from '@/lib/cards/balance-link'
import { getOrgProfile } from '@/lib/db/orgs'
import { orgLogoUrl } from '@/lib/org-logo'
import { siteOrigin } from '@/lib/site-origin'

export default async function SettingsPage() {
  // Owner-only for clarity; "owners update their own org" is the enforcement.
  const staff = await requireRole('owner')

  const org = await getOrgProfile(staff.orgId)
  if (!org) notFound()

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <OrgPreferencesForm
        settings={org.settings}
        defaultBalanceLink={defaultBalanceBase(siteOrigin(), org.slug)}
      />

      <OrgLetterheadForm org={org} logoUrl={orgLogoUrl(org.logo_path)} />
    </div>
  )
}

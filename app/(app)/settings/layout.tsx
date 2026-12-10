import { SettingsNav } from '@/components/settings/settings-nav'
import { requireStaff } from '@/lib/auth'
import { getMyPermissions } from '@/lib/permissions'

export default async function SettingsLayout({ children }: LayoutProps<'/settings'>) {
  // Each page still guards itself with requirePermission; this only picks the tabs.
  await requireStaff()
  const perms = await getMyPermissions()

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Settings</h1>
          <p className="text-sm text-muted-foreground">
            How the gym runs: its details, messages, fees, days off and door readers.
          </p>
        </div>
        <SettingsNav perms={perms} />
      </div>
      {children}
    </div>
  )
}

import { SettingsNav } from '@/components/settings/settings-nav'
import { requireStaff } from '@/lib/auth'

export default async function SettingsLayout({ children }: LayoutProps<'/settings'>) {
  // Each page still guards itself with requireRole; this only picks the tabs.
  const staff = await requireStaff()

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Settings</h1>
          <p className="text-sm text-muted-foreground">
            How the gym runs: its details, messages, fees, days off and door readers.
          </p>
        </div>
        <SettingsNav role={staff.role} />
      </div>
      {children}
    </div>
  )
}

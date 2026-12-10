'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Bell, Building2, CalendarOff, Cpu, Receipt } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import { cn } from '@/lib/utils'
import type { PermissionKey, Permissions } from '@/lib/permissions'

type SettingsTab = {
  title: string
  href: string
  icon: LucideIcon
  permission: PermissionKey
}

// Mirrors each page's requirePermission guard: a tab shows only when its page opens.
const TABS: SettingsTab[] = [
  { title: 'General', href: '/settings', icon: Building2, permission: 'settings.general' },
  {
    title: 'Notifications',
    href: '/settings/notifications',
    icon: Bell,
    permission: 'settings.notifications',
  },
  { title: 'Fees', href: '/settings/fees', icon: Receipt, permission: 'settings.fees' },
  {
    title: 'Gym schedule',
    href: '/settings/schedule',
    icon: CalendarOff,
    permission: 'settings.schedule',
  },
  { title: 'Devices', href: '/settings/devices', icon: Cpu, permission: 'settings.devices' },
]

export function SettingsNav({ perms }: { perms: Permissions }) {
  const pathname = usePathname()
  const tabs = TABS.filter((tab) => perms.includes(tab.permission))

  if (tabs.length < 2) return null

  return (
    <nav aria-label="Settings sections" className="-mx-1 overflow-x-auto border-b">
      <ul className="flex min-w-max gap-1 px-1">
        {tabs.map(({ title, href, icon: Icon }) => {
          const active =
            href === '/settings' ? pathname === href : pathname.startsWith(href)
          return (
            <li key={href}>
              <Link
                href={href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex items-center gap-2 px-3 pt-2 pb-3 text-sm font-medium whitespace-nowrap transition-colors',
                  'rounded-t-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  active
                    ? 'text-foreground after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-primary'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="size-4" aria-hidden />
                {title}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

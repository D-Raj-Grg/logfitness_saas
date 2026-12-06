import Link from 'next/link'
import { MessageSquare, PhoneIncoming, Settings2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import { cn } from '@/lib/utils'
import type { PhoneTab } from '@/lib/validation/phone'

const TABS: { key: PhoneTab; title: string; icon: LucideIcon; href: string }[] = [
  { key: 'messages', title: 'Messages', icon: MessageSquare, href: '/phone' },
  { key: 'calls', title: 'Calls', icon: PhoneIncoming, href: '/phone?tab=calls' },
  { key: 'settings', title: 'Settings', icon: Settings2, href: '/phone?tab=settings' },
]

/**
 * The tabs are links (?tab=), like the settings sections: each tab is its own
 * render with only its own data, and a bookmark opens the right one.
 */
export function PhoneNav({
  active,
  counts,
}: {
  active: PhoneTab
  counts: { messages: number; calls: number }
}) {
  return (
    <nav aria-label="Phone sections" className="-mx-1 overflow-x-auto border-b">
      <ul className="flex min-w-max gap-1 px-1">
        {TABS.map(({ key, title, icon: Icon, href }) => {
          const current = key === active
          const count = key === 'messages' ? counts.messages : key === 'calls' ? counts.calls : 0
          return (
            <li key={key}>
              <Link
                href={href}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'relative flex items-center gap-2 px-3 pt-2 pb-3 text-sm font-medium whitespace-nowrap transition-colors',
                  'rounded-t-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  current
                    ? 'text-foreground after:absolute after:inset-x-2 after:-bottom-px after:h-0.5 after:rounded-full after:bg-primary'
                    : 'text-muted-foreground hover:text-foreground'
                )}
              >
                <Icon className="size-4" aria-hidden />
                {title}
                {count > 0 ? (
                  <span
                    className="rounded-full bg-primary px-1.5 text-xs leading-5 text-primary-foreground tabular-nums"
                    aria-label={key === 'messages' ? `${count} unread` : `${count} new`}
                  >
                    {count > 99 ? '99+' : count}
                  </span>
                ) : null}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

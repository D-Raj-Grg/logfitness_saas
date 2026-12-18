'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { MessageSquare, PhoneIncoming, Settings2 } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { createContext, useContext, useOptimistic, useTransition } from 'react'

import {
  CallsSkeleton,
  MessagesSkeleton,
  SettingsSkeleton,
} from '@/components/phone/phone-skeletons'
import { cn } from '@/lib/utils'
import type { PhoneTab } from '@/lib/validation/phone'

const TABS: { key: PhoneTab; title: string; icon: LucideIcon; href: string }[] = [
  { key: 'messages', title: 'Messages', icon: MessageSquare, href: '/phone' },
  { key: 'calls', title: 'Calls', icon: PhoneIncoming, href: '/phone?tab=calls' },
  { key: 'settings', title: 'Settings', icon: Settings2, href: '/phone?tab=settings' },
]

type Tabs = {
  /** The tab the reader picked: the URL's, or the one on its way. */
  selected: PhoneTab
  /** A different tab than the one rendered is loading. */
  switching: boolean
  open: (tab: PhoneTab, href: string) => void
}

const TabsContext = createContext<Tabs | null>(null)

function useTabs() {
  const tabs = useContext(TabsContext)
  if (!tabs) throw new Error('PhoneTabs is missing')
  return tabs
}

/**
 * The tabs are links (?tab=), like the settings sections: each tab is its own
 * render with only its own data, and a bookmark opens the right one. A tab
 * switch re-renders the server page, so the click is taken here: the tab
 * underlines at once and its panel shows a skeleton until the page answers.
 */
export function PhoneTabs({ active, children }: { active: PhoneTab; children: React.ReactNode }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [selected, setSelected] = useOptimistic(active)

  function open(tab: PhoneTab, href: string) {
    startTransition(() => {
      setSelected(tab)
      router.push(href, { scroll: false })
    })
  }

  return (
    <TabsContext.Provider value={{ selected, switching: pending && selected !== active, open }}>
      {children}
    </TabsContext.Provider>
  )
}

/** The active tab's content, or the picked tab's skeleton while it loads. */
export function PhoneTabPanel({ children }: { children: React.ReactNode }) {
  const { selected, switching } = useTabs()
  if (!switching) return children
  return (
    <div role="status" aria-label="Loading">
      {selected === 'messages' ? (
        <MessagesSkeleton />
      ) : selected === 'calls' ? (
        <CallsSkeleton />
      ) : (
        <SettingsSkeleton />
      )}
    </div>
  )
}

export function PhoneNav({ counts }: { counts: { messages: number; calls: number } }) {
  const { selected, open } = useTabs()

  return (
    <nav aria-label="Phone sections" className="-mx-1 overflow-x-auto border-b">
      <ul className="flex min-w-max gap-1 px-1">
        {TABS.map(({ key, title, icon: Icon, href }) => {
          const current = key === selected
          const count = key === 'messages' ? counts.messages : key === 'calls' ? counts.calls : 0
          return (
            <li key={key}>
              <Link
                href={href}
                aria-current={current ? 'page' : undefined}
                // Plain clicks only; cmd/ctrl-click still opens a new tab.
                onNavigate={(event) => {
                  event.preventDefault()
                  open(key, href)
                }}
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

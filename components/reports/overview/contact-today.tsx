'use client'

import { Tabs } from '@base-ui/react/tabs'
import Link from 'next/link'

import { cn } from '@/lib/utils'

export type ContactRow = {
  id: string
  name: string
  phone: string | null
  detail: string
  /** null when the viewer's role cannot open the record. */
  href: string | null
}

export type ContactList = {
  key: string
  title: string
  count: number
  /** What is at stake, in a few words. */
  stake: string
  /** What to do with the people on the list. */
  action: string
  empty: string
  rows: ContactRow[]
  more?: { href: string; label: string }
}

/**
 * Columns by number of tabs, so a short set still fills its row. On a phone an
 * odd last tab takes the whole width.
 */
const LAYOUTS: Record<number, { list: string; tab: string }> = {
  1: { list: 'grid-cols-1', tab: '' },
  2: { list: 'grid-cols-2', tab: '' },
  3: { list: 'grid-cols-2 md:grid-cols-3', tab: 'last:col-span-2 md:last:col-span-1' },
  4: { list: 'grid-cols-2 xl:grid-cols-4', tab: '' },
  5: {
    list: 'grid-cols-2 md:grid-cols-3 xl:grid-cols-5 print:grid-cols-5',
    tab: 'last:col-span-2 md:last:col-span-1 print:last:col-span-1',
  },
}

/** The tiles are the tabs: one control, and the count says which to open first. */
export function ContactToday({ lists }: { lists: ContactList[] }) {
  const initial = lists.find((list) => list.count > 0) ?? lists[0]
  const layout = LAYOUTS[lists.length] ?? LAYOUTS[5]

  return (
    <Tabs.Root defaultValue={initial.key} className="flex flex-col gap-3">
      <Tabs.List
        aria-label="Who to contact"
        className={cn('grid gap-3 print:gap-2', layout.list)}
      >
        {lists.map((list) => (
          <Tabs.Tab
            key={list.key}
            value={list.key}
            className={cn(
              'flex min-w-0 cursor-pointer flex-col items-start gap-1 rounded-xl border bg-card p-3 text-left text-card-foreground transition-colors hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring data-active:border-primary data-active:ring-1 data-active:ring-primary',
              layout.tab
            )}
          >
            <span className="text-xs font-medium text-muted-foreground">{list.title}</span>
            <span className="text-2xl font-semibold tabular-nums">{list.count}</span>
            <span className="text-xs text-muted-foreground">{list.stake}</span>
          </Tabs.Tab>
        ))}
      </Tabs.List>

      {lists.map((list) => (
        <Tabs.Panel key={list.key} value={list.key} className="rounded-xl border bg-card">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-4 py-3 text-sm">
            <p>
              <span className="font-medium">{list.title}.</span>{' '}
              <span className="text-muted-foreground">{list.action}</span>
            </p>
            {list.more ? (
              <Link
                href={list.more.href}
                className="text-xs font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground print:hidden"
              >
                {list.more.label}
              </Link>
            ) : null}
          </div>

          {list.rows.length === 0 ? (
            <p className="p-6 text-center text-sm text-muted-foreground">{list.empty}</p>
          ) : (
            <ul className="max-h-96 divide-y overflow-y-auto print:max-h-none print:overflow-visible">
              {list.rows.map((row) => (
                <li
                  key={row.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 px-4 py-2 text-sm sm:grid-cols-[minmax(0,2fr)_9rem_minmax(0,3fr)] print:break-inside-avoid"
                >
                  {row.href ? (
                    <Link
                      href={row.href}
                      className="truncate font-medium underline-offset-4 hover:underline"
                    >
                      {row.name}
                    </Link>
                  ) : (
                    <span className="truncate font-medium">{row.name}</span>
                  )}
                  {row.phone ? (
                    <a
                      href={`tel:${row.phone}`}
                      className="py-1 tabular-nums underline underline-offset-4"
                    >
                      {row.phone}
                    </a>
                  ) : (
                    <span className="text-muted-foreground">No phone</span>
                  )}
                  <span className="col-span-2 text-muted-foreground sm:col-span-1">
                    {row.detail}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {list.rows.length > 0 && list.count > list.rows.length ? (
            <p className="border-t px-4 py-2 text-xs text-muted-foreground">
              Showing {list.rows.length} of {list.count}.
            </p>
          ) : null}
        </Tabs.Panel>
      ))}
    </Tabs.Root>
  )
}

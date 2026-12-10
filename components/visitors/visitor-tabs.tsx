import Link from 'next/link'

import type { VisitorStatus } from '@/lib/db/visitors'
import type { VisitorListQuery } from '@/lib/validation/visitors'
import { cn } from '@/lib/utils'

const TABS: { view: VisitorListQuery['view']; label: string; status?: VisitorStatus }[] = [
  { view: 'open', label: 'To call', status: 'new' },
  { view: 'followup', label: 'Following up', status: 'contacted' },
  { view: 'converted', label: 'Joined', status: 'converted' },
  { view: 'lost', label: 'Not coming', status: 'lost' },
  { view: 'all', label: 'All' },
]

export function VisitorTabs({
  view,
  searching,
  counts,
  params,
}: {
  view: VisitorListQuery['view']
  /** A search covers every status, so no tab is the current one. */
  searching: boolean
  counts: Record<VisitorStatus, number>
  /** Params every tab keeps. The page number and the search are left behind. */
  params: Record<string, string | undefined>
}) {
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0)

  function href(target: VisitorListQuery['view']) {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (value) query.set(key, value)
    }
    if (target !== 'open') query.set('view', target)
    const encoded = query.toString()
    return encoded ? `/visitors?${encoded}` : '/visitors'
  }

  return (
    <nav aria-label="Visitor status" className="border-b">
      <ul className="flex flex-wrap">
        {TABS.map((tab) => {
          const active = !searching && tab.view === view
          return (
            <li key={tab.view}>
              <Link
                href={href(tab.view)}
                scroll={false}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  '-mb-px flex items-baseline gap-1.5 border-b-2 px-2.5 py-2 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  active
                    ? 'border-primary text-foreground'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                )}
              >
                {tab.label}
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  {tab.status ? counts[tab.status] : total}
                </span>
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

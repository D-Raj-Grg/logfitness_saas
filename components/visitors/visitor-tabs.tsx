'use client'

import Link from 'next/link'
import { useState } from 'react'

import type { VisitorStatus } from '@/lib/db/visitors'
import type { VisitorListQuery } from '@/lib/validation/visitors'
import { cn } from '@/lib/utils'

/** The status views, plus the review list of visitors who already joined. */
export type VisitorView = VisitorListQuery['view'] | 'members'

const TABS: { view: VisitorListQuery['view']; label: string; status?: VisitorStatus }[] = [
  { view: 'open', label: 'To call', status: 'new' },
  { view: 'followup', label: 'Following up', status: 'contacted' },
  { view: 'converted', label: 'Joined', status: 'converted' },
  { view: 'lost', label: 'Not coming', status: 'lost' },
  { view: 'all', label: 'All' },
]

const tabClass = (active: boolean) =>
  cn(
    '-mb-px flex items-baseline gap-1.5 border-b-2 px-2.5 py-2 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
    active
      ? 'border-primary text-foreground'
      : 'border-transparent text-muted-foreground hover:text-foreground'
  )

export function VisitorTabs({
  view,
  searching,
  counts,
  matchCount,
  params,
}: {
  view: VisitorView
  /** A search covers every status, so no tab is the current one. */
  searching: boolean
  /** Null while the counts are still loading. */
  counts: Record<VisitorStatus, number> | null
  /**
   * Visitors to review on the "Already members" tab. Undefined hides the tab
   * (the caller may not link visitors to members); null is still loading.
   */
  matchCount?: number | null
  /** Params every tab keeps. The page number and the search are left behind. */
  params: Record<string, string | undefined>
}) {
  // The tab tapped, shown as current straight away while the server renders it.
  // Keyed on the view it was tapped from, so it lapses once the page catches up.
  const [tapped, setTapped] = useState<{ from: VisitorView; to: VisitorView } | null>(null)
  const current = tapped && tapped.from === view ? tapped.to : view
  const optimistic = tapped !== null && tapped.from === view

  const total = counts ? Object.values(counts).reduce((sum, count) => sum + count, 0) : null

  function href(target: VisitorView) {
    const query = new URLSearchParams()
    // The review list has no kind or source filter; it keeps only the branch.
    for (const [key, value] of Object.entries(params)) {
      if (value && (target !== 'members' || key === 'branch')) query.set(key, value)
    }
    if (target !== 'open') query.set('view', target)
    const encoded = query.toString()
    return encoded ? `/visitors?${encoded}` : '/visitors'
  }

  function tap(target: VisitorView) {
    if (target !== view || searching) setTapped({ from: view, to: target })
  }

  return (
    <nav aria-label="Visitor status" className="-mx-1 overflow-x-auto border-b px-1">
      <ul className="flex">
        {TABS.map((tab) => {
          const active = (optimistic || !searching) && tab.view === current
          const count = tab.status ? counts?.[tab.status] : total
          return (
            <li key={tab.view}>
              <Link
                href={href(tab.view)}
                scroll={false}
                onClick={() => tap(tab.view)}
                aria-current={active ? 'page' : undefined}
                className={tabClass(active)}
              >
                {tab.label}
                <span className="min-w-[1ch] text-xs font-normal text-muted-foreground tabular-nums">
                  {count ?? ''}
                </span>
              </Link>
            </li>
          )
        })}
        {matchCount !== undefined ? (
          <li className="ml-auto">
            <Link
              href={href('members')}
              scroll={false}
              onClick={() => tap('members')}
              aria-current={
                (optimistic || !searching) && current === 'members' ? 'page' : undefined
              }
              className={tabClass((optimistic || !searching) && current === 'members')}
            >
              Already members
              {matchCount ? (
                <span className="rounded-full bg-primary px-1.5 text-xs leading-5 font-medium text-primary-foreground tabular-nums">
                  {matchCount}
                </span>
              ) : (
                <span className="min-w-[1ch] text-xs font-normal text-muted-foreground tabular-nums">
                  {matchCount ?? ''}
                </span>
              )}
            </Link>
          </li>
        ) : null}
      </ul>
    </nav>
  )
}

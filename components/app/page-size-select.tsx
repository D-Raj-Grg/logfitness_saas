'use client'

import { useOptimistic } from 'react'

import { usePendingNav } from '@/components/app/pending-nav'
import { Spinner } from '@/components/app/spinner'

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { DEFAULT_PAGE_SIZE, PAGE_SIZES } from '@/lib/pagination'

/**
 * How many rows a list shows. Lives in the URL like every other filter, so a
 * link keeps it -- and resets to page one, because page seven of 10-row pages
 * is nowhere near page seven of 100-row ones.
 */
export function PageSizeSelect({ pageSize }: { pageSize: number }) {
  // Inside a <SearchScope> / <PendingNavScope> this runs in the list's own
  // transition, so the rows swap to their skeleton; the select shows the new
  // size on the click either way.
  const { pending, setParams } = usePendingNav()
  const [shown, setShown] = useOptimistic(pageSize)

  function choose(value: string | null) {
    const size = Number(value)
    if (!PAGE_SIZES.includes(size as (typeof PAGE_SIZES)[number])) return

    setParams(
      { pageSize: size === DEFAULT_PAGE_SIZE ? null : String(size) },
      { replace: true, scroll: true, drop: ['page'], optimistic: () => setShown(size) }
    )
  }

  return (
    <label className="flex items-center gap-2">
      <span className="whitespace-nowrap">Rows</span>
      <Select value={String(shown)} onValueChange={choose}>
        <SelectTrigger size="sm" className="w-20" aria-label="Rows per page">
          <SelectValue>{shown}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {PAGE_SIZES.map((size) => (
            <SelectItem key={size} value={String(size)}>
              {size}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {pending ? <Spinner label="Loading rows" /> : null}
    </label>
  )
}

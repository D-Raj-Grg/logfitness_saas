'use client'

import { useOptimistic } from 'react'

import { usePendingNav } from '@/components/app/pending-nav'
import { Spinner } from '@/components/app/spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { addDays } from '@/lib/format'

const QUICK = [
  { label: 'Today', from: 0, to: 0 },
  { label: 'Yesterday', from: -1, to: -1 },
  { label: 'Last 7 days', from: -6, to: 0 },
]

/**
 * From / To dates for the attendance list, kept in the URL (?on=&to=) so a
 * day's list can be bookmarked or sent to a manager. Changing the dates drops
 * `page`, because page 3 of one day means nothing on another.
 *
 * Inside a <PendingNavScope> the list it filters dims on the click; the dates
 * themselves show the new range at once either way.
 */
export function DayRangePicker({
  on,
  to,
  today,
  params = {},
}: {
  on: string
  to: string
  today: string
  /**
   * URL parameter names, for a screen that already uses `on`/`to`/`page` for
   * something else (the member screen's Attendance tab). `fixed` is added to
   * every change, so the screen reopens on the same tab.
   */
  params?: { on?: string; to?: string; page?: string; fixed?: Record<string, string> }
}) {
  const onKey = params.on ?? 'on'
  const toKey = params.to ?? 'to'
  const pageKey = params.page ?? 'page'
  const { pending, setParams } = usePendingNav()
  const [shown, setShown] = useOptimistic<
    { on: string; to: string },
    { on?: string; to?: string }
  >({ on, to }, (current, changes) => ({ ...current, ...changes }))

  function navigate(changes: Record<string, string | null>, next: { on?: string; to?: string }) {
    setParams(
      { ...params.fixed, ...changes },
      { scroll: true, drop: [pageKey], optimistic: () => setShown(next) }
    )
  }

  return (
    <div className="flex flex-wrap items-end gap-4 print:hidden">
      <div className="flex flex-col gap-2">
        <Label htmlFor="day-from">From</Label>
        <Input
          id="day-from"
          type="date"
          value={shown.on}
          max={today}
          onChange={(event) => {
            const value = event.target.value
            navigate({ [onKey]: value }, { on: value || today })
          }}
          className="w-44"
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="day-to">To</Label>
        <Input
          id="day-to"
          type="date"
          value={shown.to}
          min={shown.on}
          max={today}
          onChange={(event) => {
            const value = event.target.value
            navigate({ [toKey]: value }, { to: value || shown.on })
          }}
          className="w-44"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {QUICK.map((range) => (
          <Button
            key={range.label}
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              navigate(
                {
                  [onKey]: addDays(today, range.from),
                  [toKey]: range.to === range.from ? null : addDays(today, range.to),
                },
                { on: addDays(today, range.from), to: addDays(today, range.to) }
              )
            }
          >
            {range.label}
          </Button>
        ))}
        {pending ? <Spinner label="Loading" /> : null}
      </div>
    </div>
  )
}

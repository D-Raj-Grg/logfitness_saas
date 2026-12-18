'use client'

import { useOptimistic, type ReactNode } from 'react'

import { PendingContent, PendingNavScope, usePendingNav } from '@/components/app/pending-nav'
import { TableSkeleton } from '@/components/app/skeletons'
import { Spinner } from '@/components/app/spinner'
import { DayRangePicker } from '@/components/attendance/day-range-picker'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

export type StaffTabKey = 'attendance' | 'checkins' | 'payments' | 'trainer'

export const STAFF_TAB_LABELS: Record<StaffTabKey, string> = {
  attendance: 'Attendance',
  checkins: 'Check-ins they did',
  payments: 'Payments collected',
  trainer: 'Trainer work',
}

/**
 * The tab lives in the URL (?tab=), so a filtered view can be bookmarked and
 * the date pickers -- which rewrite the query string -- do not throw the
 * reader back to the first tab. Only the open tab's panel is rendered by the
 * page, which also means only its data is fetched.
 *
 * Switching tabs drops `page`: page 3 of check-ins means nothing on payments.
 *
 * The tabs, the panel's date picker and its pager all navigate inside one
 * <PendingNavScope>: a new tab highlights on the click and the panel turns to
 * a skeleton; a new date range or page dims the panel in place. The date
 * picker sits outside the dimmed panel, so From then To can be set while the
 * first change is still loading.
 */
type Range = { on: string; to: string; today: string }

export function StaffActivityTabs(props: {
  active: StaffTabKey
  tabs: StaffTabKey[]
  range: Range
  children: ReactNode
}) {
  return (
    <PendingNavScope>
      <StaffActivityTabsInner {...props} />
    </PendingNavScope>
  )
}

function StaffActivityTabsInner({
  active,
  tabs,
  range,
  children,
}: {
  active: StaffTabKey
  tabs: StaffTabKey[]
  range: Range
  children: ReactNode
}) {
  const { pending, setParams } = usePendingNav()
  const [shown, setShown] = useOptimistic(active)

  function choose(value: string) {
    const tab = value as StaffTabKey
    if (tab === shown) return
    setParams({ tab }, { drop: ['page'], optimistic: () => setShown(tab) })
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Tabs value={shown} onValueChange={(value) => choose(String(value))}>
          <div className="-mx-1 overflow-x-auto px-1 pb-1">
            <TabsList className="w-max">
              {tabs.map((tab) => (
                <TabsTrigger key={tab} value={tab}>
                  {STAFF_TAB_LABELS[tab]}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </Tabs>
        {pending ? <Spinner label="Loading" /> : null}
      </div>
      <DayRangePicker on={range.on} to={range.to} today={range.today} />
      {shown !== active ? (
        <TableSkeleton rows={8} columns={5} />
      ) : (
        <PendingContent className="flex flex-col gap-4">{children}</PendingContent>
      )}
    </div>
  )
}

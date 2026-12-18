'use client'

import { useOptimistic } from 'react'

import { usePendingNav } from '@/components/app/pending-nav'
import { Spinner } from '@/components/app/spinner'
import { ARREARS_BUCKETS, type ArrearsBucket } from '@/components/payments/arrears-buckets'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { addDays } from '@/lib/format'

export type PaymentsView = 'collection' | 'arrears'

const ALL = 'all'

const QUICK_RANGES = [
  { label: 'Today', days: 1 },
  { label: 'Last 7 days', days: 7 },
  { label: 'Last 30 days', days: 30 },
]

type Branch = { id: string; name: string }

/** What the controls show: the server's values, or the click in flight. */
type Shown = {
  view: PaymentsView
  on: string
  to: string
  branchId: string | null
  bucket: ArrearsBucket | null
}

/**
 * Every filter lives in the URL so a sheet can be bookmarked, printed, or
 * handed to the next shift as a link. The page re-fetches on navigation.
 *
 * Every change runs in the page's <PendingNavScope> transition: the controls
 * show the new value on the click (useOptimistic) and the sheet below swaps to
 * its skeleton until the server answers, instead of the old screen sitting
 * there looking like the click was missed.
 */
export function PaymentsFilters({
  view,
  on,
  to,
  today,
  branchId,
  bucket,
  branches,
  allowAllBranches,
}: {
  view: PaymentsView
  on: string
  /** End of the collection window; equals `on` for a single day. */
  to: string
  /** The org's today, for the quick ranges. */
  today: string
  branchId: string | null
  bucket: ArrearsBucket | null
  branches: Branch[]
  allowAllBranches: boolean
}) {
  const [shown, setShown] = useOptimistic<Shown, Partial<Shown>>(
    { view, on, to, branchId, bucket },
    (current, changes) => ({ ...current, ...changes })
  )
  const { pending, setParams } = usePendingNav()

  function navigate(changes: Record<string, string | null>, optimistic: Partial<Shown>) {
    const cleaned: Record<string, string | null> = {}
    for (const [key, value] of Object.entries(changes)) {
      cleaned[key] = value === ALL ? null : value
    }
    setParams(cleaned, { scroll: true, optimistic: () => setShown(optimistic) })
  }

  const branchName = shown.branchId
    ? (branches.find((branch) => branch.id === shown.branchId)?.name ?? 'Branch')
    : 'All branches'

  return (
    <div className="flex flex-col gap-4 print:hidden">
      <div className="flex items-center gap-3">
        <Tabs
          value={shown.view}
          onValueChange={(value) => {
            const next: PaymentsView = value === 'arrears' ? 'arrears' : 'collection'
            if (next !== shown.view) navigate({ view: next }, { view: next })
          }}
        >
          <TabsList>
            <TabsTrigger value="collection">Daily collection</TabsTrigger>
            <TabsTrigger value="arrears">Arrears</TabsTrigger>
          </TabsList>
        </Tabs>
        {pending ? <Spinner label="Loading" /> : null}
      </div>

      <div className="flex flex-wrap items-end gap-4">
        {shown.view === 'collection' ? (
          <>
            <div className="flex flex-col gap-2">
              <Label htmlFor="collection-date">From</Label>
              <Input
                id="collection-date"
                type="date"
                value={shown.on}
                max={shown.to}
                onChange={(event) => {
                  // A cleared field reads as today, as it does on the server.
                  const value = event.target.value
                  navigate({ on: value }, { on: value || today })
                }}
                className="w-44"
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="collection-date-to">To</Label>
              <Input
                id="collection-date-to"
                type="date"
                value={shown.to}
                min={shown.on}
                onChange={(event) => {
                  const value = event.target.value
                  navigate({ to: value }, { to: value || shown.on })
                }}
                className="w-44"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {QUICK_RANGES.map((range) => (
                <Button
                  key={range.label}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    const end = today
                    const start = addDays(end, -(range.days - 1))
                    navigate(
                      { on: start, to: range.days === 1 ? null : end },
                      { on: start, to: end }
                    )
                  }}
                >
                  {range.label}
                </Button>
              ))}
            </div>
          </>
        ) : null}

        <div className="flex flex-col gap-2">
          <Label htmlFor="payments-branch">Branch</Label>
          <Select
            value={shown.branchId ?? ALL}
            onValueChange={(value) => {
              const next = String(value)
              navigate({ branch: next }, { branchId: next === ALL ? null : next })
            }}
          >
            <SelectTrigger id="payments-branch" className="w-56">
              <SelectValue>{branchName}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {allowAllBranches ? <SelectItem value={ALL}>All branches</SelectItem> : null}
              {branches.map((branch) => (
                <SelectItem key={branch.id} value={branch.id}>
                  {branch.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {shown.view === 'arrears' ? (
          <div className="flex flex-col gap-2">
            <Label htmlFor="arrears-bucket">Age</Label>
            <Select
              value={shown.bucket ?? ALL}
              onValueChange={(value) => {
                const next = String(value)
                navigate(
                  { bucket: next },
                  { bucket: next === ALL ? null : (next as ArrearsBucket) }
                )
              }}
            >
              <SelectTrigger id="arrears-bucket" className="w-40">
                <SelectValue>{shown.bucket ? `${shown.bucket} days` : 'Any age'}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Any age</SelectItem>
                {ARREARS_BUCKETS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {value} days
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>
    </div>
  )
}

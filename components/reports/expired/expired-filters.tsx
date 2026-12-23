'use client'

import { SearchBox, useSearchScope } from '@/components/app/url-search'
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
import { EXPIRED_DAYS_MAX } from '@/lib/reports/expired'
import type { BranchOption } from '@/lib/scope'

const ALL = 'all'

/** Name or phone, the branch, and a day range of the owner's own choosing. */
export function ExpiredFilters({
  q,
  from,
  to,
  branchId,
  branches,
}: {
  q: string
  /** Set only while a typed range is in use, not for a tile's own days. */
  from: number | null
  to: number | null
  branchId: string | null
  /** The picker shows only when there is more than one to pick. */
  branches: BranchOption[]
}) {
  const { navigate } = useSearchScope()
  const custom = from !== null || to !== null
  const branchName = branches.find((branch) => branch.id === branchId)?.name ?? 'All branches'

  return (
    <div className="flex flex-wrap items-end gap-3 print:hidden">
      <SearchBox q={q} id="expired-search" placeholder="Name, phone or member code" />

      {branches.length > 1 ? (
        <div className="flex w-full flex-col gap-2 sm:w-48">
          <Label htmlFor="expired-branch">Branch</Label>
          <Select
            value={branchId ?? ALL}
            onValueChange={(value) =>
              navigate({ branch: value === ALL ? null : String(value) })
            }
          >
            <SelectTrigger id="expired-branch" className="w-full">
              <SelectValue>{branchName}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All branches</SelectItem>
              {branches.map((branch) => (
                <SelectItem key={branch.id} value={branch.id}>
                  {branch.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}

      {/* Re-keyed so the boxes follow the URL when a tile clears the range. */}
      <form
        key={`${from}:${to}`}
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event) => {
          event.preventDefault()
          const form = new FormData(event.currentTarget)
          navigate({
            from: String(form.get('from') ?? ''),
            to: String(form.get('to') ?? ''),
            band: null,
          })
        }}
      >
        <DayInput id="expired-from" name="from" label="From (days ago)" value={from} />
        <DayInput id="expired-to" name="to" label="To (days ago)" value={to} />
        <Button type="submit" variant="outline">
          Apply
        </Button>
        {custom ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => navigate({ from: null, to: null })}
          >
            Clear
          </Button>
        ) : null}
      </form>
    </div>
  )
}

function DayInput({
  id,
  name,
  label,
  value,
}: {
  id: string
  name: string
  label: string
  value: number | null
}) {
  return (
    <div className="flex w-32 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={name}
        type="number"
        inputMode="numeric"
        min={1}
        max={EXPIRED_DAYS_MAX}
        step={1}
        defaultValue={value ?? ''}
        placeholder="Any"
      />
    </div>
  )
}

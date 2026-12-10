'use client'

import { SearchBox, useSearchScope } from '@/components/app/url-search'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

const ALL = 'all'

const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: ALL, label: 'All statuses' },
  { value: 'active', label: 'Active' },
  { value: 'expiring', label: 'Expiring in 7 days' },
  { value: 'expired', label: 'Expired' },
  { value: 'frozen', label: 'Frozen' },
  { value: 'dues', label: 'Dues outstanding' },
  { value: 'left', label: 'Left' },
  // The one option that widens the list rather than narrowing it: archived
  // members are excluded from every other choice, including "All statuses".
  { value: 'archived', label: 'Archived' },
]

export function MemberSearch({
  q,
  status,
}: {
  q: string
  status?: string
}) {
  const { navigate } = useSearchScope()

  const statusLabel =
    STATUS_OPTIONS.find((option) => option.value === (status ?? ALL))?.label ??
    'All statuses'

  return (
    <div className="flex flex-wrap items-end gap-3">
      <SearchBox q={q} id="member-search" placeholder="Phone, name, or member code" />

      <div className="flex w-48 flex-col gap-2">
        <Label htmlFor="member-status">Status</Label>
        <Select
          value={status ?? ALL}
          onValueChange={(value) => navigate({ status: value === ALL ? null : String(value) })}
        >
          <SelectTrigger id="member-status" className="w-full">
            <SelectValue>{statusLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

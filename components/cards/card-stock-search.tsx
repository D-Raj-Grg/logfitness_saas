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
import type { CardStockFilter } from '@/lib/validation/cards'

const ALL = 'all'

const STATUS_OPTIONS: { value: CardStockFilter; label: string }[] = [
  { value: 'all', label: 'All cards' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'free', label: 'Free' },
  { value: 'unlinked', label: 'Free, no chip yet' },
  { value: 'lost', label: 'Lost' },
  { value: 'retired', label: 'Retired' },
]

/**
 * Search box plus one status select, both URL state; sits inside a
 * <SearchScope>. The printed-stock list uses the default options; the
 * cards-in-use list passes its own.
 */
export function CardStockSearch({
  q,
  status,
  id = 'card-search',
  options = STATUS_OPTIONS,
  placeholder = 'Card number, holder, member code, or chip UID',
  statusLabelText = 'Status',
}: {
  q: string
  status: string
  id?: string
  options?: { value: string; label: string }[]
  placeholder?: string
  statusLabelText?: string
}) {
  const { navigate } = useSearchScope()

  const statusLabel =
    options.find((option) => option.value === status)?.label ?? options[0]?.label

  return (
    <div className="flex flex-wrap items-end gap-3">
      <SearchBox q={q} id={id} placeholder={placeholder} />

      <div className="flex w-48 flex-col gap-2">
        <Label htmlFor={`${id}-status`}>{statusLabelText}</Label>
        <Select
          value={status}
          onValueChange={(value) => navigate({ status: value === ALL ? null : String(value) })}
        >
          <SelectTrigger id={`${id}-status`} className="w-full">
            <SelectValue>{statusLabel}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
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

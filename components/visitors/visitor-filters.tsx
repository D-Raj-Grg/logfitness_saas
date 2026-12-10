'use client'

import { SearchBox, useSearchScope } from '@/components/app/url-search'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'

const KIND_FILTERS = {
  all: 'Enquiries and guests',
  enquiry: 'Enquiries only',
  guest: 'Guests only',
} as const

/**
 * Where the visitor came from. "From app" is the bookings made in the members'
 * app, listed soonest day first so the desk sees who is due in.
 */
const SOURCE_FILTERS = {
  all: 'All sources',
  app: 'From app',
} as const

/**
 * Filters live in the URL, like the absent-members list: a call list is
 * something you bookmark or hand to whoever is making the calls. The status
 * tabs above are plain links (visitor-tabs.tsx).
 */
export function VisitorFilters({
  kind,
  source,
  q,
}: {
  kind: keyof typeof KIND_FILTERS
  source: keyof typeof SOURCE_FILTERS
  q: string
}) {
  const { navigate } = useSearchScope()

  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchBox
        id="visitor-q"
        q={q}
        placeholder="Search name or mobile"
        hideLabel
        className="min-w-0 basis-full gap-0 sm:max-w-sm sm:basis-56 [&_input]:rounded-md"
      />

      <Select
        value={kind}
        onValueChange={(value) => navigate({ kind: value === 'all' ? null : String(value) })}
      >
        <SelectTrigger aria-label="Kind" className="rounded-md">
          <SelectValue>{KIND_FILTERS[kind]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(KIND_FILTERS) as (keyof typeof KIND_FILTERS)[]).map((value) => (
            <SelectItem key={value} value={value}>
              {KIND_FILTERS[value]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <Select
        value={source}
        onValueChange={(value) => navigate({ source: value === 'all' ? null : String(value) })}
      >
        <SelectTrigger aria-label="Source" className="rounded-md">
          <SelectValue>{SOURCE_FILTERS[source]}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {(Object.keys(SOURCE_FILTERS) as (keyof typeof SOURCE_FILTERS)[]).map((value) => (
            <SelectItem key={value} value={value}>
              {SOURCE_FILTERS[value]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}

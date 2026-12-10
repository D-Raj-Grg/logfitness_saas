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

export const VISITOR_VIEWS = {
  open: 'To call back',
  all: 'Everyone',
  converted: 'Joined',
  lost: 'Not joining',
} as const

export type VisitorView = keyof typeof VISITOR_VIEWS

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
 * something you bookmark or hand to whoever is making the calls.
 */
export function VisitorFilters({
  view,
  kind,
  source,
  q,
}: {
  view: VisitorView
  kind: keyof typeof KIND_FILTERS
  source: keyof typeof SOURCE_FILTERS
  q: string
}) {
  const { navigate } = useSearchScope()

  return (
    <div className="flex flex-wrap items-end gap-4">
      <SearchBox id="visitor-q" q={q} placeholder="Name or mobile" />

      <div className="flex flex-col gap-2">
        <Label htmlFor="visitor-view">Show</Label>
        <Select value={view} onValueChange={(value) => navigate({ view: value === 'open' ? null : String(value) })}>
          <SelectTrigger id="visitor-view" className="w-48">
            <SelectValue>{VISITOR_VIEWS[view]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(VISITOR_VIEWS) as VisitorView[]).map((value) => (
              <SelectItem key={value} value={value}>
                {VISITOR_VIEWS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="visitor-kind">Kind</Label>
        <Select value={kind} onValueChange={(value) => navigate({ kind: value === 'all' ? null : String(value) })}>
          <SelectTrigger id="visitor-kind" className="w-52">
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
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="visitor-source">Source</Label>
        <Select
          value={source}
          onValueChange={(value) => navigate({ source: value === 'all' ? null : String(value) })}
        >
          <SelectTrigger id="visitor-source" className="w-44">
            <SelectValue>{SOURCE_FILTERS[source]}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(SOURCE_FILTERS) as (keyof typeof SOURCE_FILTERS)[]).map(
              (value) => (
                <SelectItem key={value} value={value}>
                  {SOURCE_FILTERS[value]}
                </SelectItem>
              )
            )}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}

import type { LapsedMember } from '@/lib/db/lapsed-members'
import { DEFAULT_PAGE_SIZE } from '@/lib/pagination'
import { normaliseMsisdn } from '@/lib/phone/format'

/**
 * How the expired members report is sliced. Shared by the screen and its CSV,
 * so the file always holds the people the screen lists.
 */

export const EXPIRED_BANDS = [
  { key: 'all', label: 'All expired', from: null, to: null },
  { key: '1-30', label: '1-30 days', from: 1, to: 30 },
  { key: '31-60', label: '31-60 days', from: 31, to: 60 },
  { key: '61-90', label: '61-90 days', from: 61, to: 90 },
  { key: '91', label: 'Over 90 days', from: 91, to: null },
  { key: 'left', label: 'Left', from: null, to: null },
] as const

export type ExpiredBand = (typeof EXPIRED_BANDS)[number]['key']

/** The longest "days since the plan ended" anyone can ask for, here and in the composer. */
export const EXPIRED_DAYS_MAX = 3650

type SearchParams = Record<string, string | string[] | undefined>

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

/** A whole number of 1 or more, capped at `max`; anything else is null. */
function wholeNumber(value: string | string[] | undefined, max: number) {
  const text = first(value)?.trim() ?? ''
  if (!/^\d+$/.test(text)) return null
  const number = Number(text)
  return number >= 1 ? Math.min(number, max) : null
}

export type ExpiredQuery = {
  /** Null while a typed day range is in use. */
  band: ExpiredBand | null
  from: number | null
  to: number | null
  q: string
  page: number
  pageSize: number
}

/**
 * Each field falls back on its own: one bad value in a hand-edited URL should
 * not throw the other filters away. Plain code rather than zod, because the
 * composer's client bundle imports from this file.
 */
export function parseExpiredQuery(params: SearchParams): ExpiredQuery {
  const rest = {
    q: first(params.q)?.trim().slice(0, 120) ?? '',
    page: wholeNumber(params.page, 100_000) ?? 1,
    pageSize: wholeNumber(params.pageSize, 100) ?? DEFAULT_PAGE_SIZE,
  }

  // A typed range wins over the band, and typed backwards it still means the
  // same days.
  let from = wholeNumber(params.from, EXPIRED_DAYS_MAX)
  let to = wholeNumber(params.to, EXPIRED_DAYS_MAX)
  if (from !== null || to !== null) {
    if (from !== null && to !== null && from > to) [from, to] = [to, from]
    return { ...rest, band: null, from: from ?? 1, to }
  }

  const wanted = first(params.band)
  const band = EXPIRED_BANDS.find((option) => option.key === wanted) ?? EXPIRED_BANDS[0]
  return { ...rest, band: band.key, from: band.from, to: band.to }
}

/** The people in a band or day range, before the search box. */
export function rowsInRange(
  rows: LapsedMember[],
  { band, from, to }: Pick<ExpiredQuery, 'band' | 'from' | 'to'>
) {
  if (band === 'left') return rows.filter((row) => row.status === 'left')
  return rows.filter((row) => {
    if (row.status !== 'expired') return false
    if (from === null && to === null) return true
    // No end date never matches a range -- the same rule the announcement
    // audience applies in the database.
    const days = row.days_since_end
    return days !== null && days >= (from ?? 1) && (to === null || days <= to)
  })
}

export function searchRows(rows: LapsedMember[], q: string) {
  const term = q.toLowerCase()
  if (!term) return rows
  // Only a term made of phone characters is matched on digits, so "Ram 2"
  // does not match every number with a 2 in it.
  const digits = /^[\d\s+()-]+$/.test(term) ? term.replace(/\D/g, '') : ''
  return rows.filter(
    (row) =>
      row.full_name.toLowerCase().includes(term) ||
      row.member_code.toLowerCase().includes(term) ||
      (digits !== '' && row.phone.replace(/\D/g, '').includes(digits))
  )
}

/**
 * Who an SMS offer to these people would reach, counted as the composer counts:
 * opt-outs are left out first, then numbers that are not a Nepali mobile.
 */
export function offerReach(rows: LapsedMember[]) {
  const willing = rows.filter((row) => !row.opted_out)
  const reachable = willing.filter((row) => normaliseMsisdn(row.phone) !== null).length
  return {
    reachable,
    optedOut: rows.length - willing.length,
    noMobile: willing.length - reachable,
  }
}

/**
 * The composer, filled in with these people. It takes day ranges, not names, so
 * the search box is not part of it.
 */
export function offerHref(
  { from, to }: Pick<ExpiredQuery, 'from' | 'to'>,
  branchId: string | null
) {
  const params = new URLSearchParams({ audience: 'members', status: 'expired' })
  if (from !== null) params.set('expiredFrom', String(from))
  if (to !== null) params.set('expiredTo', String(to))
  if (from === 31 && to === 60) params.set('template', 'comeback-500')
  else if (from !== null && from >= 61) params.set('template', 'comeback-1000')
  if (branchId) params.set('branch', branchId)
  return `/announcements/new?${params.toString()}`
}

/** "42 days ago", or what stands in for it. */
export function endedLabel(row: Pick<LapsedMember, 'days_since_end' | 'status'>) {
  const days = row.days_since_end
  if (days === null) return null
  // The dates still run: somebody who left early, or a session pack used up.
  if (days < 0) return row.status === 'left' ? 'Left before it ended' : 'Out of sessions'
  if (days === 0) return 'Today'
  return days === 1 ? 'Yesterday' : `${days} days ago`
}

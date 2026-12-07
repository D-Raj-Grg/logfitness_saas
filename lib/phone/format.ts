/**
 * Phone numbers as the Phone page shows them. Stored numbers are already
 * normalised by the database (`normalise_msisdn`: 98XXXXXXXX); anything else
 * (a short code, an operator's sender name) is shown as it came.
 */

import { DEFAULT_TIMEZONE, formatTime } from '@/lib/format'

const NEPALI_MOBILE = /^9\d{9}$/

export function isNepaliMobile(value: string | null | undefined): value is string {
  return !!value && NEPALI_MOBILE.test(value)
}

/**
 * A Nepali mobile as ten digits starting 9, or null -- the TypeScript twin of
 * `public.normalise_msisdn`: every non-digit goes, then 00977 (or 977, when
 * more than ten digits remain) is stripped. Numbers are typed by hand, so this
 * is how "98123 45678", "+977 9812345678" and "9812345678" come out equal.
 */
export function normaliseMsisdn(value: string | null | undefined): string | null {
  if (!value) return null
  let digits = value.replace(/[^0-9]/g, '')
  if (digits.startsWith('00977')) digits = digits.slice(5)
  else if (digits.startsWith('977') && digits.length > 10) digits = digits.slice(3)
  return NEPALI_MOBILE.test(digits) ? digits : null
}

/** 9841234567 → 9841-234-567. */
export function formatMsisdn(value: string | null | undefined) {
  if (!value) return 'Unknown number'
  if (!isNepaliMobile(value)) return value
  return `${value.slice(0, 4)}-${value.slice(4, 7)}-${value.slice(7)}`
}

/** 9841234567 → 9841-XXX-567: enough to recognise in a toast over someone's shoulder. */
export function maskMsisdn(value: string | null | undefined) {
  if (!value) return 'an unknown number'
  if (!isNepaliMobile(value)) return value
  return `${value.slice(0, 4)}-XXX-${value.slice(7)}`
}

/** A dialable link: Nepali mobiles get the +977 prefix so a laptop's phone app dials it right. */
export function telHref(value: string) {
  return isNepaliMobile(value) ? `tel:+977${value}` : `tel:${value}`
}

/** Two letters for the avatar; a number gets a hash. */
export function nameInitials(name: string | null | undefined) {
  const words = (name ?? '').trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '#'
  const first = words[0][0] ?? ''
  const last = words.length > 1 ? (words[words.length - 1][0] ?? '') : ''
  return (first + last).toUpperCase()
}

export function phoneThreadHref(msisdn: string) {
  return `/phone?n=${encodeURIComponent(msisdn)}`
}

const dayKey = (value: string | Date, timeZone: string) =>
  new Date(value).toLocaleDateString('en-CA', { timeZone })

/** The calendar day a message belongs to at the gym, for the thread's date separators. */
export function phoneDayKey(value: string | Date, timeZone: string = DEFAULT_TIMEZONE) {
  return dayKey(value, timeZone)
}

/** "Today", "Yesterday", or "Fri, 04 Dec 2026". */
export function phoneDayLabel(
  value: string | Date,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE
) {
  const key = dayKey(value, timeZone)
  if (key === dayKey(now, timeZone)) return 'Today'
  if (key === dayKey(new Date(now.getTime() - 86_400_000), timeZone)) return 'Yesterday'
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone,
  }).format(new Date(value))
}

/** The conversation list's time: 14:05 today, "Yesterday", a weekday this week, else "04 Dec". */
export function phoneListTime(
  value: string | Date,
  now: Date = new Date(),
  timeZone: string = DEFAULT_TIMEZONE
) {
  const date = new Date(value)
  const key = dayKey(date, timeZone)
  if (key === dayKey(now, timeZone)) return formatTime(date, timeZone)
  if (key === dayKey(new Date(now.getTime() - 86_400_000), timeZone)) return 'Yesterday'
  if (now.getTime() - date.getTime() < 6 * 86_400_000) {
    return new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone }).format(date)
  }
  return new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', timeZone }).format(date)
}

/** A call's length from its ring times: "12 s", "1 min 5 s". Null when it never ended. */
export function callDuration(startedAt: string, endedAt: string | null) {
  if (!endedAt) return null
  const seconds = Math.max(0, Math.round((Date.parse(endedAt) - Date.parse(startedAt)) / 1000))
  if (seconds < 60) return `${seconds} s`
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return rest ? `${minutes} min ${rest} s` : `${minutes} min`
}

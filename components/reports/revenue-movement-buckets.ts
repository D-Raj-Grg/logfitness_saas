import type { ReportPeriod } from '@/lib/db/reports'
import { addDays, daysBetween, formatDate } from '@/lib/format'

/**
 * Bucketing for the revenue and movement plots. The table and the CSV keep the
 * grouping that was asked for; only the plot is rolled up, because ninety daily
 * bars are noise.
 */
const RANK: Record<ReportPeriod, number> = { day: 0, week: 1, month: 2 }

export function spanDays(from: string, to: string) {
  return daysBetween(from, to) + 1
}

/** The coarser of what was asked for and what the range can legibly show. */
export function chartGrouping(
  asked: ReportPeriod,
  from: string,
  to: string,
  /** Longest range still drawn day by day. */
  maxDaily: number
): ReportPeriod {
  const days = spanDays(from, to)
  const fits: ReportPeriod = days > 200 ? 'month' : days > maxDaily ? 'week' : 'day'
  return RANK[asked] > RANK[fits] ? asked : fits
}

/** Same bucket start as report_period() in SQL: ISO Monday, or the 1st. */
export function bucketOf(date: string, group: ReportPeriod) {
  if (group === 'month') return `${date.slice(0, 7)}-01`
  if (group === 'week') {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
    return addDays(date, -((weekday + 6) % 7))
  }
  return date
}

/** Every bucket in the range, so a quiet one shows as zero rather than vanishing. */
export function bucketsBetween(from: string, to: string, group: ReportPeriod) {
  const buckets: string[] = []
  for (let day = from; day <= to; day = addDays(day, 1)) {
    const bucket = bucketOf(day, group)
    if (buckets[buckets.length - 1] !== bucket) buckets.push(bucket)
  }
  return buckets
}

export function bucketTick(value: string, group: ReportPeriod) {
  const text = formatDate(value)
  return group === 'month' ? `${text.slice(3, 6)} ${text.slice(-2)}` : text.slice(0, 6)
}

export function bucketTitle(value: string, group: ReportPeriod) {
  if (group === 'month') return formatDate(value).slice(3)
  return group === 'week' ? `Week of ${formatDate(value)}` : formatDate(value)
}

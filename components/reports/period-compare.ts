import type { ComparePoint } from '@/components/reports/period-compare-chart'
import { addDays } from '@/lib/format'

/**
 * Longest stretch drawn as a day-by-day comparison. Past this the daily rows
 * the previous-period query returns start to brush the API's row cap (it is
 * one row per day x branch x method), and a quarter is already the longest
 * stretch anyone compares by eye.
 */
export const MAX_COMPARE_DAYS = 92

/**
 * Two running totals aligned by day index: day 1 of this period over day 1 of
 * the equally long stretch just before it. `days` is how many days of this
 * period have happened, so a range ending in the future does not draw flat
 * days still to come.
 */
export function buildComparison({
  from,
  days,
  current,
  previous,
}: {
  from: string
  days: number
  /** Value per ISO date, this period. Missing dates are zero. */
  current: Map<string, number>
  /** Value per ISO date, the previous period. */
  previous: Map<string, number>
}) {
  const previousFrom = addDays(from, -days)
  const points: ComparePoint[] = []
  let runCurrent = 0
  let runPrevious = 0

  for (let index = 0; index < days; index += 1) {
    const currentDate = addDays(from, index)
    const previousDate = addDays(previousFrom, index)
    runCurrent += current.get(currentDate) ?? 0
    runPrevious += previous.get(previousDate) ?? 0
    points.push({
      day: String(index + 1),
      current: runCurrent,
      previous: runPrevious,
      currentDate,
      previousDate,
    })
  }

  return {
    points,
    currentTotal: runCurrent,
    previousTotal: runPrevious,
    hasPrevious: [...previous.values()].some((value) => value !== 0),
  }
}

/** Sums rows into a value per date. */
export function sumByDate<T>(rows: T[], date: (row: T) => string, value: (row: T) => number) {
  const totals = new Map<string, number>()
  for (const row of rows) totals.set(date(row), (totals.get(date(row)) ?? 0) + value(row))
  return totals
}

/**
 * The line under the chart's title, in the dashboard card's voice:
 * "Rs 1,20,000 so far, up 29% on the 30 days before."
 */
export function compareSummary({
  currentText,
  previousText,
  currentTotal,
  previousTotal,
  hasPrevious,
  days,
}: {
  currentText: string
  previousText: string
  currentTotal: number
  previousTotal: number
  hasPrevious: boolean
  days: number
}) {
  const before = days === 1 ? 'the day before' : `the ${days} days before`
  if (!hasPrevious) return `${currentText}. Nothing recorded in ${before} to compare.`
  // A percentage of nothing (or of a net refund) means nothing.
  if (previousTotal <= 0) return `${currentText}, against ${previousText} in ${before}.`
  const percent = Math.round(((currentTotal - previousTotal) / previousTotal) * 100)
  if (percent === 0) return `${currentText}, level with ${before} (${previousText}).`
  return `${currentText}, ${percent > 0 ? 'up' : 'down'} ${Math.abs(percent)}% on ${before} (${previousText}).`
}

/**
 * The dashboard's month to date: running totals by day of the month, this
 * month against last. Rows come from the dashboard_today RPC, already summed;
 * `current` is null past today and `previous` is null past the end of a
 * shorter last month, so this month stops at today while last month runs out.
 */
export function monthToDate(
  month: { day: number; this_paisa: number | null; last_paisa: number | null }[],
  today: string
) {
  const day = Number(today.slice(8, 10))
  const points: ComparePoint[] = month.map((point) => ({
    day: String(point.day),
    current: point.this_paisa,
    previous: point.last_paisa,
    currentDate: null,
    previousDate: null,
  }))

  // A shorter last month has no such day, so its final total stands in.
  const previous = month.findLast((point) => point.day <= day && point.last_paisa !== null)
  const hasPrevious = month.some((point) => point.last_paisa)

  return {
    points,
    currentTotal: month.find((point) => point.day === day)?.this_paisa ?? 0,
    previousTotal: previous?.last_paisa ?? 0,
    sameDay: previous?.day === day,
    hasPrevious,
    empty: !hasPrevious && !month.some((point) => point.this_paisa),
  }
}

/**
 * The card's line under the title:
 * "NPR 1,48,950 so far, up 29% on the same day last month."
 */
export function monthToDateSummary({
  currentText,
  previousText,
  currentTotal,
  previousTotal,
  sameDay,
  hasPrevious,
}: {
  currentText: string
  previousText: string
} & Pick<ReturnType<typeof monthToDate>, 'currentTotal' | 'previousTotal' | 'sameDay' | 'hasPrevious'>) {
  if (!hasPrevious) return `${currentText}. No money recorded last month to compare.`
  const when = sameDay ? 'the same day last month' : 'the whole of last month'
  // A percentage of nothing (or of a net refund) means nothing.
  if (previousTotal <= 0) return `${currentText}, against ${previousText} by ${when}.`
  const percent = Math.round(((currentTotal - previousTotal) / previousTotal) * 100)
  if (percent === 0) return `${currentText}, level with ${when}.`
  return `${currentText}, ${percent > 0 ? 'up' : 'down'} ${Math.abs(percent)}% on ${when}.`
}

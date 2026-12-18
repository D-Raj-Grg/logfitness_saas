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

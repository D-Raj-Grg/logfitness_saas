import type { ReportPeriod } from '@/lib/db/reports'
import { todayInTimezone } from '@/lib/format'

export type PeriodPreset = 'today' | '7d' | '30d' | 'month' | 'custom'

export type ResolvedPeriod = {
  from: string
  to: string
  groupBy: ReportPeriod
  preset: PeriodPreset
}

export const PERIOD_LABELS: Record<PeriodPreset, string> = {
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  month: 'This month',
  custom: 'Custom range',
}

export const GROUP_LABELS: Record<ReportPeriod, string> = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/

function iso(date: Date): string {
  return date.toISOString().slice(0, 10)
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

/**
 * True only for a date that actually exists on the calendar, not merely a
 * string shaped like one. `2026-13-01` and `2026-02-30` match ISO_DATE but
 * are not real dates -- JS silently rolls them over into a neighbouring
 * month, so the only reliable check is to parse and see whether the parsed
 * value round-trips back to the same year/month/day. This value goes
 * straight into a Postgres `date` parameter, which throws (an uncaught 500)
 * rather than rolling over, so it must be rejected here first.
 */
function isValidIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false

  const [year, month, day] = value.split('-').map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))

  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  )
}

/**
 * Reads the period out of the URL. Defaults to the last 30 days grouped by day
 * -- long enough to see a shape, short enough to read.
 *
 * The dates here only PROPOSE a range. Which business day a payment or a visit
 * belongs to is still decided in SQL by org_today(), per org, in the gym's own
 * timezone -- this never second-guesses that.
 */
export function resolvePeriod(
  searchParams: Record<string, string | string[] | undefined>
): ResolvedPeriod {
  // The gym's calendar day: UTC is still on yesterday until 05:45 in Nepal.
  const todayIso = todayInTimezone()
  const today = new Date(`${todayIso}T00:00:00Z`)

  const rawPreset = first(searchParams.period)
  const preset: PeriodPreset =
    rawPreset === 'today' || rawPreset === '7d' || rawPreset === 'month' || rawPreset === 'custom'
      ? rawPreset
      : rawPreset === '30d'
        ? '30d'
        : first(searchParams.from) || first(searchParams.to)
          ? 'custom'
          : '30d'

  const back = (days: number) => iso(new Date(today.getTime() - days * 86_400_000))

  let from: string
  let to = todayIso

  if (preset === 'custom') {
    const rawFrom = first(searchParams.from)
    const rawTo = first(searchParams.to)
    from = rawFrom && isValidIsoDate(rawFrom) ? rawFrom : back(30)
    to = rawTo && isValidIsoDate(rawTo) ? rawTo : todayIso
  } else if (preset === 'today') {
    from = todayIso
  } else if (preset === '7d') {
    from = back(6)
  } else if (preset === 'month') {
    from = `${todayIso.slice(0, 8)}01`
  } else {
    from = back(29)
  }

  // A backwards range is a typo, not a question. Swap it rather than returning
  // an empty report the reader will read as "no takings".
  if (from > to) [from, to] = [to, from]

  const rawGroup = first(searchParams.group)
  const groupBy: ReportPeriod =
    rawGroup === 'week' || rawGroup === 'month' || rawGroup === 'day' ? rawGroup : 'day'

  return { from, to, groupBy, preset }
}

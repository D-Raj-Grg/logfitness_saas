import { StatTile } from '@/components/app/stat-tile'
import { BarList } from '@/components/reports/bar-list'
import { VisitHeatmap } from '@/components/reports/visit-heatmap'
import type { visitsInPeriod } from '@/lib/db/attendance-visits'
import { addDays, DEFAULT_TIMEZONE, formatDate, todayInTimezone } from '@/lib/format'

type Visit = Awaited<ReturnType<typeof visitsInPeriod>>[number]

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** The hour on the gym's clock, not the server's. */
const gymHour = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  hourCycle: 'h23',
  timeZone: DEFAULT_TIMEZONE,
})

/** attended_on is already the gym's calendar day, so read its weekday as UTC. */
const weekday = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`).getUTCDay()

function summarise(visits: Visit[], from: string, to: string) {
  const members = new Set<string>()
  const byDate = new Map<string, number>()
  const byWeekday = Array<number>(7).fill(0)
  const cells = new Map<string, { dow: number; hour: number; visits: number }>()

  for (const visit of visits) {
    members.add(visit.member_id)
    byDate.set(visit.attended_on, (byDate.get(visit.attended_on) ?? 0) + 1)

    const dow = weekday(visit.attended_on)
    byWeekday[dow] += 1

    const hour = Number(gymHour.format(new Date(visit.checked_in_at)))
    const key = `${dow}:${hour}`
    const cell = cells.get(key)
    if (cell) cell.visits += 1
    else cells.set(key, { dow, hour, visits: 1 })
  }

  // How many of each weekday the period has had so far: a day still to come is
  // not a quiet day.
  const today = todayInTimezone()
  const last = to < today ? to : today
  const occurrences = Array<number>(7).fill(0)
  let days = 0
  for (let day = from; day <= last; day = addDays(day, 1)) {
    occurrences[weekday(day)] += 1
    days += 1
  }

  const busiest = [...byDate].reduce<[string, number] | null>(
    (best, entry) => (!best || entry[1] > best[1] ? entry : best),
    null
  )

  return {
    total: visits.length,
    members: members.size,
    openDays: byDate.size,
    days,
    busiest,
    byWeekday,
    occurrences,
    cells: [...cells.values()],
  }
}

export function AttendanceInsights({
  visits,
  from,
  to,
}: {
  visits: Visit[]
  from: string
  to: string
}) {
  const summary = summarise(visits, from, to)
  const decimal = (value: number) => value.toFixed(1).replace(/\.0$/, '')

  // Under a week there is at most one of each weekday, so an "average" would
  // only be the table below drawn again.
  const weekdayBars =
    summary.days >= 7
      ? WEEKDAYS.map((label, dow) => {
          const average = summary.occurrences[dow]
            ? summary.byWeekday[dow] / summary.occurrences[dow]
            : 0
          return { label, value: average, display: decimal(average) }
        })
      : null

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 print:grid-cols-4">
        <StatTile label="Visits" value={String(summary.total)} hint="check-ins in this period" />
        <StatTile
          label="Members who came"
          value={String(summary.members)}
          hint={`${decimal(summary.total / Math.max(summary.members, 1))} visits each on average`}
        />
        <StatTile
          label="Visits a day"
          value={decimal(summary.total / Math.max(summary.openDays, 1))}
          hint={`over the ${summary.openDays} of ${summary.days} days with check-ins`}
        />
        <StatTile
          label="Busiest day"
          value={summary.busiest ? formatDate(summary.busiest[0]) : '--'}
          hint={summary.busiest ? `${summary.busiest[1]} check-ins` : undefined}
        />
      </div>

      <div className="grid items-start gap-6 xl:grid-cols-[2fr_1fr]">
        <section className="flex min-w-0 break-inside-avoid flex-col gap-2">
          <h2 className="text-base font-semibold">When members come</h2>
          <VisitHeatmap cells={summary.cells} />
        </section>

        {weekdayBars ? (
          <section className="flex break-inside-avoid flex-col gap-2">
            <h2 className="text-base font-semibold">Average visits by weekday</h2>
            <BarList items={weekdayBars} />
            <p className="text-xs text-muted-foreground">
              Averaged over every such day in the period, closed days included.
            </p>
          </section>
        ) : null}
      </div>
    </>
  )
}

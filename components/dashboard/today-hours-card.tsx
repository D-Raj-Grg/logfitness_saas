import { ChartCard, ChartEmpty } from '@/components/dashboard/chart-card'
import { TodayHoursChart } from '@/components/dashboard/today-charts-lazy'
import type { DashboardToday } from '@/lib/db/dashboard-today'

function hourLabel(hour: number) {
  return `${hour % 12 || 12}${hour < 12 ? 'am' : 'pm'}`
}

/** From the first hour with anything in it to the last, with no gaps between. */
function pointsOf(hours: DashboardToday['hours']) {
  const busy = hours.filter((row) => row.today || row.usual).map((row) => row.hour)
  if (busy.length === 0) return []

  const first = Math.min(...busy)
  const byHour = new Map(hours.map((row) => [row.hour, row]))

  return Array.from({ length: Math.max(...busy) - first + 1 }, (_, index) => {
    const row = byHour.get(first + index)
    return {
      label: hourLabel(first + index),
      today: row?.today ?? 0,
      usual: row?.usual ?? 0,
    }
  })
}

export function TodayHoursCard({ data }: { data: DashboardToday }) {
  // `today` is a plain date, so it is read in UTC to keep the same day.
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(data.today)
  )
  const compare = data.usual_day !== null
  const points = pointsOf(data.hours)
  const count = `${data.check_ins} check-in${data.check_ins === 1 ? '' : 's'} so far this ${weekday}.`

  return (
    <ChartCard
      title="Check-ins by hour"
      description={
        compare
          ? `${count} A usual ${weekday} has ${data.usual_by_now ?? 0} by now.`
          : `${count} No earlier ${weekday} to compare yet.`
      }
      href="/reports/attendance"
      linkLabel="Attendance report"
    >
      {points.length === 0 ? (
        <ChartEmpty>
          {compare ? 'No check-ins to show yet.' : `No check-in history for a ${weekday} yet.`}
        </ChartEmpty>
      ) : (
        <TodayHoursChart points={points} weekday={weekday} compare={compare} />
      )}
    </ChartCard>
  )
}

import { ChartCard, ChartEmpty } from '@/components/dashboard/chart-card'
import { MonthMoneyChart } from '@/components/dashboard/today-charts-lazy'
import type { DashboardToday } from '@/lib/db/dashboard-today'
import { formatMoney } from '@/lib/format'

/** One line comparing this month with last month on the same day of the month. */
function summaryOf({ today, month }: DashboardToday, compare: boolean) {
  const day = Number(today.slice(8, 10))
  const current = month.find((point) => point.day === day)?.this_paisa ?? 0
  const soFar = `${formatMoney(current)} so far`

  if (!compare) return `${soFar}. No money recorded last month to compare.`

  // A shorter last month has no such day, so its final total stands in.
  const previous = month.findLast((point) => point.day <= day && point.last_paisa !== null)
  const last = previous?.last_paisa ?? 0
  const when = previous?.day === day ? 'the same day last month' : 'the whole of last month'

  // A percentage of nothing (or of a net refund) means nothing.
  if (last <= 0) return `${soFar}, against ${formatMoney(last)} by ${when}.`

  const percent = Math.round(((current - last) / last) * 100)
  if (percent === 0) return `${soFar}, level with ${when}.`

  return `${soFar}, ${percent > 0 ? 'up' : 'down'} ${Math.abs(percent)}% on ${when}.`
}

export function MonthMoneyCard({ data }: { data: DashboardToday }) {
  const compare = data.month.some((point) => point.last_paisa)
  const empty = !compare && !data.month.some((point) => point.this_paisa)

  return (
    <ChartCard
      title="Money this month"
      description={empty ? 'Running total against last month' : summaryOf(data, compare)}
      href="/reports/revenue"
      linkLabel="Revenue report"
    >
      {empty ? (
        <ChartEmpty>No money recorded this month or last month.</ChartEmpty>
      ) : (
        <MonthMoneyChart
          points={data.month.map((point) => ({ ...point, day: String(point.day) }))}
          compare={compare}
        />
      )}
    </ChartCard>
  )
}

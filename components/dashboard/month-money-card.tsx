import { ChartCard, ChartEmpty } from '@/components/dashboard/chart-card'
import { MonthCompareChart } from '@/components/dashboard/today-charts-lazy'
import { monthToDate, monthToDateSummary } from '@/components/reports/period-compare'
import type { DashboardToday } from '@/lib/db/dashboard-today'
import { formatMoney } from '@/lib/format'

export function MonthMoneyCard({ data }: { data: DashboardToday }) {
  const month = monthToDate(data.month, data.today)

  return (
    <ChartCard
      title="Money this month"
      description={
        month.empty
          ? 'Running total against last month'
          : monthToDateSummary({
              ...month,
              currentText: `${formatMoney(month.currentTotal)} so far`,
              previousText: formatMoney(month.previousTotal),
            })
      }
      href="/reports/revenue"
      linkLabel="Revenue report"
    >
      {month.empty ? (
        <ChartEmpty>No money recorded this month or last month.</ChartEmpty>
      ) : (
        <MonthCompareChart
          points={month.points}
          unit="money"
          currentLabel="This month"
          previousLabel="Last month"
          showPrevious={month.hasPrevious}
          compact
        />
      )}
    </ChartCard>
  )
}

import { StatTile } from '@/components/app/stat-tile'
import { BarList } from '@/components/reports/bar-list'
import {
  bucketOf,
  bucketsBetween,
  chartGrouping,
  spanDays,
} from '@/components/reports/revenue-movement-buckets'
import { PeriodCompareChart } from '@/components/reports/period-compare-chart-lazy'
import type { ComparePoint } from '@/components/reports/period-compare-chart'
import { ReportPanel, TILE_GRID } from '@/components/reports/revenue-movement-plans-layout'
import { RevenueNetChart } from '@/components/reports/revenue-net-chart-lazy'
import type { revenueReport } from '@/lib/db/reports'
import { formatMoney } from '@/lib/format'
import type { ResolvedPeriod } from '@/lib/reports/period'

type Row = Awaited<ReturnType<typeof revenueReport>>[number]

function netBy(rows: Row[], key: (row: Row) => string) {
  const totals = new Map<string, number>()
  for (const row of rows) totals.set(key(row), (totals.get(key(row)) ?? 0) + row.net_paisa)
  return Array.from(totals, ([label, value]) => ({ label, value })).sort(
    (a, b) => b.value - a.value
  )
}

function capitalise(value: string) {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

export function RevenueSummary({
  rows,
  previousNet,
  period,
  runningTotal,
}: {
  rows: Row[]
  /** Net for the equally long stretch just before this one. */
  previousNet: number
  period: ResolvedPeriod
  /** Running net against the previous period, by day; null when the range is too short or long. */
  runningTotal?: { points: ComparePoint[]; days: number; description: string } | null
}) {
  const days = spanDays(period.from, period.to)
  const net = rows.reduce((sum, row) => sum + row.net_paisa, 0)
  const refunds = rows.reduce((sum, row) => sum + row.refunds_paisa, 0)
  const reversals = rows.reduce((sum, row) => sum + row.reversals_paisa, 0)
  const txns = rows.reduce((sum, row) => sum + row.txn_count, 0)

  const before = days === 1 ? 'the day before' : `the ${days} days before`
  const change = previousNet > 0 ? Math.round(((net - previousNet) / previousNet) * 100) : null
  const comparison =
    change === null
      ? `Nothing to compare in ${before}`
      : change === 0
        ? `Level with ${before}`
        : `${change > 0 ? 'Up' : 'Down'} ${Math.abs(change)}% on ${before}`

  const withShare = (items: { label: string; value: number }[]) =>
    items.map((item) => ({
      ...item,
      display: formatMoney(item.value),
      hint: net > 0 && item.value > 0 ? `${Math.round((100 * item.value) / net)}%` : undefined,
    }))

  const methods = withShare(netBy(rows, (row) => capitalise(row.method)))
  const branches = withShare(netBy(rows, (row) => row.branch_name))

  const group = chartGrouping(period.groupBy, period.from, period.to, 45)
  const byBucket = new Map<string, number>()
  for (const row of rows) {
    const bucket = bucketOf(row.period, group)
    byBucket.set(bucket, (byBucket.get(bucket) ?? 0) + row.net_paisa)
  }
  const points = bucketsBetween(period.from, period.to, group).map((bucket) => ({
    period: bucket,
    net_paisa: byBucket.get(bucket) ?? 0,
  }))

  return (
    <>
      <div className={TILE_GRID}>
        <StatTile label="Net collected" value={formatMoney(net)} hint={comparison} />
        <StatTile
          label="Average per day"
          value={formatMoney(Math.round(net / days / 100) * 100)}
          hint={`${txns} transaction${txns === 1 ? '' : 's'} over ${days} day${days === 1 ? '' : 's'}`}
        />
        <StatTile
          label="Refunds and reversals"
          value={formatMoney(refunds + reversals)}
          hint={`Refunds ${formatMoney(refunds)}, reversals ${formatMoney(reversals)}`}
        />
        <StatTile
          label="Top payment method"
          value={methods[0] && methods[0].value > 0 ? methods[0].label : '—'}
          hint={methods[0]?.hint ? `${methods[0].hint} of net` : undefined}
        />
      </div>

      {runningTotal ? (
        <ReportPanel title="Running net against the period before" description={runningTotal.description}>
          <PeriodCompareChart
            points={runningTotal.points}
            unit="money"
            currentLabel="This period"
            previousLabel={`Previous ${runningTotal.days} days`}
          />
        </ReportPanel>
      ) : null}

      <ReportPanel
        title={`Net collected by ${group}`}
        description={
          group === 'day'
            ? 'After refunds and reversals.'
            : `After refunds and reversals. The first and last ${group} may be partial.`
        }
      >
        <RevenueNetChart points={points} group={group} />
      </ReportPanel>

      <div className={branches.length > 1 ? 'grid gap-3 lg:grid-cols-2' : 'grid gap-3'}>
        <ReportPanel title="How members paid" description="Net by payment method.">
          <BarList items={methods} />
        </ReportPanel>
        {branches.length > 1 ? (
          <ReportPanel title="Branches" description="Net by branch.">
            <BarList items={branches} />
          </ReportPanel>
        ) : null}
      </div>
    </>
  )
}

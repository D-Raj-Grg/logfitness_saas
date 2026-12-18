import { Suspense } from 'react'

import { CsvLink } from '@/components/reports/csv-link'
import { PeriodPicker } from '@/components/reports/period-picker'
import {
  buildComparison,
  compareSummary,
  MAX_COMPARE_DAYS,
  sumByDate,
} from '@/components/reports/period-compare'
import { spanDays } from '@/components/reports/revenue-movement-buckets'
import { ReportBodySkeleton } from '@/components/reports/revenue-movement-plans-layout'
import { RevenueSummary } from '@/components/reports/revenue-summary'
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { requirePermission } from '@/lib/auth'
import { revenueReport } from '@/lib/db/reports'
import { addDays, formatDate, formatMoney, todayInTimezone } from '@/lib/format'
import { resolvePeriod, type ResolvedPeriod } from '@/lib/reports/period'
import { resolveBranchScope } from '@/lib/scope'

/**
 * The report itself. Reading it here rather than in the page body keeps the
 * heading, the CSV link and the period picker in the static shell: a wide date
 * range can take seconds, and the controls that would let someone narrow it
 * should not be hostage to the query they are trying to change.
 */
async function RevenueBody({
  branchIds,
  period,
  label,
}: {
  branchIds: string[] | null
  period: ResolvedPeriod
  label: string
}) {
  // A "to" date in the future must not add empty days to the average or the
  // comparison.
  const today = todayInTimezone()
  const upTo = period.to > today && period.from <= today ? today : period.to
  const days = spanDays(period.from, upTo)
  // The running-total comparison needs both periods day by day. A one-day
  // range has no shape to compare, a very long one is drawn by the
  // net-by-week/month chart instead, and a range that has not started yet has
  // nothing to set against the last one.
  const compare = days >= 2 && days <= MAX_COMPARE_DAYS && period.from <= today
  const previousFrom = addDays(period.from, -days)
  const previousTo = addDays(period.from, -1)
  const [rows, previousMonthly, previousDaily, currentDaily] = await Promise.all([
    revenueReport({ branchIds, from: period.from, to: period.to, groupBy: period.groupBy }),
    // The same number of days just before, for the comparison on the first
    // tile: by month, a handful of rows whatever the range.
    revenueReport({ branchIds, from: previousFrom, to: previousTo, groupBy: 'month' }),
    // The same days again, by day, for the running-total chart.
    compare
      ? revenueReport({ branchIds, from: previousFrom, to: previousTo, groupBy: 'day' })
      : null,
    // Already in hand when the table is by day; otherwise one more daily read,
    // in parallel with the others.
    compare && period.groupBy !== 'day'
      ? revenueReport({ branchIds, from: period.from, to: upTo, groupBy: 'day' })
      : null,
  ])

  const comparison = compare
    ? (() => {
        const built = buildComparison({
          from: period.from,
          days,
          current: sumByDate(currentDaily ?? rows, (row) => row.period, (row) => row.net_paisa),
          previous: sumByDate(previousDaily ?? [], (row) => row.period, (row) => row.net_paisa),
        })
        return {
          points: built.points,
          days,
          description: compareSummary({
            ...built,
            currentText: `${formatMoney(built.currentTotal)} net so far`,
            previousText: formatMoney(built.previousTotal),
            days,
          }),
        }
      })()
    : null

  const totals = rows.reduce(
    (acc, row) => ({
      gross: acc.gross + row.gross_paisa,
      refunds: acc.refunds + row.refunds_paisa,
      reversals: acc.reversals + row.reversals_paisa,
      net: acc.net + row.net_paisa,
      txns: acc.txns + row.txn_count,
    }),
    { gross: 0, refunds: 0, reversals: 0, net: 0, txns: 0 }
  )

  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
        No revenue for {label} between {formatDate(period.from)} and{' '}
        {formatDate(period.to)}.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-6">
      <RevenueSummary
        rows={rows}
        previousNet={previousMonthly.reduce((sum, row) => sum + row.net_paisa, 0)}
        period={{ ...period, to: upTo }}
        runningTotal={comparison}
      />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Period</TableHead>
            <TableHead>Branch</TableHead>
            <TableHead>Method</TableHead>
            <TableHead className="text-right">Gross</TableHead>
            <TableHead className="text-right">Refunds</TableHead>
            <TableHead className="text-right">Reversals</TableHead>
            <TableHead className="text-right">Net</TableHead>
            <TableHead className="text-right">Transactions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={`${row.period}-${row.branch_id}-${row.method}-${index}`}>
              <TableCell>{formatDate(row.period)}</TableCell>
              <TableCell>{row.branch_name}</TableCell>
              <TableCell className="capitalize">{row.method}</TableCell>
              <TableCell className="text-right tabular-nums">{formatMoney(row.gross_paisa)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatMoney(row.refunds_paisa)}</TableCell>
              <TableCell className="text-right tabular-nums">{formatMoney(row.reversals_paisa)}</TableCell>
              <TableCell className="text-right font-medium tabular-nums">
                {formatMoney(row.net_paisa)}
              </TableCell>
              <TableCell className="text-right tabular-nums">{row.txn_count}</TableCell>
            </TableRow>
          ))}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell colSpan={3}>Total</TableCell>
            <TableCell className="text-right tabular-nums">{formatMoney(totals.gross)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatMoney(totals.refunds)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatMoney(totals.reversals)}</TableCell>
            <TableCell className="text-right tabular-nums">{formatMoney(totals.net)}</TableCell>
            <TableCell className="text-right tabular-nums">{totals.txns}</TableCell>
          </TableRow>
        </TableFooter>
      </Table>
    </div>
  )
}

export default async function RevenueReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const staff = await requirePermission('reports.view')
  const params = await searchParams
  const scope = await resolveBranchScope(params, staff)
  const period = resolvePeriod(params)

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Revenue</h1>
          <p className="text-sm text-muted-foreground print:hidden">
            Gross, refunds, reversals and net, by {period.groupBy}, branch and method, for{' '}
            {scope.label} between {formatDate(period.from)} and {formatDate(period.to)}.
          </p>
        </div>
        <Suspense fallback={null}>
          <CsvLink report="revenue" />
        </Suspense>
      </div>

      <Suspense>
        <PeriodPicker period={period} />
      </Suspense>

      {/* Re-keyed per period and scope so changing either swaps in the skeleton
          instead of leaving the previous range's numbers on screen. */}
      <Suspense
        key={`${period.from}:${period.to}:${period.groupBy}:${scope.label}`}
        fallback={<ReportBodySkeleton charts={3} rows={8} columns={8} />}
      >
        <RevenueBody branchIds={scope.branchIds} period={period} label={scope.label} />
      </Suspense>
    </div>
  )
}

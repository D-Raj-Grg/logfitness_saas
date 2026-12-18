import Link from 'next/link'
import { Suspense } from 'react'

import { ChartSkeleton, TableSkeleton } from '@/components/app/skeletons'
import { AttendanceInsights } from '@/components/reports/attendance-insights'
import { AttendanceTrendChart } from '@/components/reports/attendance-trend-chart-lazy'
import { CsvLink } from '@/components/reports/csv-link'
import { PeriodCompareChart } from '@/components/reports/period-compare-chart-lazy'
import {
  buildComparison,
  compareSummary,
  MAX_COMPARE_DAYS,
  sumByDate,
} from '@/components/reports/period-compare'
import { PeriodPicker } from '@/components/reports/period-picker'
import { ReportPanel } from '@/components/reports/revenue-movement-plans-layout'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { requirePermission } from '@/lib/auth'
import { visitsInPeriod } from '@/lib/db/attendance-visits'
import { attendanceTrend } from '@/lib/db/reports'
import { addDays, daysBetween, formatDate, todayInTimezone } from '@/lib/format'
import { resolvePeriod, type ResolvedPeriod } from '@/lib/reports/period'
import { resolveBranchScope } from '@/lib/scope'

/**
 * The list of people behind one row. The row's branch rides along so the list
 * matches the number; a week or month row opens the whole bucket, clipped to
 * the range being viewed so it never lists days outside what was asked for.
 */
function whoCameHref(
  row: { period: string; branch_id: string },
  period: ResolvedPeriod
) {
  let end = row.period
  if (period.groupBy === 'week') end = addDays(row.period, 6)
  if (period.groupBy === 'month') {
    const [year, month] = row.period.split('-').map(Number)
    end = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10)
  }
  const start = row.period < period.from ? period.from : row.period
  const last = end > period.to ? period.to : end
  const query = new URLSearchParams({ on: start, branch: row.branch_id })
  if (last !== start) query.set('to', last)
  return `/check-in/history?${query.toString()}`
}

export default async function AttendanceTrendPage({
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
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Attendance</h1>
          <p className="text-sm text-muted-foreground print:hidden">
            How many members came each {period.groupBy}, for {scope.label}{' '}
            between {formatDate(period.from)} and {formatDate(period.to)}.
          </p>
        </div>
        <Suspense fallback={null}>
          <CsvLink report="attendance" />
        </Suspense>
      </div>

      <Suspense>
        <PeriodPicker period={period} />
      </Suspense>

      {/* Re-keyed per period and scope so a new range swaps in the skeleton
          rather than leaving the previous one's chart on screen. */}
      <Suspense
        key={`${period.from}:${period.to}:${period.groupBy}:${scope.label}`}
        fallback={
          <>
            {compareWindow(period).compare ? <ChartSkeleton /> : null}
            <ChartSkeleton />
            <TableSkeleton rows={8} columns={4} />
          </>
        }
      >
        <AttendanceBody
          branchIds={scope.branchIds}
          period={period}
          label={scope.label}
        />
      </Suspense>
    </div>
  )
}

/**
 * Whether the running-total comparison is drawn, and over how many days.
 * Shared with the loading skeleton so it only holds a place for a panel
 * that will actually appear.
 */
function compareWindow(period: ResolvedPeriod) {
  // Days of the range that have happened: a future "to" must not add flat days.
  const today = todayInTimezone()
  const upTo = period.to > today && period.from <= today ? today : period.to
  const days = daysBetween(period.from, upTo) + 1
  // One day has no shape to compare, a long range is read off the trend chart,
  // and a range that has not started has nothing to set against the last one.
  const compare = days >= 2 && days <= MAX_COMPARE_DAYS && period.from <= today
  return { days, compare }
}

/**
 * The trend query and everything drawn from it. Kept out of the page body so
 * the heading, CSV link and period picker flush immediately -- a wide range is
 * slow, and the control to narrow it should not wait on the result.
 */
async function AttendanceBody({
  branchIds,
  period,
  label,
}: {
  branchIds: string[] | null
  period: ResolvedPeriod
  label: string
}) {
  const range = { branchIds, from: period.from, to: period.to }
  const { days, compare } = compareWindow(period)
  const [rows, visits, previous] = await Promise.all([
    attendanceTrend({ ...range, groupBy: period.groupBy }),
    visitsInPeriod(range),
    // The equally long stretch just before, by day, for the running-total
    // comparison. This period's own days come from the visits above.
    compare
      ? attendanceTrend({
          branchIds,
          from: addDays(period.from, -days),
          to: addDays(period.from, -1),
          groupBy: 'day',
        })
      : null,
  ])

  const comparison =
    compare && previous
      ? buildComparison({
          from: period.from,
          days,
          current: sumByDate(visits, (visit) => visit.attended_on, () => 1),
          previous: sumByDate(previous, (row) => row.period, (row) => row.check_ins),
        })
      : null

  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
        No check-ins for {label} between {formatDate(period.from)} and{' '}
        {formatDate(period.to)}.
      </p>
    )
  }

  return (
    <>
      <AttendanceInsights visits={visits} from={period.from} to={period.to} />

      {comparison ? (
        <ReportPanel
          title="Running visits against the period before"
          description={compareSummary({
            ...comparison,
            currentText: `${comparison.currentTotal.toLocaleString('en-IN')} visit${comparison.currentTotal === 1 ? '' : 's'} so far`,
            previousText: comparison.previousTotal.toLocaleString('en-IN'),
            days,
          })}
        >
          <PeriodCompareChart
            points={comparison.points}
            unit="count"
            currentLabel="This period"
            previousLabel={`Previous ${days} days`}
          />
        </ReportPanel>
      ) : null}

      <section className="flex break-inside-avoid flex-col gap-2">
        <h2 className="text-base font-semibold">Visits over time</h2>
        <AttendanceTrendChart points={rows} />
      </section>

      <p className="text-sm text-muted-foreground print:hidden">
        A {period.groupBy} with no check-ins is not listed. Click a date to see who came.
      </p>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{period.groupBy === 'day' ? 'Date' : 'Starting'}</TableHead>
            <TableHead>Branch</TableHead>
            <TableHead className="text-right">Visits</TableHead>
            <TableHead className="text-right">Different members</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row, index) => (
            <TableRow key={`${row.period}-${row.branch_id}-${index}`}>
              <TableCell>
                <Link
                  href={whoCameHref(row, period)}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {formatDate(row.period)}
                </Link>
              </TableCell>
              <TableCell>{row.branch_name}</TableCell>
              <TableCell className="text-right tabular-nums">{row.check_ins}</TableCell>
              <TableCell className="text-right tabular-nums">{row.distinct_members}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </>
  )
}

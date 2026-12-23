import { NextRequest } from 'next/server'

import { requirePermission } from '@/lib/auth'
import { toCsv } from '@/lib/csv'
import { absentMembers } from '@/lib/db/attendance'
import { lapsedMembers } from '@/lib/db/lapsed-members'
import {
  arrearsReport,
  dailyCollection,
  dailyCollectionDetail,
} from '@/lib/db/payments'
import {
  attendanceTrend,
  membershipMovement,
  planMix,
  revenueReport,
} from '@/lib/db/reports'
import { trainerUtilization } from '@/lib/db/trainer-utilization'
import { formatDateTime, formatMoney, isRealIsoDate, todayInTimezone } from '@/lib/format'
import { parseExpiredQuery, rowsInRange, searchRows } from '@/lib/reports/expired'
import { resolvePeriod, type ResolvedPeriod } from '@/lib/reports/period'
import { resolveBranchScope, type BranchScope } from '@/lib/scope'

type SearchParams = Record<string, string | string[] | undefined>

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value
}

type ReportDefinition = {
  fetch: (ctx: {
    scope: BranchScope
    period: ResolvedPeriod
    searchParams: SearchParams
  }) => Promise<Record<string, unknown>[]>
  columns: { key: string; header: string }[]
}

/**
 * Each fetch mirrors its screen's own query exactly -- same wrappers, same
 * filters -- so the export is the whole report the caller is looking at,
 * never a slice of it. None of these wrappers paginate (no limit/offset
 * anywhere in this map); the three reports whose screens carry an on-page
 * filter (arrears' bucket, absent's band) fetch the unfiltered set from the
 * database first and then apply the same filter the page applies, exactly as
 * the page itself does, so the file matches what is on screen.
 */
/**
 * Reports that take their own `on` (start) and optional `to` (end) rather than
 * resolvePeriod's window.
 */
const DAY_SCOPED_REPORTS = new Set(['collection', 'collection-detail'])

/** The collection window from ?on= and ?to=, start-first, `to` defaulting to `on`. */
function collectionWindow(searchParams: SearchParams) {
  const today = todayInTimezone()
  const rawOn = first(searchParams.on)
  const rawTo = first(searchParams.to)
  let on = isRealIsoDate(rawOn) ? rawOn : today
  let to = isRealIsoDate(rawTo) ? rawTo : on
  if (on > to) [on, to] = [to, on]
  return { on, to }
}

const REPORTS: Record<string, ReportDefinition> = {
  revenue: {
    fetch: async ({ scope, period }) => {
      const rows = await revenueReport({
        branchIds: scope.branchIds,
        from: period.from,
        to: period.to,
        groupBy: period.groupBy,
      })
      return rows.map((row) => ({
        period: row.period,
        branch_name: row.branch_name,
        method: row.method,
        gross: formatMoney(row.gross_paisa),
        refunds: formatMoney(row.refunds_paisa),
        reversals: formatMoney(row.reversals_paisa),
        net: formatMoney(row.net_paisa),
        txn_count: row.txn_count,
      }))
    },
    columns: [
      { key: 'period', header: 'Period' },
      { key: 'branch_name', header: 'Branch' },
      { key: 'method', header: 'Method' },
      { key: 'gross', header: 'Gross' },
      { key: 'refunds', header: 'Refunds' },
      { key: 'reversals', header: 'Reversals' },
      { key: 'net', header: 'Net' },
      { key: 'txn_count', header: 'Transactions' },
    ],
  },

  movement: {
    fetch: async ({ scope, period }) => {
      const rows = await membershipMovement({
        branchIds: scope.branchIds,
        from: period.from,
        to: period.to,
        groupBy: period.groupBy,
      })
      return rows.map((row) => ({
        period: row.period,
        branch_name: row.branch_name,
        new_members: row.new_members,
        renewals: row.renewals,
        expiries: row.expiries,
        churned: row.churned,
      }))
    },
    columns: [
      { key: 'period', header: 'Period' },
      { key: 'branch_name', header: 'Branch' },
      { key: 'new_members', header: 'New' },
      { key: 'renewals', header: 'Renewals' },
      { key: 'expiries', header: 'Expiries' },
      { key: 'churned', header: 'Churned' },
    ],
  },

  attendance: {
    fetch: async ({ scope, period }) => {
      const rows = await attendanceTrend({
        branchIds: scope.branchIds,
        from: period.from,
        to: period.to,
        groupBy: period.groupBy,
      })
      return rows.map((row) => ({
        period: row.period,
        branch_name: row.branch_name,
        check_ins: row.check_ins,
        distinct_members: row.distinct_members,
      }))
    },
    columns: [
      { key: 'period', header: 'Period' },
      { key: 'branch_name', header: 'Branch' },
      { key: 'check_ins', header: 'Check-ins' },
      { key: 'distinct_members', header: 'Distinct members' },
    ],
  },

  trainers: {
    fetch: async ({ scope, period }) => {
      const rows = await trainerUtilization({
        branchIds: scope.branchIds,
        from: period.from,
        to: period.to,
      })
      return rows.map((row) => ({ ...row }))
    },
    columns: [
      { key: 'trainer_name', header: 'Trainer' },
      { key: 'branch_name', header: 'Branch' },
      { key: 'classes_held', header: 'Classes' },
      { key: 'class_hours', header: 'Class hours' },
      { key: 'seats_available', header: 'Seats available' },
      { key: 'seats_filled', header: 'Seats filled' },
      { key: 'fill_pct', header: 'Fill %' },
      { key: 'attended', header: 'Attended' },
      { key: 'no_shows', header: 'No-shows' },
      { key: 'pt_scheduled', header: 'PT scheduled' },
      { key: 'pt_completed', header: 'PT completed' },
      { key: 'pt_hours', header: 'PT hours' },
    ],
  },

  plans: {
    // plan_mix's own share_pct is each row's share of every active
    // membership IN SCOPE, not of its own branch. The screen recomputes each
    // plan's share of its own branch's active memberships; the export mirrors
    // that so the "Share" column matches what is on screen.
    fetch: async ({ scope }) => {
      const rows = await planMix(scope.branchIds)

      const totalsByBranch = new Map<string, number>()
      for (const row of rows) {
        totalsByBranch.set(
          row.branch_id,
          (totalsByBranch.get(row.branch_id) ?? 0) + row.active_memberships
        )
      }

      return rows.map((row) => {
        const total = totalsByBranch.get(row.branch_id) ?? 0
        return {
          branch_name: row.branch_name,
          plan_name: row.plan_name,
          plan_kind: row.plan_kind,
          active_memberships: row.active_memberships,
          revenue: formatMoney(row.revenue_paisa),
          share: total === 0 ? '' : `${((row.active_memberships / total) * 100).toFixed(1)}%`,
        }
      })
    },
    columns: [
      { key: 'branch_name', header: 'Branch' },
      { key: 'plan_name', header: 'Plan' },
      { key: 'plan_kind', header: 'Kind' },
      { key: 'active_memberships', header: 'Active memberships' },
      { key: 'revenue', header: 'Value after discount' },
      { key: 'share', header: 'Share' },
    ],
  },

  collection: {
    fetch: async ({ scope, searchParams }) => {
      const { on, to } = collectionWindow(searchParams)
      const rows = await dailyCollection({ on, to, branchIds: scope.branchIds })
      return rows.map((row) => ({
        // The day the sheet covers. The filename carries it too, but a
        // filename survives exactly one rename, and this file gets renamed.
        on: on === to ? on : `${on} to ${to}`,
        branch_name: row.branch_name,
        staff_name: row.staff_name,
        method: row.method,
        kind: row.kind,
        amount: formatMoney(row.amount_paisa),
        txn_count: row.txn_count,
      }))
    },
    columns: [
      { key: 'on', header: 'Date' },
      { key: 'branch_name', header: 'Branch' },
      { key: 'staff_name', header: 'Collected by' },
      { key: 'method', header: 'Method' },
      { key: 'kind', header: 'Kind' },
      { key: 'amount', header: 'Amount' },
      { key: 'txn_count', header: 'Transactions' },
    ],
  },

  /**
   * The same day, line by line. A different grain deserves its own file --
   * `collection` is the shift's summary, and this is what gets reconciled
   * against a gateway or bank statement, which needs the reference number and
   * the member beside every amount.
   */
  'collection-detail': {
    fetch: async ({ scope, searchParams }) => {
      const { on, to } = collectionWindow(searchParams)
      const rows = await dailyCollectionDetail({ on, to, branchIds: scope.branchIds })
      return rows.map((row) => ({
        on: on === to ? on : `${on} to ${to}`,
        paid_at: formatDateTime(row.paid_at),
        branch_name: row.branch_name,
        staff_name: row.staff_name,
        member_code: row.member_code,
        member_name: row.member_name,
        member_phone: row.member_phone ?? '',
        method: row.method,
        kind: row.kind,
        amount: formatMoney(row.amount_paisa),
        member_due: formatMoney(row.member_due_paisa),
        reference_no: row.reference_no ?? '',
        reason: row.reason ?? '',
        invoice_no: row.invoice_no ?? '',
      }))
    },
    columns: [
      { key: 'on', header: 'Date' },
      { key: 'paid_at', header: 'Time' },
      { key: 'branch_name', header: 'Branch' },
      { key: 'staff_name', header: 'Collected by' },
      { key: 'member_code', header: 'Member code' },
      { key: 'member_name', header: 'Member' },
      { key: 'member_phone', header: 'Phone' },
      { key: 'method', header: 'Method' },
      { key: 'kind', header: 'Kind' },
      { key: 'amount', header: 'Amount' },
      { key: 'member_due', header: 'Member still owes' },
      { key: 'reference_no', header: 'Reference no' },
      { key: 'reason', header: 'Reason' },
      { key: 'invoice_no', header: 'Invoice no' },
    ],
  },

  arrears: {
    fetch: async ({ scope, searchParams }) => {
      const bucket = first(searchParams.bucket)
      const allRows = await arrearsReport(scope.branchIds)
      const rows = bucket ? allRows.filter((row) => row.bucket === bucket) : allRows
      return rows.map((row) => ({
        member_code: row.member_code,
        full_name: row.full_name,
        phone: row.phone,
        home_branch_name: row.home_branch_name,
        due: formatMoney(row.due_paisa),
        oldest_due_on: row.oldest_due_on,
        age_days: row.age_days,
        bucket: row.bucket,
      }))
    },
    columns: [
      { key: 'member_code', header: 'Member code' },
      { key: 'full_name', header: 'Name' },
      { key: 'phone', header: 'Phone' },
      { key: 'home_branch_name', header: 'Branch' },
      { key: 'due', header: 'Due' },
      { key: 'oldest_due_on', header: 'Oldest due on' },
      { key: 'age_days', header: 'Age (days)' },
      { key: 'bucket', header: 'Bucket' },
    ],
  },

  absent: {
    fetch: async ({ scope, searchParams }) => {
      const minDays = Number(first(searchParams.minDays)) || 14
      const band = first(searchParams.band)
      const allRows = await absentMembers({ branchIds: scope.branchIds, minDays })
      const rows = band ? allRows.filter((row) => row.band === band) : allRows
      return rows.map((row) => ({
        member_code: row.member_code,
        full_name: row.full_name,
        phone: row.phone,
        home_branch_name: row.home_branch_name,
        last_seen_on: row.last_seen_on,
        ever_visited: row.ever_visited,
        days_absent: row.days_absent,
        band: row.band,
        due: formatMoney(row.due_paisa),
        membership_end_date: row.membership_end_date,
        days_to_expiry: row.days_to_expiry,
      }))
    },
    columns: [
      { key: 'member_code', header: 'Member code' },
      { key: 'full_name', header: 'Name' },
      { key: 'phone', header: 'Phone' },
      { key: 'home_branch_name', header: 'Branch' },
      { key: 'last_seen_on', header: 'Last seen on' },
      { key: 'ever_visited', header: 'Ever visited' },
      { key: 'days_absent', header: 'Days absent' },
      { key: 'band', header: 'Band' },
      { key: 'due', header: 'Due' },
      { key: 'membership_end_date', header: 'Membership end date' },
      { key: 'days_to_expiry', header: 'Days to expiry' },
    ],
  },

  expired: {
    fetch: async ({ scope, searchParams }) => {
      const query = parseExpiredQuery(searchParams)
      const allRows = await lapsedMembers(scope.branchIds)
      const rows = searchRows(rowsInRange(allRows, query), query.q)
      return rows.map((row) => ({
        member_code: row.member_code,
        full_name: row.full_name,
        phone: row.phone,
        home_branch_name: row.home_branch_name,
        status: row.status,
        last_plan_name: row.last_plan_name,
        last_end_date: row.last_end_date,
        days_since_end: row.days_since_end,
        last_price: row.last_price_paisa === null ? '' : formatMoney(row.last_price_paisa),
        due: formatMoney(row.due_paisa),
        last_seen_on: row.last_seen_on,
        left_on: row.left_on,
        left_reason: row.left_reason,
        opted_out: row.opted_out ? 'yes' : '',
      }))
    },
    columns: [
      { key: 'member_code', header: 'Member code' },
      { key: 'full_name', header: 'Name' },
      { key: 'phone', header: 'Phone' },
      { key: 'home_branch_name', header: 'Branch' },
      { key: 'status', header: 'Status' },
      { key: 'last_plan_name', header: 'Last plan' },
      { key: 'last_end_date', header: 'Ended on' },
      { key: 'days_since_end', header: 'Days since end' },
      { key: 'last_price', header: 'Last price' },
      { key: 'due', header: 'Due' },
      { key: 'last_seen_on', header: 'Last visit' },
      { key: 'left_on', header: 'Left on' },
      { key: 'left_reason', header: 'Left reason' },
      { key: 'opted_out', header: 'No offers' },
    ],
  },
}

/**
 * The export runs the report again, server-side, AS THE CALLER -- the same
 * cookie-bound Supabase client the page used, so RLS applies to the file
 * exactly as it applied to the screen. It therefore contains the whole report
 * rather than the page currently displayed, which is the point of an export.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ report: string }> }
) {
  const { report } = await params

  // requirePermission redirects (throws NEXT_REDIRECT) rather than returning a
  // status. Confirmed against node_modules/next/dist/docs/01-app -- redirect()
  // is explicitly supported in Route Handlers and, outside a streaming
  // context, issues a real 307 HTTP redirect response. The download link is a
  // plain <a>, so the browser follows that redirect to the login page exactly
  // as it would for a navigation; there is no case here where the browser is
  // left holding a broken download.
  //
  // Checked before the report lookup so a signed-out request (or the wrong
  // role) is always sent to log in, never told whether the report name it
  // guessed exists.
  const staff = await requirePermission('reports.view')

  const definition = REPORTS[report]
  if (!definition) {
    return new Response('Unknown report', { status: 404 })
  }

  const searchParams = Object.fromEntries(request.nextUrl.searchParams.entries())
  const scope = await resolveBranchScope(searchParams, staff)
  const period = resolvePeriod(searchParams)

  const rows = await definition.fetch({ scope, period, searchParams })
  const body = toCsv(rows, definition.columns)

  const branchPart = scope.selectedId ? 'branch' : 'all'
  // The collection reports have their own window, which resolvePeriod knows nothing
  // about: naming those files after a 30-day window is how a sheet for the 1st
  // goes into a folder as "to-2026-09-21".
  const window = DAY_SCOPED_REPORTS.has(report) ? collectionWindow(searchParams) : null
  const datePart =
    // Its from and to are days since a plan ended, not dates.
    report === 'expired'
      ? todayInTimezone()
      : window
        ? window.on === window.to
          ? window.on
          : `${window.on}-to-${window.to}`
        : `${period.from}-to-${period.to}`
  const filename = `${report}-${branchPart}-${datePart}.csv`

  return new Response(body, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
    },
  })
}

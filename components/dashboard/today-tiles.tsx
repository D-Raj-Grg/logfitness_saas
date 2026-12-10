import { StatTile } from '@/components/app/stat-tile'
import { expiringWithin, plural } from '@/components/reports/overview/contact-lists'
import type { DashboardToday } from '@/lib/db/dashboard-today'
import type { orgSnapshot } from '@/lib/db/reports'
import type { ReportsOverview } from '@/lib/db/reports-overview'
import { formatMoney } from '@/lib/format'
import type { Permissions } from '@/lib/permissions'
import { canViewMembers, canViewReports } from '@/lib/roles'

type SnapshotRow = Awaited<ReturnType<typeof orgSnapshot>>[number]

/** What a normal day of this weekday looks like, to read today's count against. */
function usualHint(today: DashboardToday) {
  const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(
    new Date(today.today)
  )
  if (today.usual_by_now === null || today.usual_day === null) {
    return `No ${weekday} history yet`
  }
  return `${weekday}s: usually ${today.usual_by_now} by now · ${today.usual_day} all day`
}

/**
 * The dashboard's headline numbers, each with what to compare it against. Every
 * tile links to the screen that shows the detail, when the role can open it.
 */
export function TodayTiles({
  snapshot,
  today,
  overview,
  compact,
  perms,
}: {
  /** The totals row of org_snapshot (branch_id null). */
  snapshot?: SnapshotRow
  today: DashboardToday
  overview: ReportsOverview
  /** Trainers: members and expiries only, and no money anywhere. */
  compact: boolean
  perms: Permissions
}) {
  if (!snapshot) return null

  const members = canViewMembers(perms)
  const payments = perms.includes('payments.view')
  // Month figures and joined/lost were only ever on the reports-gated charts.
  const reports = !compact && canViewReports(perms)

  const month = today.month.findLast((day) => day.this_paisa !== null)?.this_paisa ?? 0
  const movement = overview.movement.find(
    (row) => row.month.slice(0, 7) === overview.today.slice(0, 7)
  )

  // Counted from the same rows as the money and the "Do today" list, so the
  // three agree. Past the row cap, and for trainers, the snapshot's count.
  const expiring = expiringWithin(overview, 7)
  const expiringCount = compact
    ? snapshot.expiring_7d
    : expiring.truncated
      ? Math.max(snapshot.expiring_7d, expiring.count)
      : expiring.count

  const active = (
    <StatTile
      key="active"
      label="Active members"
      value={String(snapshot.active_members)}
      href={members ? '/members?status=active' : undefined}
      hint={
        reports
          ? `+${Number(movement?.new_members ?? 0)} new, ${Number(movement?.lost ?? 0)} lost this month`
          : undefined
      }
    />
  )

  const expiringTile = (
    <StatTile
      key="expiring"
      label="Expiring in 7 days"
      value={String(expiringCount)}
      href={members ? '/members?status=expiring' : undefined}
      hint={
        !reports
          ? undefined
          : `${expiring.truncated ? 'Over ' : ''}${formatMoney(expiring.value_paisa)} in renewals`
      }
      className="text-amber-700 dark:text-amber-400"
    />
  )

  if (compact) {
    return (
      <div className="grid gap-3 sm:grid-cols-2">
        {active}
        {expiringTile}
      </div>
    )
  }

  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
      <StatTile
        label="Check-ins today"
        value={String(snapshot.check_ins_today)}
        href={perms.includes('checkin.view') ? '/check-in' : undefined}
        hint={usualHint(today)}
      />
      <StatTile
        label="Collected today"
        value={formatMoney(snapshot.collected_today_paisa)}
        href={payments ? '/payments?view=collection' : undefined}
        hint={reports ? `${formatMoney(month)} so far this month` : 'Net of refunds and reversals'}
        className={snapshot.collected_today_paisa < 0 ? 'text-destructive' : ''}
      />
      {expiringTile}
      <StatTile
        label="Dues outstanding"
        value={formatMoney(overview.dues.value_paisa)}
        href={payments ? '/payments?view=arrears' : undefined}
        hint={
          overview.dues.count > 0
            ? `Owed by ${plural(overview.dues.count, 'member')}`
            : 'No member owes money'
        }
        className={overview.dues.value_paisa > 0 ? 'text-destructive' : ''}
      />
      {active}
    </div>
  )
}

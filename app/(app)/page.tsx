import { Suspense } from 'react'

import { ChartSkeleton, StatusTilesSkeleton, TableSkeleton } from '@/components/app/skeletons'
import { BranchTable } from '@/components/dashboard/branch-table'
import { DoToday } from '@/components/dashboard/do-today'
import { LatestActivity } from '@/components/dashboard/latest-activity'
import { MonthMoneyCard } from '@/components/dashboard/month-money-card'
import { ReaderAlert } from '@/components/dashboard/reader-alert'
import { TodayHoursCard } from '@/components/dashboard/today-hours-card'
import { TodayTiles } from '@/components/dashboard/today-tiles'
import { requireStaff } from '@/lib/auth'
import { dashboardToday } from '@/lib/db/dashboard-today'
import { listDueFollowUps } from '@/lib/db/member-activity'
import { listPendingPinResetRequests } from '@/lib/db/pin-reset-requests'
import { listPendingRenewalRequests } from '@/lib/db/renewal-requests'
import { orgSnapshot } from '@/lib/db/reports'
import { reportsOverview } from '@/lib/db/reports-overview'
import { listDueVisitorFollowUps } from '@/lib/db/visitors'
import { todayInTimezone } from '@/lib/format'
import { getMyPermissions, type Permissions } from '@/lib/permissions'
import { canViewMembers, canViewReports } from '@/lib/roles'
import { resolveBranchScope } from '@/lib/scope'

/**
 * Everything about today. The greeting does not depend on any of it, so the
 * reads happen here and the name and branch flush first.
 */
async function Today({
  branchIds,
  compact,
  perms,
}: {
  branchIds: string[] | null
  compact: boolean
  perms: Permissions
}) {
  const members = canViewMembers(perms)
  const [rows, today, overview, followUps, visitorFollowUps, renewals, pinResets] =
    await Promise.all([
      orgSnapshot(branchIds),
      dashboardToday(branchIds),
      reportsOverview(branchIds),
      members ? listDueFollowUps(branchIds) : [],
      perms.includes('visitors.view')
        ? listDueVisitorFollowUps(branchIds, todayInTimezone())
        : [],
      members ? listPendingRenewalRequests(branchIds) : [],
      members ? listPendingPinResetRequests(branchIds) : [],
    ])

  // Both come back empty for a session with no organisation on it.
  if (!today || !overview) return null

  const totals = rows.find((row) => row.branch_id === null)
  const branches = rows.filter(
    (row): row is typeof row & { branch_id: string; branch_name: string } =>
      row.branch_id !== null
  )

  return (
    <>
      {totals ? (
        <TodayTiles
          snapshot={totals}
          today={today}
          overview={overview}
          compact={compact}
          perms={perms}
        />
      ) : null}

      <DoToday
        overview={overview}
        followUps={followUps}
        visitorFollowUps={visitorFollowUps}
        renewals={renewals}
        pinResets={pinResets}
        perms={perms}
      />

      {/* Money and trends: the same line the reports are behind. */}
      {canViewReports(perms) ? (
        <div className="grid gap-3 lg:grid-cols-2">
          <MonthMoneyCard data={today} />
          <TodayHoursCard data={today} />
        </div>
      ) : null}

      {/* One branch is not a chain -- the table would repeat the tiles. */}
      {branches.length > 1 ? <BranchTable rows={branches} /> : null}
    </>
  )
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const [staff, perms] = await Promise.all([requireStaff(), getMyPermissions()])
  const scope = await resolveBranchScope(await searchParams, staff)
  const compact = staff.role === 'trainer'

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Good to see you, {staff.fullName}</h1>
        <p className="text-sm text-muted-foreground">
          {staff.orgName} · {scope.label}
        </p>
      </div>

      {perms.includes('settings.devices') ? (
        <Suspense key={`readers-${scope.label}`} fallback={null}>
          <ReaderAlert
            branchIds={scope.branchIds}
            branchNames={
              scope.canSwitch && !scope.selectedId
                ? Object.fromEntries(scope.options.map((branch) => [branch.id, branch.name]))
                : null
            }
          />
        </Suspense>
      ) : null}

      <Suspense
        key={scope.label}
        fallback={
          <>
            <StatusTilesSkeleton count={compact ? 2 : 5} />
            <TableSkeleton rows={4} columns={3} />
          </>
        }
      >
        <Today branchIds={scope.branchIds} compact={compact} perms={perms} />
      </Suspense>

      {canViewReports(perms) ? (
        <Suspense
          key={`activity-${scope.label}`}
          fallback={<ChartSkeleton className="[&>*:last-child]:h-[180px]" />}
        >
          <LatestActivity
            branchIds={scope.branchIds}
            showBranch={scope.canSwitch && !scope.selectedId}
          />
        </Suspense>
      ) : null}
    </div>
  )
}

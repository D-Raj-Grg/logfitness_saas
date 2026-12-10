import { Suspense } from 'react'

import { ChartSkeleton, StatusTilesSkeleton, TableSkeleton } from '@/components/app/skeletons'
import {
  ExpiringSoonPanel,
  RecentMembershipsPanel,
  RecentPaymentsPanel,
  RecentVisitorsPanel,
  PinResetRequestsPanel,
  RenewalRequestsPanel,
} from '@/components/dashboard/activity-panels'
import { BranchTable } from '@/components/dashboard/branch-table'
import {
  AttendancePanel,
  MovementPanel,
  RevenuePanel,
} from '@/components/dashboard/panels'
import { StatusTiles } from '@/components/dashboard/status-tiles'
import { requireStaff } from '@/lib/auth'
import { orgSnapshot } from '@/lib/db/reports'
import { getMyPermissions } from '@/lib/permissions'
import { canViewMembers, canViewReports } from '@/lib/roles'
import { resolveBranchScope } from '@/lib/scope'

/**
 * org_snapshot is the slowest thing on the dashboard and the greeting does not
 * depend on it, so it reads the snapshot here instead of in the page body. The
 * name and the branch label flush first; the numbers land underneath.
 */
async function Snapshot({
  branchIds,
  compact,
}: {
  branchIds: string[] | null
  compact: boolean
}) {
  const rows = await orgSnapshot(branchIds)
  const totals = rows.find((row) => row.branch_id === null)
  const branches = rows.filter(
    (row): row is typeof row & { branch_id: string; branch_name: string } =>
      row.branch_id !== null
  )

  return (
    <>
      <StatusTiles snapshot={totals} compact={compact} />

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
  // Trainers see who is in and who is lapsing, not the takings. Same line the
  // tiles are drawn from, so the two never disagree.
  const charts = canViewReports(perms)
  // The expiring list is a call list, but every row links into /members, which
  // trainers may not open. A panel whose links bounce is worse than no panel.
  const memberLists = canViewMembers(perms)

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Good to see you, {staff.fullName}</h1>
        <p className="text-sm text-muted-foreground">
          {staff.orgName} · {scope.label}
        </p>
      </div>

      <Suspense
        key={scope.label}
        fallback={
          <>
            <StatusTilesSkeleton count={compact ? 2 : 5} />
            <TableSkeleton rows={4} columns={6} />
          </>
        }
      >
        <Snapshot branchIds={scope.branchIds} compact={compact} />
      </Suspense>

      {/* Each panel is its own boundary: three reports at three different
          speeds, and the fast ones should not wait on the slow one. The
          tiles above them never wait on any of it. */}
      {charts ? (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          <Suspense key={`revenue-${scope.label}`} fallback={<ChartSkeleton className="[&>*:last-child]:h-[150px]" />}>
            <RevenuePanel branchIds={scope.branchIds} />
          </Suspense>
          <Suspense key={`attendance-${scope.label}`} fallback={<ChartSkeleton className="[&>*:last-child]:h-[150px]" />}>
            <AttendancePanel branchIds={scope.branchIds} />
          </Suspense>
          <Suspense key={`movement-${scope.label}`} fallback={<ChartSkeleton className="[&>*:last-child]:h-[150px]" />}>
            <MovementPanel branchIds={scope.branchIds} />
          </Suspense>
        </div>
      ) : null}

      {/* What the charts cannot say: the individual rows behind them, each one
          a name someone can act on. Money and sales are the reports gate --
          the same line the charts are behind. Visitors and expiries are the
          desk's call list, which every role works from. */}
      <div className="grid gap-3 md:grid-cols-2">
        {memberLists ? (
          <Suspense key={`renewals-${scope.label}`} fallback={<ChartSkeleton className="[&>*:last-child]:h-[150px]" />}>
            <RenewalRequestsPanel branchIds={scope.branchIds} />
          </Suspense>
        ) : null}
        {memberLists ? (
          <Suspense key={`pin-resets-${scope.label}`} fallback={<ChartSkeleton className="[&>*:last-child]:h-[150px]" />}>
            <PinResetRequestsPanel branchIds={scope.branchIds} />
          </Suspense>
        ) : null}
        {charts ? (
          <>
            <Suspense key={`payments-${scope.label}`} fallback={<ChartSkeleton className="[&>*:last-child]:h-[150px]" />}>
              <RecentPaymentsPanel branchIds={scope.branchIds} />
            </Suspense>
            <Suspense key={`sales-${scope.label}`} fallback={<ChartSkeleton className="[&>*:last-child]:h-[150px]" />}>
              <RecentMembershipsPanel branchIds={scope.branchIds} />
            </Suspense>
          </>
        ) : null}
        <Suspense key={`visitors-${scope.label}`} fallback={<ChartSkeleton className="[&>*:last-child]:h-[150px]" />}>
          <RecentVisitorsPanel branchIds={scope.branchIds} />
        </Suspense>
        {memberLists ? (
          <Suspense key={`expiring-${scope.label}`} fallback={<ChartSkeleton className="[&>*:last-child]:h-[150px]" />}>
            <ExpiringSoonPanel branchIds={scope.branchIds} />
          </Suspense>
        ) : null}
      </div>
    </div>
  )
}

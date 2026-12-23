import Link from 'next/link'
import { Suspense } from 'react'

import { OverviewBody } from '@/components/reports/overview/overview-body'
import { OverviewSkeleton } from '@/components/reports/overview/overview-skeleton'
import { requirePermission } from '@/lib/auth'
import { getMyPermissions, type PermissionKey } from '@/lib/permissions'
import { resolveBranchScope } from '@/lib/scope'

const REPORTS: {
  title: string
  href: string
  description: string
  permission?: PermissionKey
}[] = [
  {
    title: 'Expired members',
    href: '/reports/expired',
    description: 'Who did not renew, and how long ago.',
  },
  {
    title: 'Absent members',
    href: '/reports/absent',
    description: 'Active members who stopped coming.',
  },
  {
    title: 'Daily collection',
    href: '/payments?view=collection',
    description: 'What each person took, by method.',
    permission: 'payments.view',
  },
  {
    title: 'Arrears',
    href: '/payments?view=arrears',
    description: 'Who owes money, oldest first.',
    permission: 'payments.view',
  },
  {
    title: 'Revenue',
    href: '/reports/revenue',
    description: 'Net takings by period, branch and method.',
  },
  {
    title: 'Membership movement',
    href: '/reports/movement',
    description: 'New, renewed, expired and churned.',
  },
  {
    title: 'Attendance',
    href: '/reports/attendance',
    description: 'Visits per day, week or month.',
  },
  {
    title: 'Trainer utilization',
    href: '/reports/trainers',
    description: 'Class fill and training hours.',
  },
  {
    title: 'Plan mix',
    href: '/reports/plans',
    description: 'Memberships and revenue by plan.',
  },
]

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const staff = await requirePermission('reports.view')
  const [scope, perms] = await Promise.all([
    searchParams.then((params) => resolveBranchScope(params, staff)),
    getMyPermissions(),
  ])

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Reports</h1>
        <p className="text-sm text-muted-foreground">
          Who to contact and how the gym is doing, for {scope.label}.
        </p>
      </div>

      <nav aria-label="All reports" className="print:hidden">
        <ul className="flex flex-wrap gap-1.5">
          {REPORTS.filter((report) => !report.permission || perms.includes(report.permission)).map(
            (report) => (
              <li key={report.href}>
                <Link
                  href={report.href}
                  title={report.description}
                  className="block rounded-lg border px-3 py-1.5 text-sm transition-colors hover:border-primary/50 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {report.title}
                </Link>
              </li>
            )
          )}
        </ul>
      </nav>

      <Suspense key={scope.label} fallback={<OverviewSkeleton />}>
        <OverviewBody branchIds={scope.branchIds} perms={perms} />
      </Suspense>
    </div>
  )
}

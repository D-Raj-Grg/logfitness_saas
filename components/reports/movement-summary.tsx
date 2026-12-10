import { StatTile } from '@/components/app/stat-tile'
import { MovementFlowChart } from '@/components/reports/movement-flow-chart-lazy'
import {
  bucketOf,
  bucketsBetween,
  chartGrouping,
} from '@/components/reports/revenue-movement-buckets'
import { ReportPanel, TILE_GRID } from '@/components/reports/revenue-movement-plans-layout'
import type { membershipMovement } from '@/lib/db/reports'
import type { ResolvedPeriod } from '@/lib/reports/period'

type Row = Awaited<ReturnType<typeof membershipMovement>>[number]

export function MovementSummary({ rows, period }: { rows: Row[]; period: ResolvedPeriod }) {
  const sum = (key: 'new_members' | 'renewals' | 'expiries' | 'churned') =>
    rows.reduce((total, row) => total + row[key], 0)
  const fresh = sum('new_members')
  const renewals = sum('renewals')
  const ended = sum('expiries')
  const lost = sum('churned')
  const change = fresh - lost

  // Daily joins and losses are single digits: draw anything past a fortnight by week.
  const group = chartGrouping(period.groupBy, period.from, period.to, 14)
  const byBucket = new Map<string, { joined: number; lost: number }>()
  for (const row of rows) {
    const bucket = bucketOf(row.period, group)
    const total = byBucket.get(bucket) ?? { joined: 0, lost: 0 }
    total.joined += row.new_members + row.renewals
    total.lost += row.churned
    byBucket.set(bucket, total)
  }
  const points = bucketsBetween(period.from, period.to, group).map((bucket) => ({
    period: bucket,
    ...(byBucket.get(bucket) ?? { joined: 0, lost: 0 }),
  }))

  return (
    <>
      <div className={TILE_GRID}>
        <StatTile
          label="Joined"
          value={String(fresh + renewals)}
          hint={`${fresh} new, ${renewals} renewal${renewals === 1 ? '' : 's'}`}
        />
        <StatTile label="Lost" value={String(lost)} hint="Ended with nothing bought since" />
        <StatTile
          label="New minus lost"
          value={change > 0 ? `+${change}` : String(change)}
          hint={change > 0 ? 'The gym grew' : change < 0 ? 'The gym shrank' : 'No change'}
        />
        <StatTile
          label="Came back"
          value={ended === 0 ? '—' : `${Math.round((100 * (ended - lost)) / ended)}%`}
          hint={
            ended === 0
              ? 'No memberships ended'
              : `${ended - lost} of ${ended} ended memberships were followed by another`
          }
        />
      </div>

      <ReportPanel
        title={`Joined against lost, by ${group}`}
        description="Recent losses can still renew. Call them while it is fresh."
      >
        <MovementFlowChart points={points} group={group} />
      </ReportPanel>
    </>
  )
}

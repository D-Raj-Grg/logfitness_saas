import { ChartSkeleton, StatusTilesSkeleton, TableSkeleton } from '@/components/app/skeletons'

/** The dashboard under the page heading: tiles, the call list, then charts. */
export function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-3">
      <StatusTilesSkeleton />
      <TableSkeleton rows={6} columns={3} />
      <ChartSkeleton />
      <ChartSkeleton />
    </div>
  )
}

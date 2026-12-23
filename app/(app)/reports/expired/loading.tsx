import {
  FiltersSkeleton,
  PageHeadingSkeleton,
  StatusTilesSkeleton,
  TableSkeleton,
} from '@/components/app/skeletons'
import { EXPIRED_TILE_COLUMNS } from '@/components/reports/expired/expired-tiles'

export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeadingSkeleton />
      <StatusTilesSkeleton count={6} columns={EXPIRED_TILE_COLUMNS} />
      <FiltersSkeleton />
      <TableSkeleton rows={10} columns={8} />
    </div>
  )
}

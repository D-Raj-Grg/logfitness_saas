import {
  CardSkeleton,
  PageHeadingSkeleton,
  StatusTilesSkeleton,
  TableSkeleton,
} from '@/components/app/skeletons'

export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeadingSkeleton action />
      <CardSkeleton lines={1} />
      <StatusTilesSkeleton count={3} columns="sm:grid-cols-3" />
      <TableSkeleton rows={5} columns={6} />
    </div>
  )
}

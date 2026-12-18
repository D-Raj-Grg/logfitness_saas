import { PageHeadingSkeleton, TableSkeleton } from '@/components/app/skeletons'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * Personal training: heading, the bordered booking form (six fields in a row
 * on a wide screen), then the sessions table. Without this the route fell
 * back to the dashboard's tiles.
 */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeadingSkeleton />
      <div className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2 lg:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex flex-col gap-1">
            <Skeleton className="h-4 w-20 rounded-md" />
            <Skeleton className="h-9 w-full rounded-lg" />
          </div>
        ))}
      </div>
      <TableSkeleton rows={6} columns={6} className="rounded-none border-0" />
    </div>
  )
}

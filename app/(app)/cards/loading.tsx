import {
  FiltersSkeleton,
  PageHeadingSkeleton,
  StatusTilesSkeleton,
  TableSkeleton,
} from '@/components/app/skeletons'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * Mirrors /cards as it opens (printed stock): the cards-in-use row of four,
 * the view switch, the stock counts row of five, the search bar, the list.
 */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeadingSkeleton action />
      <StatusTilesSkeleton count={4} columns="sm:grid-cols-2 lg:grid-cols-4" />
      <Skeleton className="h-9 w-64 rounded-full" />
      <StatusTilesSkeleton count={5} columns="sm:grid-cols-2 lg:grid-cols-5" />
      <FiltersSkeleton controls={2} />
      <TableSkeleton rows={10} columns={6} />
    </div>
  )
}

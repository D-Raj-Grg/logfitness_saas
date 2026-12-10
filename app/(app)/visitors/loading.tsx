import { FiltersSkeleton, PageHeadingSkeleton } from '@/components/app/skeletons'
import { Skeleton } from '@/components/ui/skeleton'
import { VisitorListSkeleton } from '@/components/visitors/visitor-list-skeleton'

export default function Loading() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeadingSkeleton action />
      <Skeleton className="h-9 w-full max-w-md rounded-md" />
      <FiltersSkeleton controls={3} />
      <VisitorListSkeleton />
    </div>
  )
}

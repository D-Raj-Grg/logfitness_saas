import { CardSkeleton, PageHeadingSkeleton } from '@/components/app/skeletons'
import { Skeleton } from '@/components/ui/skeleton'

export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeadingSkeleton />
      <Skeleton className="h-9 w-80 rounded-full" />
      <CardSkeleton lines={3} />
      <CardSkeleton lines={4} />
    </div>
  )
}

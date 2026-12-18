import { PageHeadingSkeleton } from '@/components/app/skeletons'
import { MessagesSkeleton } from '@/components/phone/phone-skeletons'
import { Skeleton } from '@/components/ui/skeleton'

export default function Loading() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeadingSkeleton action />
      <Skeleton className="h-10 w-72" />
      <MessagesSkeleton />
    </div>
  )
}

import { CardSkeleton, PageHeadingSkeleton } from '@/components/app/skeletons'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * The designer: heading, then the "1. Card design" card with the card canvas
 * beside its settings, then the numbering / print steps. Without this the
 * route borrowed /cards' tiles-and-table skeleton.
 */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeadingSkeleton />
      <Card>
        <CardContent className="flex flex-col gap-6 py-5">
          <Skeleton className="h-5 w-36 rounded-md" />
          <div className="grid gap-6 lg:grid-cols-[minmax(0,32rem)_1fr]">
            <Skeleton className="aspect-[86/54] w-full rounded-xl" />
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-3">
                <Skeleton className="h-9 rounded-lg" />
                <Skeleton className="h-9 rounded-lg" />
              </div>
              <Skeleton className="h-9 w-full rounded-lg" />
              <Skeleton className="h-9 w-2/3 rounded-lg" />
            </div>
          </div>
        </CardContent>
      </Card>
      <CardSkeleton lines={3} />
    </div>
  )
}

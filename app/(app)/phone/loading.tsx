import { PageHeadingSkeleton } from '@/components/app/skeletons'
import { Skeleton } from '@/components/ui/skeleton'

export default function Loading() {
  return (
    <div className="flex flex-col gap-4">
      <PageHeadingSkeleton action />
      <Skeleton className="h-10 w-72" />
      <div className="grid h-[calc(100svh-15rem)] min-h-[28rem] overflow-hidden rounded-lg border md:grid-cols-[20rem_minmax(0,1fr)]">
        <div className="flex flex-col gap-3 border-r p-3">
          <Skeleton className="h-9 w-full" />
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} className="flex items-center gap-3 py-1">
              <Skeleton className="size-8 rounded-full" />
              <div className="flex flex-1 flex-col gap-1.5">
                <Skeleton className="h-3.5 w-2/3" />
                <Skeleton className="h-3 w-full" />
              </div>
            </div>
          ))}
        </div>
        <div className="hidden flex-col gap-3 p-4 md:flex">
          <Skeleton className="h-10 w-1/2 self-start rounded-2xl" />
          <Skeleton className="h-14 w-2/3 self-end rounded-2xl" />
          <Skeleton className="h-10 w-1/3 self-start rounded-2xl" />
        </div>
      </div>
    </div>
  )
}

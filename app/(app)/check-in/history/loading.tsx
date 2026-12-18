import { TableSkeleton } from '@/components/app/skeletons'
import { Card, CardContent } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * Who came on a day: back link + heading, the From/To pickers with quick
 * ranges, two count tiles, then the log. Without this the route borrowed the
 * desk's skeleton (three tiles, no date bar), which jumped when the page landed.
 */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-32 rounded-md" />
        <Skeleton className="h-7 w-64 rounded-md" />
        <Skeleton className="h-4 w-72 rounded-md" />
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-10 rounded-md" />
          <Skeleton className="h-9 w-44 rounded-lg" />
        </div>
        <div className="flex flex-col gap-2">
          <Skeleton className="h-4 w-10 rounded-md" />
          <Skeleton className="h-9 w-44 rounded-lg" />
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-8 w-16 rounded-lg" />
          <Skeleton className="h-8 w-24 rounded-lg" />
          <Skeleton className="h-8 w-24 rounded-lg" />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {Array.from({ length: 2 }, (_, i) => (
          <Card key={i}>
            <CardContent className="flex flex-col gap-1 py-4">
              <Skeleton className="h-3 w-24 rounded-md" />
              <Skeleton className="h-8 w-16 rounded-md" />
            </CardContent>
          </Card>
        ))}
      </div>
      <TableSkeleton rows={10} columns={5} />
    </div>
  )
}

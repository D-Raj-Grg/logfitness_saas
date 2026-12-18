import { CardSkeleton, TableSkeleton } from '@/components/app/skeletons'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * The member profile, in the order it renders: the header (round photo, name,
 * code and phone, the action buttons), the bordered vitals strip, then the
 * history tabs beside the action panel (stacked on a phone with the panel
 * first, as the page does). The avatar is a circle because a rounded rectangle
 * in its place is the kind of mismatch people notice.
 */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Skeleton className="size-16 shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col gap-2 pt-1">
            <Skeleton className="h-7 w-56 rounded-md" />
            <Skeleton className="h-4 w-48 rounded-md" />
          </div>
        </div>
        <div className="flex gap-2">
          <Skeleton className="h-9 w-24 rounded-lg" />
          <Skeleton className="h-9 w-24 rounded-lg" />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="flex flex-col gap-1.5 bg-background p-4">
            <Skeleton className="h-3 w-20 rounded-md" />
            <Skeleton className="h-6 w-24 rounded-md" />
            <Skeleton className="h-3 w-28 rounded-md" />
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="order-2 flex min-w-0 flex-col gap-4 lg:order-1 lg:col-span-2">
          <Skeleton className="h-9 w-full max-w-md rounded-lg" />
          <TableSkeleton rows={6} columns={5} />
        </div>
        <div className="order-1 flex min-w-0 flex-col gap-4 lg:order-2 lg:col-span-1">
          <CardSkeleton lines={4} />
        </div>
      </div>
    </div>
  )
}

import { PageHeadingSkeleton } from '@/components/app/skeletons'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * Mark attendance: one bordered section per class -- a header with the class
 * and its seats, then a row per booking. Without this the route fell back to
 * the dashboard's tiles.
 */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeadingSkeleton />
      {Array.from({ length: 2 }, (_, section) => (
        <section key={section} className="rounded-xl border">
          <header className="flex flex-wrap items-baseline justify-between gap-2 border-b p-4">
            <div className="flex flex-col gap-2">
              <Skeleton className="h-5 w-40 rounded-md" />
              <Skeleton className="h-4 w-56 rounded-md" />
            </div>
            <Skeleton className="h-4 w-24 rounded-md" />
          </header>
          <ul className="divide-y">
            {Array.from({ length: 3 }, (_, row) => (
              <li key={row} className="flex items-center justify-between gap-3 p-4">
                <div className="flex flex-col gap-1">
                  <Skeleton className="h-4 w-36 rounded-md" />
                  <Skeleton className="h-3 w-16 rounded-md" />
                </div>
                <div className="flex gap-2">
                  <Skeleton className="h-8 w-20 rounded-lg" />
                  <Skeleton className="h-8 w-20 rounded-lg" />
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

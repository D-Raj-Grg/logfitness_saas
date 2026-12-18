import { Skeleton } from '@/components/ui/skeleton'

/** Mirrors the visitor list: one two-line row per person. */
export function VisitorListSkeleton({ rows = 8 }: { rows?: number }) {
  return (
    <div className="divide-y rounded-lg border">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex flex-col gap-1.5 px-3 py-3">
          <Skeleton className="h-4 w-40 rounded-md" />
          <Skeleton className="h-3 w-64 max-w-full rounded-md" />
        </div>
      ))}
    </div>
  )
}

/** Mirrors the "Already members" review list: a select bar, then one row per match. */
export function MemberMatchesSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
        <Skeleton className="h-4 w-28 rounded-md" />
        <Skeleton className="h-8 w-40 rounded-lg" />
      </div>
      <div className="divide-y rounded-lg border">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-start gap-3 px-3 py-3">
            <Skeleton className="mt-1 size-4 rounded-[5px]" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-4 w-40 rounded-md" />
              <Skeleton className="h-3 w-56 max-w-full rounded-md" />
              <Skeleton className="mt-2 h-4 w-44 rounded-md" />
              <Skeleton className="h-3 w-36 rounded-md" />
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

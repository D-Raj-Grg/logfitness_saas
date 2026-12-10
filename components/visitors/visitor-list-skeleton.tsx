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

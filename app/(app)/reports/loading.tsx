import { PageHeadingSkeleton } from '@/components/app/skeletons'
import { OverviewSkeleton } from '@/components/reports/overview/overview-skeleton'

/** Covers the reports dashboard and any report without a closer fallback. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeadingSkeleton />
      <OverviewSkeleton />
    </div>
  )
}

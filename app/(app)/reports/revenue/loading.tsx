import { FiltersSkeleton, PageHeadingSkeleton } from '@/components/app/skeletons'
import { ReportBodySkeleton } from '@/components/reports/revenue-movement-plans-layout'

export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeadingSkeleton />
      <FiltersSkeleton controls={2} />
      <ReportBodySkeleton charts={3} rows={8} columns={8} />
    </div>
  )
}

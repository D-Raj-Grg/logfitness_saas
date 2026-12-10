import { PageHeadingSkeleton } from '@/components/app/skeletons'
import { ReportBodySkeleton } from '@/components/reports/revenue-movement-plans-layout'

export default function Loading() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeadingSkeleton />
      <ReportBodySkeleton charts={2} rows={6} columns={5} />
    </div>
  )
}

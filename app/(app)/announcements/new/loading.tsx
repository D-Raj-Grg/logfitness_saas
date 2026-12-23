import { CardSkeleton, PageHeadingSkeleton } from '@/components/app/skeletons'

export default function Loading() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeadingSkeleton />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex flex-col gap-6">
          <CardSkeleton lines={4} />
          <CardSkeleton lines={6} />
        </div>
        <CardSkeleton lines={7} />
      </div>
    </div>
  )
}

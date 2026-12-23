import { CardSkeleton, PageHeadingSkeleton } from '@/components/app/skeletons'

export function CouponFormSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <PageHeadingSkeleton />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="flex flex-col gap-6">
          <CardSkeleton lines={5} />
          <CardSkeleton lines={2} />
          <CardSkeleton lines={3} />
        </div>
        <CardSkeleton lines={3} />
      </div>
    </div>
  )
}

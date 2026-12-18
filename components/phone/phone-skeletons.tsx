import { CardSkeleton } from '@/components/app/skeletons'
import { Skeleton } from '@/components/ui/skeleton'

/**
 * Loading shapes for the Phone page. Each mirrors the live box it stands in
 * for (see components/app/skeletons.tsx), so nothing jumps when data lands.
 * No 'use client' and no hooks: the server page uses them as Suspense
 * fallbacks and the client panes show them while a click is in flight.
 */

/** Same row shape as ConversationList. */
export function ConversationListSkeleton() {
  return (
    <div aria-hidden className="flex flex-col">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex items-start gap-3 border-b px-3 py-3">
          <Skeleton className="size-8 rounded-full" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3 w-full" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** Same boxes as ThreadView: header, messages, reply box. */
export function ThreadSkeleton({ composer = true }: { composer?: boolean }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col" role="status" aria-label="Opening conversation">
      <div className="flex items-center gap-3 border-b px-3 py-2.5">
        <Skeleton className="size-8 rounded-full" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="h-3.5 w-40" />
          <Skeleton className="h-3 w-24" />
        </div>
        <Skeleton className="h-8 w-20 rounded-lg" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-end gap-3 overflow-hidden px-3 py-4">
        <Skeleton className="h-10 w-1/2 self-start rounded-2xl" />
        <Skeleton className="h-14 w-2/3 self-end rounded-2xl" />
        <Skeleton className="h-10 w-1/3 self-start rounded-2xl" />
        <Skeleton className="h-10 w-1/2 self-end rounded-2xl" />
      </div>
      {composer ? (
        <div className="flex items-end gap-2 border-t p-3">
          <Skeleton className="h-10 flex-1 rounded-lg" />
          <Skeleton className="size-10 rounded-lg" />
        </div>
      ) : null}
    </div>
  )
}

/** The Messages tab: list beside the thread pane (the thread is hidden on a phone). */
export function MessagesSkeleton({ thread = false }: { thread?: boolean }) {
  return (
    <div className="grid h-[calc(100svh-15rem)] min-h-[28rem] overflow-hidden rounded-lg border md:grid-cols-[20rem_minmax(0,1fr)]">
      <div className={thread ? 'hidden flex-col border-r md:flex' : 'flex flex-col border-r'}>
        <div className="border-b p-3">
          <Skeleton className="h-9 w-full rounded-lg" />
        </div>
        <ConversationListSkeleton />
      </div>
      <div className={thread ? 'flex min-h-0 flex-col' : 'hidden min-h-0 flex-col md:flex'}>
        {thread ? (
          <ThreadSkeleton />
        ) : (
          <div className="flex flex-col gap-3 p-4">
            <Skeleton className="h-10 w-1/2 self-start rounded-2xl" />
            <Skeleton className="h-14 w-2/3 self-end rounded-2xl" />
            <Skeleton className="h-10 w-1/3 self-start rounded-2xl" />
          </div>
        )}
      </div>
    </div>
  )
}

/** Same row shape as CallsList. */
export function CallsSkeleton() {
  return (
    <div aria-hidden className="flex flex-col overflow-hidden rounded-lg border">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex items-center gap-3 border-b px-4 py-3 last:border-b-0">
          <Skeleton className="size-8 rounded-full" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-40" />
            <Skeleton className="h-3 w-56 max-w-full" />
          </div>
          <Skeleton className="h-8 w-24 rounded-lg" />
        </div>
      ))}
    </div>
  )
}

/** Forwarding, delivery reports, SMS centre, opt-outs. */
export function SettingsSkeleton() {
  return (
    <div className="flex flex-col gap-6">
      <CardSkeleton lines={3} />
      <CardSkeleton lines={2} />
      <CardSkeleton lines={2} />
      <CardSkeleton lines={3} />
    </div>
  )
}

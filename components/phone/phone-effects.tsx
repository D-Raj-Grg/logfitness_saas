'use client'

import { useEffect, useRef } from 'react'

import { markCallsSeen, markThreadRead } from '@/app/(app)/phone/actions'

/**
 * Marks the open thread read once it has painted. Done from the client, not
 * in the page render: a GET should not write, and the action's revalidation
 * is what moves the sidebar badge. Re-runs when a new SMS lands in the open
 * thread (the unread count goes up again).
 */
export function MarkThreadRead({ msisdn, unread }: { msisdn: string; unread: number }) {
  useEffect(() => {
    if (unread > 0) void markThreadRead(msisdn)
  }, [msisdn, unread])
  return null
}

/** The same for the Calls tab: opening it is seeing every missed call. */
export function MarkCallsSeen({ unseen }: { unseen: number }) {
  useEffect(() => {
    if (unseen > 0) void markCallsSeen()
  }, [unseen])
  return null
}

/**
 * The thread's scroll box. Starts at the newest message and follows new ones,
 * like a phone; a reader scrolled up into history is left where they are.
 */
export function ThreadScroll({
  count,
  children,
  className,
}: {
  count: number
  children: React.ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)

  useEffect(() => {
    const box = ref.current
    if (box && pinned.current) box.scrollTop = box.scrollHeight
  }, [count])

  return (
    <div
      ref={ref}
      className={className}
      tabIndex={0}
      role="log"
      aria-label="Messages"
      onScroll={(event) => {
        const box = event.currentTarget
        pinned.current = box.scrollHeight - box.scrollTop - box.clientHeight < 80
      }}
    >
      {children}
    </div>
  )
}

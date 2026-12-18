'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { createContext, useContext, useOptimistic, useTransition } from 'react'

import { ThreadSkeleton } from '@/components/phone/phone-skeletons'
import { normaliseMsisdn } from '@/lib/phone/format'
import { cn } from '@/lib/utils'

/**
 * The Messages tab's two panes. Opening a thread is a ?n= navigation, which
 * re-renders the server page; until it answers, the old thread would stay up
 * and the click would look ignored. So the click is taken here: the row
 * lights up at once (optimistic), the thread pane shows its skeleton, and on
 * a phone the pane switches to the thread straight away.
 */

/**
 * One spelling per thread, so a ?n= written as +977…, 977… or with spaces (a
 * call row, New message, a live alert) still matches the list's 98XXXXXXXX.
 * A short code or sender name is kept as it came.
 */
function threadKey(value: string | null) {
  return value ? (normaliseMsisdn(value) ?? value) : null
}

type Panes = {
  /** The thread the reader picked: the URL's ?n=, or the one on its way. */
  selected: string | null
  open: (msisdn: string | null, href: string) => void
}

const PanesContext = createContext<Panes | null>(null)

function usePanes() {
  const panes = useContext(PanesContext)
  if (!panes) throw new Error('PhonePanes is missing')
  return panes
}

export function PhonePanes({
  msisdn,
  list,
  children,
}: {
  /** ?n= as the server rendered it. */
  msisdn: string | null
  list: React.ReactNode
  /** The thread pane's content for `msisdn`. */
  children: React.ReactNode
}) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const current = threadKey(msisdn)
  const [selected, setSelected] = useOptimistic(current)

  function open(next: string | null, href: string) {
    startTransition(() => {
      setSelected(threadKey(next))
      router.push(href, { scroll: false })
    })
  }

  // A different thread is on its way: the old one must not sit there looking
  // like the answer.
  const opening = pending && selected !== current

  return (
    <PanesContext.Provider value={{ selected, open }}>
      <div className="grid h-[calc(100svh-15rem)] min-h-[28rem] overflow-hidden rounded-lg border md:grid-cols-[20rem_minmax(0,1fr)]">
        {/* On a phone the list and the thread take turns; the thread's back
            arrow returns to the list. */}
        <aside
          aria-label="Conversations"
          className={cn('flex min-h-0 flex-col border-r', selected ? 'hidden md:flex' : 'flex')}
        >
          {list}
        </aside>

        <section
          aria-label="Conversation"
          aria-busy={opening || undefined}
          className={cn('min-h-0 flex-col', selected ? 'flex' : 'hidden md:flex')}
        >
          {opening && selected ? <ThreadSkeleton /> : children}
        </section>
      </div>
    </PanesContext.Provider>
  )
}

/** A row in the conversation list: highlights the moment it is clicked. */
export function ConversationLink({
  msisdn,
  href,
  className,
  children,
}: {
  msisdn: string
  href: string
  className?: string
  children: React.ReactNode
}) {
  const { selected, open } = usePanes()
  const active = threadKey(msisdn) === selected

  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? 'page' : undefined}
      // onNavigate only runs for a plain client-side click, so cmd/ctrl-click
      // still opens a new tab.
      onNavigate={(event) => {
        event.preventDefault()
        open(msisdn, href)
      }}
      className={cn(className, active && 'bg-muted')}
    >
      {children}
    </Link>
  )
}

/**
 * The thread header's back arrow (phone only). Goes through the panes so the
 * list comes back at once. Outside PhonePanes it is a plain link.
 */
export function ThreadBackLink({ href, ...props }: React.ComponentProps<'a'> & { href: string }) {
  const panes = useContext(PanesContext)
  return (
    <Link
      {...props}
      href={href}
      scroll={false}
      onNavigate={(event) => {
        if (!panes) return
        event.preventDefault()
        panes.open(null, href)
      }}
    />
  )
}

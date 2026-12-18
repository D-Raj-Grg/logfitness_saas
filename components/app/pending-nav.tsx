'use client'

import Link, { useLinkStatus } from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useTransition,
  type ComponentProps,
  type TransitionStartFunction,
} from 'react'

import { Spinner } from '@/components/app/spinner'
import { cn } from '@/lib/utils'

/**
 * Instant feedback for in-page navigations (tabs, filters, pagers) on server-
 * rendered screens.
 *
 * A `router.push` to the same route with new search params is a transition:
 * React keeps the old screen until the server answers, so without this the
 * click looks ignored. The pieces:
 *
 *   <PendingNavScope>   one transition shared by a filter bar and its results
 *   usePendingNav()     `navigate(href)` / `setParams({...})` inside that
 *                       transition, plus an `optimistic` hook-in so the control
 *                       itself (a tab, a select) moves on the click
 *   <PendingContent>    dims the results with a spinner -- or swaps in a
 *                       `fallback` skeleton -- while the navigation is in flight
 *   <PendingLink>       a <Link> that joins the scope's transition (pagers,
 *                       sort headers); outside a scope it shows an inline
 *                       spinner via useLinkStatus instead
 *
 * Outside a scope, `usePendingNav` keeps its own transition, so a lone control
 * can still show its own spinner.
 *
 * `<SearchScope>` (components/app/url-search) provides this same context, so a
 * <PendingLink> or usePendingNav() inside it drives its <SearchResults>.
 */

type PendingNavContextValue = {
  pending: boolean
  start: TransitionStartFunction
}

export const PendingNavContext = createContext<PendingNavContextValue | null>(null)

export function PendingNavScope({ children }: { children: React.ReactNode }) {
  const [pending, start] = useTransition()
  return <PendingNavContext.Provider value={{ pending, start }}>{children}</PendingNavContext.Provider>
}

/** True while a navigation started inside the nearest scope is in flight. */
export function usePendingNavState() {
  return useContext(PendingNavContext)?.pending ?? false
}

type NavigateOptions = {
  /** replace instead of push (no new history entry). Default push. */
  replace?: boolean
  /** Scroll to top after navigating. Default false: in-page filters keep position. */
  scroll?: boolean
  /**
   * Runs inside the transition, before the navigation: call useOptimistic
   * setters here so the control reflects the click on this frame. The value
   * falls back to the server-rendered prop when the navigation lands.
   */
  optimistic?: () => void
}

type SetParamsOptions = NavigateOptions & {
  /** Params to drop on every change (e.g. `page`). */
  drop?: string[]
}

export function usePendingNav() {
  const scope = useContext(PendingNavContext)
  const [ownPending, ownStart] = useTransition()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()

  const pending = scope ? scope.pending : ownPending
  const start = scope ? scope.start : ownStart

  // What the URL is about to be. Two quick changes (a date, then a branch)
  // must build on each other, not both on the URL still on screen.
  const next = useRef<string | null>(null)
  const current = useRef(searchParams.toString())
  useEffect(() => {
    current.current = searchParams.toString()
    if (!pending) next.current = null
  }, [pending, searchParams])

  function navigate(href: string, { replace = false, scroll = false, optimistic }: NavigateOptions = {}) {
    start(() => {
      optimistic?.()
      if (replace) router.replace(href, { scroll })
      else router.push(href, { scroll })
    })
  }

  /** Set (or, with null / '' , remove) search params on the current path. */
  function setParams(
    changes: Record<string, string | null | undefined>,
    { drop = [], ...options }: SetParamsOptions = {}
  ) {
    const params = new URLSearchParams(next.current ?? current.current)
    for (const key of drop) params.delete(key)
    for (const [key, value] of Object.entries(changes)) {
      if (value === null || value === undefined || value === '') params.delete(key)
      else params.set(key, value)
    }
    const query = params.toString()
    next.current = query
    navigate(query ? `${pathname}?${query}` : pathname, options)
  }

  return { pending, navigate, setParams }
}

/**
 * Wraps the part of the screen a navigation will replace. While it is in
 * flight: with `fallback`, the fallback shows and the children are hidden (not
 * unmounted, so client state survives a cancelled navigation); without one, the
 * children dim and a spinner sits in the top corner.
 *
 * `className` lays out the children (e.g. `flex flex-col gap-6`).
 */
export function PendingContent({
  fallback,
  children,
  className,
}: {
  fallback?: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  const pending = usePendingNavState()

  if (fallback !== undefined) {
    return (
      <div aria-busy={pending} className={className}>
        {pending ? fallback : null}
        <div hidden={pending} className={pending ? undefined : 'contents'}>
          {children}
        </div>
      </div>
    )
  }

  return (
    <div aria-busy={pending} data-pending={pending ? '' : undefined} className="relative">
      <div
        className={cn(
          'transition-opacity duration-150',
          pending && 'pointer-events-none opacity-50 delay-75',
          className
        )}
      >
        {children}
      </div>
      {pending ? (
        <Spinner label="Loading" className="absolute top-2 right-2 size-5" />
      ) : null}
    </div>
  )
}

/**
 * A <Link> for in-page navigations. Inside a scope it runs through the scope's
 * transition, so <PendingContent> reacts; modified clicks (new tab) and the
 * prefetch are untouched. Outside a scope it is a plain Link plus a spinner
 * while it is pending.
 */
export function PendingLink({
  children,
  href,
  replace,
  scroll = false,
  ...props
}: Omit<ComponentProps<typeof Link>, 'href'> & { href: string }) {
  const scope = useContext(PendingNavContext)
  const router = useRouter()

  return (
    <Link
      {...props}
      href={href}
      replace={replace}
      scroll={scroll}
      onNavigate={
        scope
          ? (event) => {
              event.preventDefault()
              scope.start(() => {
                if (replace) router.replace(href, { scroll })
                else router.push(href, { scroll })
              })
            }
          : undefined
      }
    >
      {children}
      {scope ? null : <LinkPendingHint />}
    </Link>
  )
}

/**
 * Zero-width, so it never shifts the link's text or widens a button; the
 * spinner hangs just past the label while the navigation is pending.
 */
function LinkPendingHint() {
  const { pending } = useLinkStatus()
  return (
    <span aria-hidden className="relative inline-block w-0 self-center align-middle">
      {pending ? (
        <Spinner label="Loading" className="absolute top-1/2 left-1 size-3.5 -translate-y-1/2" />
      ) : null}
    </span>
  )
}

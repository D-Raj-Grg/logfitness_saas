'use client'

import { Search } from 'lucide-react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { createContext, useContext, useEffect, useRef, useState, useTransition } from 'react'

import { PendingNavContext, useNextQuery } from '@/components/app/pending-nav'
import { Spinner } from '@/components/app/spinner'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'

/**
 * List search and filters live in the URL so the page stays a Server Component.
 * One <SearchScope> around a page's filter bar and results gives them:
 *   - <SearchBox>      searches as you type, one navigation per pause
 *   - useSearchScope() `navigate` for the filter selects beside it
 *   - <SearchResults>  a skeleton from the first keystroke until rows land
 */

const DELAY_MS = 350

type Scope = {
  /** Set or (with null / '') remove params. Always returns to page 1. */
  navigate: (changes: Record<string, string | null | undefined>) => void
  pending: boolean
  busy: boolean
  setTyping: (typing: boolean) => void
}

const ScopeContext = createContext<Scope | null>(null)

export function useSearchScope() {
  const scope = useContext(ScopeContext)
  if (!scope) throw new Error('SearchScope is missing')
  return scope
}

export function SearchScope({ children }: { children: React.ReactNode }) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const [pending, startTransition] = useTransition()
  const [typing, setTyping] = useState(false)

  // What the URL is about to be. Two quick changes (a filter, then the search
  // box's timer, or a Rows select via usePendingNav) must build on each other,
  // not both on the old URL. Shared through PendingNavContext below.
  const next = useNextQuery(pending)
  // Read through a ref: a timer started before a filter changed still builds on
  // the URL as it is when it fires.
  const current = useRef(searchParams.toString())
  useEffect(() => {
    current.current = searchParams.toString()
  }, [searchParams])

  function navigate(changes: Record<string, string | null | undefined>) {
    const params = new URLSearchParams(next.get() ?? current.current)
    params.delete('page')
    for (const [key, value] of Object.entries(changes)) {
      if (value) params.set(key, value)
      else params.delete(key)
    }
    const query = params.toString()
    next.set(query)
    startTransition(() => {
      router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
    })
  }

  // Shared with <PendingLink> / usePendingNav(), so a pager or sort link inside
  // the scope runs in this transition and <SearchResults> covers it too.
  return (
    <ScopeContext.Provider value={{ navigate, pending, busy: pending || typing, setTyping }}>
      <PendingNavContext.Provider value={{ pending, start: startTransition, next }}>
        {children}
      </PendingNavContext.Provider>
    </ScopeContext.Provider>
  )
}

export function SearchBox({
  q,
  label = 'Search',
  hideLabel = false,
  placeholder,
  id = 'list-search',
  maxLength = 120,
  className,
}: {
  /** The term the server rendered with. */
  q: string
  label?: string
  hideLabel?: boolean
  placeholder: string
  id?: string
  maxLength?: number
  className?: string
}) {
  const { navigate, pending, setTyping } = useSearchScope()
  const [term, setTerm] = useState(q)
  const [sent, setSent] = useState(q)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Nothing waiting and nothing in flight, yet the list was rendered for other
  // text (a link, the branch switcher, a navigation that replaced ours): show
  // what the list is actually filtered by.
  if (!pending && q !== sent && term.trim() === sent) {
    setSent(q)
    setTerm(q)
  }

  function cancel() {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }

  function push(value: string) {
    cancel()
    setTyping(false)
    const cleaned = value.trim()
    if (cleaned === sent) return
    setSent(cleaned)
    navigate({ q: cleaned })
  }

  // Composing text is searched too: Android keyboards "compose" plain English
  // until a space, and the pause already covers half-typed Nepali.
  function change(value: string) {
    setTerm(value)
    cancel()
    setTyping(value.trim() !== sent)
    if (value.trim() === sent) return
    // Clearing the box should answer at once.
    if (value === '') push(value)
    else timer.current = setTimeout(() => push(value), DELAY_MS)
  }

  useEffect(
    () => () => {
      cancel()
      setTyping(false)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )

  return (
    <form
      role="search"
      className={cn('flex min-w-64 flex-1 flex-col gap-2', className)}
      onSubmit={(event) => {
        event.preventDefault()
        push(term)
      }}
    >
      <Label htmlFor={id} className={hideLabel ? 'sr-only' : undefined}>
        {label}
      </Label>
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          id={id}
          type="search"
          value={term}
          placeholder={placeholder}
          maxLength={maxLength}
          autoComplete="off"
          spellCheck={false}
          className="pr-9 pl-9"
          onChange={(event) => change(event.target.value)}
        />
        {pending ? (
          <Spinner label="Searching" className="absolute top-1/2 right-3 -translate-y-1/2" />
        ) : null}
      </div>
    </form>
  )
}

/**
 * Hides the rows (without unmounting them) behind `fallback` while the answer
 * on screen no longer matches what was asked.
 */
export function SearchResults({
  fallback,
  children,
  className,
}: {
  fallback: React.ReactNode
  children: React.ReactNode
  className?: string
}) {
  const { busy } = useSearchScope()
  return (
    <div aria-busy={busy} className={className}>
      {busy ? fallback : null}
      <div hidden={busy} className={busy ? undefined : 'contents'}>
        {children}
      </div>
    </div>
  )
}

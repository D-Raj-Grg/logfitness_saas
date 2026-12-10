'use client'

import { startTransition, useActionState, useEffect, useRef, useState } from 'react'

import {
  checkIn,
  searchMembers,
  type CheckInActionState,
} from '@/app/(app)/check-in/actions'
import { SearchFailed } from '@/components/app/search-failed'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { CheckInResultBanner } from '@/components/attendance/check-in-result'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { useDebouncedSearch } from '@/hooks/use-debounced-search'
import { formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'

type Candidate = Awaited<ReturnType<typeof searchMembers>>['members'][number]

const MIN_TERM = 2
const DEBOUNCE_MS = 200

const findMembers = async (term: string) => (await searchMembers(term)).members

// Hoisted deliberately. React's streaming server renderer hands `useActionState`
// back the initial value it was passed on *every* render pass, so an inline
// `{}` is a new object each time -- the render-phase `handledState !== state`
// check below would then never settle and the page 500s with "Too many
// re-renders". One stable reference makes the check mean what it says.
const INITIAL_STATE: CheckInActionState = {}

/**
 * The whole screen in one box. Type a phone, name, or code; arrow to the right
 * person; press Enter. Nothing else stands between the desk and a check-in,
 * because the PRD budget for the whole interaction is three seconds.
 */
export function CheckInConsole({
  branchId,
  branchName,
  initialTerm,
  canOpenMember = true,
}: {
  /** Null when an owner is looking at every branch; the member's home branch is used then. */
  branchId: string | null
  branchName: string | null
  /**
   * A member code carried over from the member list's "Check in" action, so
   * the search is already narrowed to the person the desk was looking at.
   */
  initialTerm?: string
  /** members.view: passed to the result banner so its links do not bounce. */
  canOpenMember?: boolean
}) {
  const [state, formAction, pending] = useActionState<CheckInActionState, FormData>(
    checkIn,
    INITIAL_STATE
  )

  const search = useDebouncedSearch(findMembers, { delay: DEBOUNCE_MS, minLength: MIN_TERM })
  const [seed, setSeed] = useState(initialTerm)
  const [activeIndex, setActiveIndex] = useState(0)
  const [closed, setClosed] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [handledState, setHandledState] = useState<CheckInActionState | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const focusedFor = useRef<CheckInActionState | null>(null)

  if (seed) {
    setSeed(undefined)
    search.setTerm(seed)
  }

  // A fresh action state means a fresh verdict: show it and empty the box. This
  // is the "adjust state when the input changes" pattern -- an effect here would
  // paint the stale search list for a frame first, which at this speed is a
  // misread waiting to happen. reset() also drops the cached answer, so the
  // next search for the same text reads the balance again.
  if (handledState !== state) {
    setHandledState(state)
    if (state.result) {
      search.reset()
      setActiveIndex(0)
      setClosed(false)
      setDismissed(false)
    }
  }

  // Empty while the answer for the text on screen is still out, so there is
  // never a row from an earlier term to press Enter on.
  const options = search.results ?? []
  const active = Math.min(activeIndex, options.length - 1)
  const open = search.searchable && !closed
  const listed = open && options.length > 0

  // Put the cursor back so the next member can be served without a mouse.
  useEffect(() => {
    if (focusedFor.current === state) return
    focusedFor.current = state
    if (state.result?.ok) inputRef.current?.focus()
  }, [state])

  function changeTerm(next: string) {
    // An emptied box starts over: nothing cached from before may come back.
    if (next.trim().length < MIN_TERM) search.reset()
    search.setTerm(next)
    setActiveIndex(0)
    setClosed(false)
    setDismissed(true)
  }

  function submit(memberId: string, memberBranchId: string, override?: string) {
    const formData = new FormData()
    formData.set('memberId', memberId)
    formData.set('branchId', memberBranchId)
    formData.set('method', 'manual')
    if (override) {
      formData.set('override', 'on')
      formData.set('overrideReason', override)
    }
    // Inside a transition, or `pending` never turns on and a second Enter
    // checks the member in again.
    startTransition(() => formAction(formData))
  }

  function pick(candidate: Candidate | undefined) {
    if (!candidate || pending) return
    submit(candidate.id, branchId ?? candidate.home_branch_id)
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!search.searchable || event.nativeEvent.isComposing) return

    if (event.key === 'Escape') {
      // First Escape closes the list; the next one is the browser's own clear.
      if (!open) return
      event.preventDefault()
      setClosed(true)
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (closed) {
        setClosed(false)
      } else if (options.length > 0) {
        const step = event.key === 'ArrowDown' ? 1 : -1
        setActiveIndex((active + step + options.length) % options.length)
      }
    } else if (event.key === 'Enter') {
      event.preventDefault()
      if (!open) return
      if (search.failed) search.refresh()
      else pick(options[active])
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2">
        <Label htmlFor="check-in-search" className="text-base">
          Check in a member
        </Label>
        <Input
          id="check-in-search"
          ref={inputRef}
          type="search"
          role="combobox"
          aria-expanded={listed}
          aria-controls={listed ? 'check-in-results' : undefined}
          aria-activedescendant={listed ? `check-in-option-${options[active].id}` : undefined}
          aria-autocomplete="list"
          autoFocus
          autoComplete="off"
          placeholder="Phone, name or member ID"
          className="h-14 text-lg md:text-lg"
          value={search.term}
          maxLength={120}
          onChange={(event) => changeTerm(event.target.value)}
          onKeyDown={onKeyDown}
          disabled={pending}
        />
        <p className="text-xs text-muted-foreground">
          {branchName
            ? `Checking in at ${branchName}. Arrow keys to choose, Enter to check in.`
            : 'Every branch selected — each member is checked in at their home branch.'}
        </p>
        <FieldError messages={state.fieldErrors?.branchId} />
        <FieldError messages={state.fieldErrors?.memberId} />
      </div>

      <AuthFormMessage error={state.error} />

      <p role="status" className="sr-only">
        {!open || search.failed
          ? ''
          : search.loading
            ? 'Searching members'
            : options.length === 0
              ? 'Nobody matches that'
              : `${options.length} ${options.length === 1 ? 'match' : 'matches'}`}
      </p>

      {!open ? null : search.loading ? (
        <div aria-hidden className="divide-y overflow-hidden rounded-lg border">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center justify-between gap-4 px-4 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex h-6 items-center">
                  <Skeleton className="h-4 w-40 max-w-full" />
                </div>
                <div className="flex h-4 items-center">
                  <Skeleton className="h-3 w-64 max-w-full" />
                </div>
              </div>
              <Skeleton className="h-5 w-20 shrink-0" />
            </div>
          ))}
        </div>
      ) : search.failed ? (
        <SearchFailed onRetry={() => search.refresh()} className="rounded-lg px-4 py-4" />
      ) : options.length === 0 ? (
        <p className="rounded-lg border px-4 py-6 text-center text-sm text-muted-foreground">
          Nobody matches that. Try a shorter phone prefix.
        </p>
      ) : (
        <ul
          id="check-in-results"
          role="listbox"
          aria-label="Matching members"
          className="divide-y overflow-hidden rounded-lg border"
        >
          {options.map((candidate, index) => (
            <li key={candidate.id} role="none">
              <button
                type="button"
                role="option"
                id={`check-in-option-${candidate.id}`}
                aria-selected={index === active}
                disabled={pending}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => pick(candidate)}
                className={cn(
                  'flex w-full items-center justify-between gap-4 px-4 py-3 text-left transition-colors',
                  'hover:bg-muted/60 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                  index === active && 'bg-muted'
                )}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{candidate.full_name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    <span className="font-mono">{candidate.member_code}</span>
                    {' · '}
                    <span className="tabular-nums">{candidate.phone}</span>
                    {' · '}
                    {candidate.home_branch_name}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  {candidate.due_paisa > 0 ? (
                    <span className="text-sm font-medium tabular-nums text-destructive">
                      {formatMoney(candidate.due_paisa)} due
                    </span>
                  ) : null}
                  <Badge
                    variant={
                      candidate.status === 'active'
                        ? 'default'
                        : candidate.status === 'frozen'
                          ? 'outline'
                          : 'destructive'
                    }
                  >
                    {candidate.current_plan_name ?? 'No plan'}
                  </Badge>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {state.result && !dismissed ? (
        <CheckInResultBanner
          result={state.result}
          pending={pending}
          fieldErrors={state.fieldErrors}
          canOpenMember={canOpenMember}
          onOverride={(reason) =>
            state.result
              ? submit(state.result.member.id, state.result.branch.id, reason)
              : undefined
          }
        />
      ) : null}
    </div>
  )
}

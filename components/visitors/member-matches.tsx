'use client'

import { ArrowDown, ArrowRight } from 'lucide-react'
import Link from 'next/link'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { dismissVisitorMemberMatch, linkVisitorMembers } from '@/app/(app)/visitors/actions'
import { AuthFormMessage } from '@/components/auth/auth-form-message'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import type { RecentVisitorMemberMatch } from '@/lib/db/visitors'
import { daysBetween, formatDate } from '@/lib/format'

const pairOf = (match: RecentVisitorMemberMatch) => `${match.visitor_id}:${match.member_id}`

const firstWord = (name: string) => name.trim().split(/\s+/)[0].toLocaleLowerCase()

const sameFirstName = (match: RecentVisitorMemberMatch) =>
  firstWord(match.visitor_name) === firstWord(match.member_name)

/**
 * The pairs ticked to begin with. A family often shares one number, so only a
 * matching first name is assumed to be the same person, once per visitor.
 */
function likelyPairs(matches: RecentVisitorMemberMatch[]) {
  const byVisitor = new Map<string, string>()
  for (const match of matches) {
    if (!byVisitor.has(match.visitor_id) && sameFirstName(match)) {
      byVisitor.set(match.visitor_id, pairOf(match))
    }
  }
  return new Set(byVisitor.values())
}

function joinedAgo(joinedOn: string, today: string) {
  const days = daysBetween(joinedOn, today)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  return `${days} days ago`
}

/** The text under the "Already members" tab: what the list is and when it empties. */
export function MemberMatchesIntro({ windowDays }: { windowDays: number }) {
  return (
    <p className="text-sm text-muted-foreground">
      These visitors&apos; mobile numbers match a member who joined in the last{' '}
      {windowDays} days. Mark only the same person; families often share a number.
      Not the same person? Say so and that pair is never suggested again. Anything
      left drops off {windowDays} days after the member joined.
    </p>
  )
}

/**
 * Visitors whose number is already a member's, to mark as joined one by one or
 * in a batch.
 */
export function MemberMatches({
  matches: listed,
  today,
  branchNames,
  showBranch,
  windowDays,
}: {
  matches: RecentVisitorMemberMatch[]
  /** MATCH_WINDOW_DAYS, passed in: lib/db is server-only. */
  windowDays: number
  /** The gym's today (YYYY-MM-DD). */
  today: string
  branchNames: Record<string, string>
  showBranch: boolean
}) {
  const [ticked, setTicked] = useState(() => likelyPairs(listed))
  const [busy, setBusy] = useState<Set<string>>(new Set())
  // "Not the same person": pairs on their way out, and pairs already gone. A
  // dismissed pair is hidden at once; the refresh that follows may list the
  // same visitor again against another member on that number, which is a new pair.
  const [dismissing, setDismissing] = useState<Set<string>>(new Set())
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string>()
  const [, startTransition] = useTransition()

  const matches = listed.filter((match) => !dismissed.has(pairOf(match)))

  // A refresh after linking drops the linked rows; only what is still listed counts.
  const chosen = matches.filter((match) => ticked.has(pairOf(match)))
  const visitors = new Set(matches.map((match) => match.visitor_id)).size
  const allTicked = chosen.length > 0 && chosen.length === visitors
  // A link or a dismiss in flight: one at a time, so a pair being dismissed is
  // never linked under it (or the other way round).
  const working = busy.size > 0 || dismissing.size > 0

  function toggle(match: RecentVisitorMemberMatch, on: boolean) {
    const next = new Set(ticked)
    // A visitor joins as one member, so a second tick replaces the first.
    for (const other of matches) {
      if (on && other.visitor_id === match.visitor_id) next.delete(pairOf(other))
    }
    if (on) next.add(pairOf(match))
    else next.delete(pairOf(match))
    setTicked(next)
  }

  function toggleAll(on: boolean) {
    if (!on) return setTicked(new Set())
    // One member per visitor: keep any tick already made, else the first match.
    const next = new Set<string>()
    const done = new Set<string>()
    for (const match of chosen) {
      next.add(pairOf(match))
      done.add(match.visitor_id)
    }
    for (const match of matches) {
      if (done.has(match.visitor_id) || dismissing.has(pairOf(match))) continue
      next.add(pairOf(match))
      done.add(match.visitor_id)
    }
    setTicked(next)
  }

  function dismiss(match: RecentVisitorMemberMatch) {
    const pair = pairOf(match)
    if (working || dismissing.has(pair)) return
    setError(undefined)
    // Out of any batch at once, so "Mark N as joined" never sends it.
    setTicked((prev) => {
      const next = new Set(prev)
      next.delete(pair)
      return next
    })
    setDismissing((prev) => new Set(prev).add(pair))
    startTransition(async () => {
      const result = await dismissVisitorMemberMatch({
        visitorId: match.visitor_id,
        memberId: match.member_id,
      })
      if (result.success) {
        toast.success(
          `Won't suggest ${match.member_name} (${match.member_code}) for ${match.visitor_name} again.`
        )
        setDismissed((prev) => new Set(prev).add(pair))
      } else {
        setError(result.error)
      }
      setDismissing((prev) => {
        const next = new Set(prev)
        next.delete(pair)
        return next
      })
    })
  }

  function link(pairs: string[]) {
    if (pairs.length === 0 || working) return
    setError(undefined)
    setBusy(new Set(pairs))
    startTransition(async () => {
      const formData = new FormData()
      for (const pair of pairs) formData.append('pair', pair)
      const result = await linkVisitorMembers({}, formData)
      if (result.success) {
        toast.success(result.success)
        setTicked((prev) => {
          const next = new Set(prev)
          for (const pair of pairs) next.delete(pair)
          return next
        })
      } else {
        setError(result.error)
      }
      setBusy(new Set())
    })
  }

  if (matches.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        Nothing to review. A visitor shows up here when their mobile number matches a
        member who joined in the last {windowDays} days.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border bg-card px-3 py-2">
        <label className="flex cursor-pointer items-center gap-3 text-sm">
          <Checkbox
            checked={allTicked}
            indeterminate={chosen.length > 0 && !allTicked}
            onCheckedChange={(on) => toggleAll(on)}
            disabled={working}
            aria-label="Select all"
          />
          <span className="tabular-nums">
            {chosen.length === 0
              ? `${visitors} to review`
              : `${chosen.length} of ${visitors} selected`}
          </span>
        </label>
        <Button
          size="sm"
          disabled={working || chosen.length === 0}
          onClick={() => link(chosen.map(pairOf))}
        >
          {busy.size > 1
            ? 'Saving…'
            : chosen.length === 0
              ? 'Mark selected as joined'
              : `Mark ${chosen.length} as joined`}
        </Button>
      </div>

      <AuthFormMessage error={error} />

      <ul className="@container divide-y rounded-lg border">
        {matches.map((match) => {
          const pair = pairOf(match)
          const namesMatch = sameFirstName(match)
          const saving = busy.has(pair)
          const hiding = dismissing.has(pair)
          return (
            <li
              key={pair}
              className="flex items-start gap-3 px-3 py-3 aria-busy:opacity-60"
              aria-busy={hiding || undefined}
            >
              <Checkbox
                className="mt-1"
                checked={ticked.has(pair)}
                onCheckedChange={(on) => toggle(match, on)}
                disabled={working || hiding}
                aria-label={`Select ${match.visitor_name}`}
              />

              <div className="flex min-w-0 flex-1 flex-col gap-2 @3xl:grid @3xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] @3xl:items-center @3xl:gap-4">
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">Visitor</p>
                  <p className="font-medium break-words">{match.visitor_name}</p>
                  <p className="text-sm text-muted-foreground">
                    <span className="tabular-nums select-all">{match.phone}</span>
                    {match.visited_on ? ` · visited ${formatDate(match.visited_on)}` : null}
                    {showBranch && match.branch_id
                      ? ` · ${branchNames[match.branch_id] ?? 'Unknown branch'}`
                      : null}
                  </p>
                </div>

                <ArrowRight
                  aria-hidden
                  className="hidden size-4 text-muted-foreground @3xl:block"
                />
                <ArrowDown aria-hidden className="size-4 text-muted-foreground @3xl:hidden" />

                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">Member</p>
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Link
                      href={`/members/${match.member_id}`}
                      className="font-medium break-words underline-offset-4 hover:underline"
                    >
                      {match.member_name}
                    </Link>
                    {namesMatch ? (
                      <Badge variant="secondary" className="rounded-md">
                        Same first name
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="rounded-md">
                        Different name
                      </Badge>
                    )}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    <span className="tabular-nums">{match.member_code}</span> · joined{' '}
                    <span title={formatDate(match.joined_on)}>
                      {joinedAgo(match.joined_on, today)}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 self-start @3xl:flex-col @3xl:items-stretch @3xl:self-center">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={working || hiding}
                    onClick={() => link([pair])}
                  >
                    {saving && busy.size === 1 ? 'Saving…' : 'Same person, mark joined'}
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground"
                    disabled={working || hiding}
                    onClick={() => dismiss(match)}
                    title="Stops suggesting this member for this visitor. It cannot be undone here."
                  >
                    {hiding ? 'Hiding…' : 'Not the same person'}
                  </Button>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

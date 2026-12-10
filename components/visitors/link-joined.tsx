'use client'

import { useActionState, useState } from 'react'
import { toast } from 'sonner'

import { linkVisitorMembers, type VisitorFormState } from '@/app/(app)/visitors/actions'
import { AuthFormMessage } from '@/components/auth/auth-form-message'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import type { VisitorMemberMatch } from '@/lib/db/visitors'
import { formatDate } from '@/lib/format'

const pairOf = (match: VisitorMemberMatch) => `${match.visitor_id}:${match.member_id}`

const firstWord = (name: string) => name.trim().split(/\s+/)[0].toLocaleLowerCase()

/**
 * The pairs ticked to begin with. A family often shares one number, so only a
 * matching first name is assumed to be the same person, once per visitor.
 */
function likelyPairs(matches: VisitorMemberMatch[]) {
  const byVisitor = new Map<string, string>()
  for (const match of matches) {
    if (
      !byVisitor.has(match.visitor_id) &&
      firstWord(match.visitor_name) === firstWord(match.member_name)
    ) {
      byVisitor.set(match.visitor_id, pairOf(match))
    }
  }
  return new Set(byVisitor.values())
}

/** Visitors whose number is already a member's, offered for marking as joined. */
export function LinkJoinedBanner({ matches }: { matches: VisitorMemberMatch[] }) {
  const [open, setOpen] = useState(false)

  if (matches.length === 0) return null

  const people = new Set(matches.map((match) => match.visitor_id)).size

  return (
    <>
      <div className="flex items-center justify-between gap-3 rounded-lg border bg-card px-4 py-2 text-sm">
        <p>
          {people === 1
            ? '1 person on this list is already a member'
            : `${people} people on this list are already members`}
        </p>
        <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
          Review
        </Button>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Already members</DialogTitle>
            <DialogDescription>
              These mobile numbers match a member. Tick only the same person; families
              often share a number.
            </DialogDescription>
          </DialogHeader>
          {open ? <LinkForm matches={matches} onLinked={() => setOpen(false)} /> : null}
        </DialogContent>
      </Dialog>
    </>
  )
}

function LinkForm({
  matches,
  onLinked,
}: {
  matches: VisitorMemberMatch[]
  onLinked: () => void
}) {
  const [state, formAction, pending] = useActionState<VisitorFormState, FormData>(
    async (prev, formData) => {
      // Toasted here: linking the last match removes the banner and this form.
      const result = await linkVisitorMembers(prev, formData)
      if (result.success) {
        toast.success(result.success)
        onLinked()
      }
      return result
    },
    {}
  )
  const [ticked, setTicked] = useState(() => likelyPairs(matches))

  // A part-finished attempt refreshes the list; only what is still on it counts.
  const chosen = matches.filter((match) => ticked.has(pairOf(match)))

  function toggle(match: VisitorMemberMatch, on: boolean) {
    const next = new Set(ticked)
    // A visitor joins as one member, so a second tick replaces the first.
    for (const other of matches) {
      if (on && other.visitor_id === match.visitor_id) next.delete(pairOf(other))
    }
    if (on) next.add(pairOf(match))
    else next.delete(pairOf(match))
    setTicked(next)
  }

  return (
    <form action={formAction} className="flex flex-col gap-4">
      {chosen.map((match) => (
        <input key={pairOf(match)} type="hidden" name="pair" value={pairOf(match)} />
      ))}

      <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border">
        {matches.map((match) => (
          <li key={pairOf(match)}>
            <label className="flex cursor-pointer items-start gap-3 px-3 py-2">
              <Checkbox
                className="mt-0.5"
                checked={ticked.has(pairOf(match))}
                onCheckedChange={(on) => toggle(match, on)}
              />
              <span className="min-w-0">
                <span className="block font-medium">
                  {match.visitor_name} → {match.member_name}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {match.member_code} · joined {formatDate(match.joined_on)}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>

      <AuthFormMessage error={state.error} />

      <DialogFooter>
        <Button type="submit" disabled={pending || chosen.length === 0}>
          {pending ? 'Saving…' : `Mark ${chosen.length} as joined`}
        </Button>
      </DialogFooter>
    </form>
  )
}

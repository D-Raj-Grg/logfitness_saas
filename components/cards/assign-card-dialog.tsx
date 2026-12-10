'use client'

import { useState } from 'react'
import { toast } from 'sonner'

import {
  assignCardToMember,
  searchMembersForCard,
  type CardFormState,
  type CardMemberHit,
} from '@/app/(app)/cards/actions'
import { AuthFormMessage } from '@/components/auth/auth-form-message'
import { SearchFailed } from '@/components/app/search-failed'
import { CardUidPicker, useCardUidPicker } from '@/components/cards/card-uid-picker'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import { cardLabel } from '@/lib/cards/card-no'
import type { UnassignedCardScan } from '@/lib/db/member-cards'
import { cn } from '@/lib/utils'
import { useDebouncedSearch } from '@/hooks/use-debounced-search'
import { useDismissibleActionState } from '@/hooks/use-dismissible-action-state'

const findMembers = async (term: string) => (await searchMembersForCard(term)).members

/**
 * Hand a free, chip-linked card to a member from the card list: find them
 * the way the check-in box does (phone, name, or code), pick, confirm. A
 * member who already holds a card needs "Replace" ticked, or the RPC refuses.
 */
export function AssignCardDialog({
  cardNo,
  needsChip = false,
  scans = [],
}: {
  cardNo: number
  /** The card has no chip linked yet: the dialog also asks for the chip and links it. */
  needsChip?: boolean
  scans?: UnassignedCardScan[]
}) {
  const [open, setOpen] = useState(false)
  const picker = useCardUidPicker(scans)
  const search = useDebouncedSearch(findMembers)
  const hits = search.results ?? []
  const [picked, setPicked] = useState<CardMemberHit | null>(null)
  const [replace, setReplace] = useState(false)
  const [state, formAction, pending, dismiss] = useDismissibleActionState<CardFormState>(
    async (prev, formData) => {
      const result = await assignCardToMember(prev, formData)
      if (result.success) {
        toast.success(result.success)
        setOpen(false)
      }
      return result
    },
    {}
  )

  function onTermChange(next: string) {
    search.setTerm(next)
    setPicked(null)
  }

  function onOpenChange(next: boolean) {
    dismiss()
    picker.reset()
    // A reopened dialog asks again: who holds a card may have changed.
    search.reset()
    setPicked(null)
    setReplace(false)
    setOpen(next)
  }

  const label = cardLabel(cardNo)
  const holdsCard = Boolean(picked?.card_no)

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>Assign to member</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form action={formAction} className="flex flex-col gap-4">
          <input type="hidden" name="cardNo" value={cardNo} />
          <input type="hidden" name="memberId" value={picked?.id ?? ''} />
          <input type="hidden" name="replace" value={replace ? 'true' : 'false'} />
          {needsChip ? <input type="hidden" name="cardUid" value={picker.cardUid} /> : null}

          <DialogHeader>
            <DialogTitle>Assign {label}</DialogTitle>
            <DialogDescription>
              Find the member who is taking this card.
              {needsChip ? ' Tap it on a reader and pick the tap to link its chip. ' : ' '}
              Door access then follows their membership status and dues.
            </DialogDescription>
          </DialogHeader>

          <AuthFormMessage error={state.error} />

          <div className="flex flex-col gap-2">
            <Label htmlFor={`assign-member-${cardNo}`}>Member</Label>
            <Input
              id={`assign-member-${cardNo}`}
              type="search"
              value={search.term}
              onChange={(event) => onTermChange(event.target.value)}
              placeholder="Phone, name, or member code"
              autoComplete="off"
              maxLength={120}
            />
            <p role="status" className="sr-only">
              {picked || !search.searchable || search.failed
                ? ''
                : search.loading
                  ? 'Searching members'
                  : hits.length === 0
                    ? 'No members match'
                    : `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}`}
            </p>

            {picked ? (
              <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/40 px-3 py-2 text-sm">
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{picked.full_name}</span>
                  <span className="text-xs text-muted-foreground">
                    <span className="font-mono">{picked.member_code}</span> ·{' '}
                    <span className="tabular-nums">{picked.phone}</span>
                    {picked.card_no ? ` · holds ${cardLabel(picked.card_no)}` : ''}
                  </span>
                </span>
                <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(null)}>
                  Change
                </Button>
              </div>
            ) : !search.searchable ? null : search.loading ? (
              <div aria-hidden className="flex flex-col divide-y rounded-md border">
                {[0, 1, 2].map((row) => (
                  <div key={row} className="flex flex-col gap-0.5 px-3 py-2">
                    <div className="flex h-5 items-center">
                      <Skeleton className="h-3.5 w-36" />
                    </div>
                    <div className="flex h-4 items-center">
                      <Skeleton className="h-3 w-48" />
                    </div>
                  </div>
                ))}
              </div>
            ) : search.failed ? (
              <SearchFailed onRetry={() => search.refresh()} />
            ) : hits.length === 0 ? (
              <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
                No members match.
              </p>
            ) : (
              <div
                role="listbox"
                aria-label="Matching members"
                className="flex max-h-56 flex-col divide-y overflow-y-auto rounded-md border"
              >
                {hits.map((hit) => (
                  <button
                    key={hit.id}
                    type="button"
                    role="option"
                    aria-selected={false}
                    onClick={() => setPicked(hit)}
                    className={cn(
                      'flex flex-col items-start gap-0.5 px-3 py-2 text-left text-sm hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none'
                    )}
                  >
                    <span className="font-medium">{hit.full_name}</span>
                    <span className="text-xs text-muted-foreground">
                      <span className="font-mono">{hit.member_code}</span> ·{' '}
                      <span className="tabular-nums">{hit.phone}</span>
                      {hit.card_no ? ` · holds ${cardLabel(hit.card_no)}` : ''}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {needsChip ? (
            <CardUidPicker scans={scans} picker={picker} idPrefix={`assign-${cardNo}`} />
          ) : null}

          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <Checkbox
              checked={replace}
              onCheckedChange={(checked) => setReplace(checked === true)}
            />
            Replace their existing card
            {holdsCard ? (
              <span className="text-xs text-muted-foreground">(they hold one now)</span>
            ) : null}
          </label>

          <DialogFooter>
            <Button
              type="submit"
              disabled={
                pending || !picked || (needsChip && !picker.cardUid) || (holdsCard && !replace)
              }
            >
              {pending ? 'Assigning...' : `Assign ${label}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

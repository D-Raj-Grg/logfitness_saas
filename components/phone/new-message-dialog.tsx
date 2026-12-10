'use client'

import { PenSquare } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useActionState, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import {
  searchPhoneRecipients,
  sendNewMessage,
  type PhoneActionState,
  type PhoneRecipient,
} from '@/app/(app)/phone/actions'
import { SearchFailed } from '@/components/app/search-failed'
import { FieldError } from '@/components/auth/auth-form-message'
import { PHONE_MAX_CHARS, SmsCounter } from '@/components/phone/sms-counter'
import { Button } from '@/components/ui/button'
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
import { Textarea } from '@/components/ui/textarea'
import { useDebouncedSearch } from '@/hooks/use-debounced-search'
import { phoneThreadHref } from '@/lib/phone/format'
import { smsLength } from '@/lib/phone/sms-length'

// Names are looked up only when the box holds letters; a number is used as typed.
const isName = (term: string) => term.length <= 40 && !/^[+\d\s-]+$/.test(term)

/**
 * Write to a number, or to a member found by typing their name. Sends through
 * phone_send (SIM first, gateway fallback, like every SMS), then opens the thread.
 */
export function NewMessageDialog() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const search = useDebouncedSearch(searchPhoneRecipients, { accepts: isName })
  const [body, setBody] = useState('')
  const [picked, setPicked] = useState<PhoneRecipient | null>(null)
  const [state, formAction, pending] = useActionState<PhoneActionState, FormData>(
    sendNewMessage,
    {}
  )
  const seen = useRef<PhoneActionState | null>(null)

  useEffect(() => {
    if (seen.current === state) return
    seen.current = state
    if (state.success && state.to) {
      toast.success(state.success)
      router.push(phoneThreadHref(state.to), { scroll: false })
    }
  }, [state, router])

  // A successful send closes the dialog and clears it for next time.
  const [handled, setHandled] = useState(state)
  if (handled !== state) {
    setHandled(state)
    if (state.success) {
      setOpen(false)
      search.reset()
      setBody('')
      setPicked(null)
    }
  }

  const matches = search.results ?? []
  const searching = !picked && search.searchable
  const showMatches = searching && matches.length > 0

  function onOpenChange(next: boolean) {
    setOpen(next)
    // The draft survives a close, but its matches are looked up afresh.
    if (next && !picked) search.refresh()
  }

  const tooLong = smsLength(body).chars > PHONE_MAX_CHARS

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger render={<Button size="sm" />}>
        <PenSquare aria-hidden />
        New message
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form action={formAction} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>New message</DialogTitle>
            <DialogDescription>
              Goes out from the gym SIM, or the gateway if the SIM is offline.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-2">
            <Label htmlFor="phone-new-to">To</Label>
            <input type="hidden" name="to" value={picked ? picked.phone : search.term} />
            <Input
              id="phone-new-to"
              value={picked ? `${picked.name} (${picked.phone})` : search.term}
              maxLength={40}
              onChange={(event) => {
                setPicked(null)
                search.setTerm(event.target.value)
              }}
              placeholder="98XXXXXXXX or a member's name"
              autoComplete="off"
              aria-invalid={state.fieldErrors?.to ? true : undefined}
              aria-controls={showMatches ? 'phone-new-matches' : undefined}
              aria-expanded={showMatches}
              role="combobox"
              aria-autocomplete="list"
              required
            />
            <p role="status" className="sr-only">
              {!searching || search.failed
                ? ''
                : search.loading
                  ? 'Searching members'
                  : matches.length === 0
                    ? 'No members match'
                    : `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`}
            </p>
            {!searching ? null : search.loading ? (
              <div aria-hidden className="flex flex-col overflow-hidden rounded-md border">
                {[0, 1, 2].map((row) => (
                  <div key={row} className="flex h-9 items-center justify-between gap-3 px-3">
                    <Skeleton className="h-3.5 w-36" />
                    <Skeleton className="h-3 w-20" />
                  </div>
                ))}
              </div>
            ) : search.failed ? (
              <SearchFailed onRetry={() => search.refresh()} />
            ) : matches.length === 0 ? (
              <p className="rounded-md border border-dashed px-3 py-2 text-sm text-muted-foreground">
                No members match. You can type a number instead.
              </p>
            ) : (
              <ul
                id="phone-new-matches"
                role="listbox"
                aria-label="Members"
                className="flex flex-col overflow-hidden rounded-md border"
              >
                {matches.map((match) => (
                  <li key={match.id} role="none">
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:bg-muted"
                      onClick={() => setPicked(match)}
                    >
                      <span className="truncate font-medium">{match.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        {match.phone}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <FieldError messages={state.fieldErrors?.to} />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="phone-new-body">Message</Label>
            <Textarea
              id="phone-new-body"
              name="body"
              rows={4}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              aria-describedby="phone-new-count"
              aria-invalid={tooLong || state.fieldErrors?.body ? true : undefined}
              required
            />
            <SmsCounter text={body} id="phone-new-count" />
            <FieldError messages={state.fieldErrors?.body} />
          </div>

          {state.error && !state.fieldErrors ? (
            <p role="alert" className="text-sm text-destructive">
              {state.error}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="submit"
              disabled={pending || tooLong || !body.trim() || !(picked || search.term.trim())}
            >
              {pending ? 'Sending…' : 'Send'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

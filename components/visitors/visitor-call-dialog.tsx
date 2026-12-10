'use client'

import { useActionState, useState } from 'react'
import { toast } from 'sonner'

import { logVisitorCall, type VisitorFormState } from '@/app/(app)/visitors/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { VisitorRow } from '@/lib/db/visitors'
import { addDays } from '@/lib/format'

const OUTCOMES = [
  { value: 'no_answer', label: 'No answer' },
  { value: 'coming', label: 'Will visit' },
  { value: 'call_later', label: 'Call later' },
  { value: 'not_interested', label: 'Not interested' },
] as const

type Outcome = (typeof OUTCOMES)[number]['value']

const QUICK_DAYS = [
  { days: 1, label: 'Tomorrow' },
  { days: 3, label: 'In 3 days' },
  { days: 7, label: 'Next week' },
]

/** What happened on the call, in a few taps. */
export function VisitorCallButton({
  visitor,
  today,
}: {
  visitor: VisitorRow
  today: string
}) {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        Log call
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Call with {visitor.full_name}</DialogTitle>
            <DialogDescription>
              <a href={`tel:${visitor.phone}`} className="tabular-nums underline">
                {visitor.phone}
              </a>
            </DialogDescription>
          </DialogHeader>
          {/* Mounted only while open, so every call starts from a blank form. */}
          {open ? (
            <CallForm visitorId={visitor.id} today={today} onSaved={() => setOpen(false)} />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}

function CallForm({
  visitorId,
  today,
  onSaved,
}: {
  visitorId: string
  today: string
  onSaved: () => void
}) {
  const [state, formAction, pending] = useActionState<VisitorFormState, FormData>(
    async (prev, formData) => {
      // Toasted here: saving can move this row off the list and unmount the form.
      const result = await logVisitorCall(prev, formData)
      if (result.success) {
        toast.success(result.success)
        onSaved()
      }
      return result
    },
    {}
  )
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const [note, setNote] = useState('')
  // null until a day is picked, so the default can follow the outcome.
  const [picked, setPicked] = useState<string | null>(null)

  const followUpOn = picked ?? (outcome === 'no_answer' ? addDays(today, 1) : '')

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="visitorId" value={visitorId} />
      <input type="hidden" name="outcome" value={outcome ?? ''} />

      <div role="group" aria-label="What happened" className="grid grid-cols-2 gap-2">
        {OUTCOMES.map((option) => (
          <Button
            key={option.value}
            type="button"
            variant={outcome === option.value ? 'default' : 'outline'}
            className="h-12"
            aria-pressed={outcome === option.value}
            onClick={() => setOutcome(option.value)}
          >
            {option.label}
          </Button>
        ))}
      </div>
      <FieldError messages={state.fieldErrors?.outcome} />

      <div className="flex flex-col gap-2">
        <Label htmlFor="call-note">Note (optional)</Label>
        <Input
          id="call-note"
          name="note"
          maxLength={200}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <FieldError messages={state.fieldErrors?.note} />
      </div>

      {outcome === 'not_interested' ? null : (
        <div className="flex flex-col gap-2">
          <Label htmlFor="call-follow-up">Call again on (3 days if left empty)</Label>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_DAYS.map(({ days, label }) => {
              const date = addDays(today, days)
              return (
                <Button
                  key={days}
                  type="button"
                  size="sm"
                  variant={followUpOn === date ? 'secondary' : 'ghost'}
                  aria-pressed={followUpOn === date}
                  onClick={() => setPicked(date)}
                >
                  {label}
                </Button>
              )
            })}
          </div>
          <Input
            id="call-follow-up"
            name="followUpOn"
            type="date"
            min={today}
            value={followUpOn}
            onChange={(event) => setPicked(event.target.value)}
          />
          <FieldError messages={state.fieldErrors?.followUpOn} />
        </div>
      )}

      <AuthFormMessage error={state.error} />

      <DialogFooter>
        <Button type="submit" disabled={!outcome || pending}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </DialogFooter>
    </form>
  )
}

'use client'

import { unstable_rethrow } from 'next/navigation'
import { useActionState, useRef, useState } from 'react'
import { toast } from 'sonner'

import { addNote, markNoteDone, type NoteState } from '@/app/(app)/members/[id]/note-actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { addDays } from '@/lib/format'

const QUICK_CHOICES = [
  { label: 'Tomorrow', days: 1 },
  { label: 'In 3 days', days: 3 },
  { label: 'Next week', days: 7 },
]

const OFFLINE = 'Could not reach the server. Check the connection and try again.'

export function AddNoteForm({ memberId, today }: { memberId: string; today: string }) {
  const [body, setBody] = useState('')
  const [followUpOn, setFollowUpOn] = useState('')
  // `pending` only disables the button after a re-render; this stops a second
  // submit in the same instant from saving the note twice.
  const busy = useRef(false)

  const [state, formAction, pending] = useActionState<NoteState, FormData>(
    async (prev, formData) => {
      try {
        const result = await addNote(prev, formData)
        // Cleared only once saved, so a failure keeps what was typed.
        if (result.success) {
          toast.success('Note saved.')
          setBody('')
          setFollowUpOn('')
        }
        return result
      } catch (error) {
        unstable_rethrow(error)
        return { error: OFFLINE }
      } finally {
        busy.current = false
      }
    },
    {}
  )

  return (
    <form
      action={formAction}
      onSubmit={(event) => {
        if (busy.current) event.preventDefault()
        else busy.current = true
      }}
      className="flex flex-col gap-2 rounded-lg border bg-card p-3 transition-colors focus-within:border-primary/60"
    >
      <input type="hidden" name="memberId" value={memberId} />
      <AuthFormMessage error={state.error} />

      <Textarea
        name="body"
        aria-label="Add a note"
        rows={1}
        // The card's own edge shows focus; a second box inside it is noise.
        // One line until typed in, then it grows with the text. A browser that
        // cannot size to content keeps the taller box instead.
        className="max-h-48 min-h-0 not-supports-[field-sizing:content]:min-h-16 rounded-none border-0 bg-transparent px-0 py-0 focus-visible:bg-transparent focus-visible:ring-0 dark:bg-transparent"
        placeholder="Add a note, e.g. called, will pay Friday"
        value={body}
        onChange={(event) => setBody(event.target.value)}
        readOnly={pending}
        required
        maxLength={500}
      />
      <FieldError messages={state.fieldErrors?.body} />

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted-foreground">Follow up</span>
        {QUICK_CHOICES.map((choice) => {
          const date = addDays(today, choice.days)
          const chosen = followUpOn === date
          return (
            <Button
              key={choice.days}
              type="button"
              size="sm"
              variant={chosen ? 'secondary' : 'ghost'}
              aria-pressed={chosen}
              onClick={() => setFollowUpOn(chosen ? '' : date)}
            >
              {choice.label}
            </Button>
          )
        })}
        <Input
          type="date"
          name="followUpOn"
          aria-label="Follow-up date"
          min={today}
          value={followUpOn}
          onChange={(event) => setFollowUpOn(event.target.value)}
          className="h-8 w-auto"
        />
        <Button type="submit" size="sm" className="ml-auto" disabled={pending || !body.trim()}>
          {pending ? 'Saving...' : 'Save note'}
        </Button>
      </div>
      <FieldError messages={state.fieldErrors?.followUpOn} />
    </form>
  )
}

export function FollowUpDoneButton({ memberId, noteId }: { memberId: string; noteId: string }) {
  const [state, formAction, pending] = useActionState<NoteState, FormData>(
    async (prev, formData) => {
      try {
        const result = await markNoteDone(prev, formData)
        // Toasted here: a done follow-up leaves the list, and this button with it.
        if (result.success) toast.success('Follow-up marked done.')
        return result
      } catch (error) {
        unstable_rethrow(error)
        return { error: OFFLINE }
      }
    },
    {}
  )

  return (
    <form action={formAction} className="flex shrink-0 flex-col items-end gap-1">
      <input type="hidden" name="memberId" value={memberId} />
      <input type="hidden" name="noteId" value={noteId} />
      <Button type="submit" size="sm" variant="outline" disabled={pending}>
        {pending ? 'Saving...' : 'Done'}
      </Button>
      {state.error ? (
        <p role="status" className="max-w-48 text-right text-xs text-destructive">
          {state.error}
        </p>
      ) : null}
    </form>
  )
}

'use client'

import { SendHorizontal } from 'lucide-react'
import { useActionState, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

import { replyToThread, type PhoneActionState } from '@/app/(app)/phone/actions'
import { PHONE_MAX_CHARS, SmsCounter } from '@/components/phone/sms-counter'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { useSuccessToast } from '@/hooks/use-success-toast'
import { smsLength } from '@/lib/phone/sms-length'

/**
 * Reply box under an open thread. Enter sends, Shift+Enter is a new line, the
 * way every chat box works; the counter shows characters and SMS parts.
 */
export function ThreadComposer({ msisdn, canSend }: { msisdn: string; canSend: boolean }) {
  const [state, formAction, pending] = useActionState<PhoneActionState, FormData>(
    replyToThread,
    {}
  )
  const [body, setBody] = useState('')
  const formRef = useRef<HTMLFormElement>(null)
  const seen = useRef<PhoneActionState | null>(null)
  // Cleared only once the send is accepted, so a refused message is not lost.
  // Adjusted during render rather than in an effect: React's pattern for
  // state that follows a prop.
  const [handled, setHandled] = useState(state)
  if (handled !== state) {
    setHandled(state)
    if (state.success) setBody('')
  }

  useEffect(() => {
    if (seen.current === state) return
    seen.current = state
    if (state.error) toast.error(state.error)
  }, [state])
  useSuccessToast(state)

  const chars = smsLength(body).chars
  const empty = body.trim().length === 0
  const tooLong = chars > PHONE_MAX_CHARS

  if (!canSend) {
    return (
      <p className="border-t px-4 py-3 text-xs text-muted-foreground">
        Replies go to Nepali mobile numbers only. This sender cannot be answered by SMS.
      </p>
    )
  }

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-1.5 border-t p-3">
      <input type="hidden" name="to" value={msisdn} />
      <div className="flex items-end gap-2">
        <label htmlFor="phone-reply" className="sr-only">
          Message
        </label>
        <Textarea
          id="phone-reply"
          name="body"
          rows={2}
          value={body}
          onChange={(event) => setBody(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              if (!empty && !tooLong && !pending) formRef.current?.requestSubmit()
            }
          }}
          placeholder="Write a reply"
          aria-describedby="phone-reply-count"
          aria-invalid={tooLong || undefined}
          className="max-h-40 min-h-10 flex-1 resize-none"
        />
        <Button
          type="submit"
          size="icon"
          disabled={empty || tooLong || pending}
          aria-label={pending ? 'Sending' : 'Send'}
        >
          <SendHorizontal aria-hidden />
        </Button>
      </div>
      <SmsCounter text={body} id="phone-reply-count" />
    </form>
  )
}

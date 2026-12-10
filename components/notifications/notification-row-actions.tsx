'use client'

import { useActionState, useEffect } from 'react'
import { toast } from 'sonner'

import {
  resendNotification,
  sendNewPinMessage,
  stopNotification,
  type NotificationActionState,
} from '@/app/(app)/notifications/actions'
import { Button } from '@/components/ui/button'
import type { NotificationStatus } from '@/lib/db/notifications'

const RESENDABLE: NotificationStatus[] = ['failed', 'cancelled', 'skipped']

/**
 * Success is toasted inside the action: under a status filter the row leaves
 * the list in the same render the answer arrives, taking its effects with it.
 */
function toasted(
  action: (
    previous: NotificationActionState,
    formData: FormData
  ) => Promise<NotificationActionState>
) {
  return async (previous: NotificationActionState, formData: FormData) => {
    const result = await action(previous, formData)
    if (result.success) toast.success(result.success)
    return result
  }
}

/**
 * A row's own actions. These were plain forms posting a void action, which
 * meant a refusal -- a manager resending a message raised at a branch they do
 * not cover -- looked identical to success: the page simply did not change.
 */
export function NotificationRowActions({
  notificationId,
  status,
  pinKind = null,
}: {
  notificationId: string
  status: NotificationStatus
  /** App invite / Forgot PIN: the body has its PIN blanked once final, so it
   *  cannot be re-queued; the button makes a new PIN and a new message. */
  pinKind?: 'invite' | 'reset' | null
}) {
  const [resendState, resendAction, resending] = useActionState<
    NotificationActionState,
    FormData
  >(toasted(pinKind ? sendNewPinMessage : resendNotification), {})
  const [cancelState, cancelAction, cancelling] = useActionState<
    NotificationActionState,
    FormData
  >(toasted(stopNotification), {})

  useEffect(() => {
    if (resendState.error) toast.error(resendState.error)
  }, [resendState])

  useEffect(() => {
    if (cancelState.error) toast.error(cancelState.error)
  }, [cancelState])

  return (
    <div className="flex justify-end gap-1">
      {RESENDABLE.includes(status) ? (
        <form action={resendAction}>
          <input type="hidden" name="notificationId" value={notificationId} />
          <Button type="submit" variant="outline" size="sm" disabled={resending}>
            {resending
              ? 'Sending...'
              : pinKind === 'invite'
                ? 'Send new invite'
                : pinKind === 'reset'
                  ? 'Send new PIN'
                  : 'Send again'}
          </Button>
        </form>
      ) : null}

      {status === 'queued' ? (
        <form action={cancelAction}>
          <input type="hidden" name="notificationId" value={notificationId} />
          <Button type="submit" variant="ghost" size="sm" disabled={cancelling}>
            {cancelling ? 'Cancelling...' : 'Cancel'}
          </Button>
        </form>
      ) : null}
    </div>
  )
}

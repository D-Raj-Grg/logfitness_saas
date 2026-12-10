'use client'

import { useActionState, useState } from 'react'

import {
  markMemberLeft,
  reactivateMember,
  type MemberFormState,
} from '@/app/(app)/members/actions'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { ReasonField } from '@/components/forms/reason-field'
import { Button } from '@/components/ui/button'
import { useSuccessToast } from '@/hooks/use-success-toast'

/**
 * Mark-as-left and Reactivate for the profile header. Both are destructive
 * enough to confirm: leaving cancels the live membership, and reactivating
 * reopens the record.
 */
export function MemberStatusActions({
  memberId,
  fullName,
  left,
  open: controlledOpen,
  onOpenChange,
}: {
  memberId: string
  fullName: string
  left: boolean
  /** Pass both to open the dialog from elsewhere (a menu); no button is drawn. */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [ownOpen, setOwnOpen] = useState(false)
  const controlled = controlledOpen !== undefined
  const open = controlled ? controlledOpen : ownOpen
  const setOpen = (next: boolean) => (controlled ? onOpenChange?.(next) : setOwnOpen(next))
  const [state, formAction, pending] = useActionState<MemberFormState, FormData>(
    async (prev, formData) => {
      const result = await (left ? reactivateMember : markMemberLeft)(prev, formData)
      // The page revalidates behind the dialog, so on success it can simply
      // close; an error stays visible inside it.
      if (result.success) setOpen(false)
      return result
    },
    {}
  )
  useSuccessToast(state)

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      {controlled ? null : (
        <AlertDialogTrigger
          render={<Button variant={left ? 'outline' : 'destructive'} size="sm" />}
        >
          {left ? 'Reactivate' : 'Mark as left'}
        </AlertDialogTrigger>
      )}
      <AlertDialogContent>
        <form action={formAction} className="flex flex-col gap-4">
          <input type="hidden" name="memberId" value={memberId} />
          <AlertDialogHeader>
            <AlertDialogTitle>
              {left ? `Reactivate ${fullName}?` : `Mark ${fullName} as left?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {left
                ? 'Their record reopens. They will show as expired until a new plan is assigned.'
                : 'Any active membership is cancelled and they drop out of the active list. History and dues are kept.'}
            </AlertDialogDescription>
          </AlertDialogHeader>

          {left ? null : (
            <ReasonField
              id="leave-reason"
              presets={[
                'Moved away',
                'Joined another gym',
                'Too expensive',
                'Injury or illness',
              ]}
            />
          )}

          {state.error ? <p className="text-sm text-destructive">{state.error}</p> : null}

          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              type="submit"
              variant={left ? 'default' : 'destructive'}
              disabled={pending}
            >
              {pending
                ? 'Working...'
                : left
                  ? 'Reactivate'
                  : 'Mark as left'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  )
}

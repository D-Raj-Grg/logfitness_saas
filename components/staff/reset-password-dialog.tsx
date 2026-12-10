'use client'

import { useActionState, useEffect, useState } from 'react'
import { toast } from 'sonner'

import { resetStaffPassword, type StaffFormState } from '@/app/(app)/staff/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { StaffListRow } from '@/components/staff/staff-table'

/** The long "linked an existing account, emailed a reset link instead" result. */
function isLinkedNotice(message: string) {
  return message.includes('already had an account')
}

function ResetPasswordForm({
  row,
  onDone,
}: {
  row: StaffListRow
  onDone: () => void
}) {
  const [state, formAction, pending] = useActionState<StaffFormState, FormData>(
    async (prev, formData) => {
      const result = await resetStaffPassword(prev, formData)
      if (result.success && !isLinkedNotice(result.success)) toast.success(result.success)
      return result
    },
    {}
  )
  // The password they typed was not set, so that explanation stays on screen
  // until they close the dialog.
  const linkedNotice =
    state.success && isLinkedNotice(state.success) ? state.success : undefined

  useEffect(() => {
    if (state.success && !isLinkedNotice(state.success)) onDone()
  }, [state, onDone])

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="staffId" value={row.id} />

      <AuthFormMessage error={state.error} notice={linkedNotice} />

      <div className="flex flex-col gap-2">
        <Label htmlFor={`password-${row.id}`}>New password</Label>
        <Input
          id={`password-${row.id}`}
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
        />
        <FieldError messages={state.fieldErrors?.password} />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={`confirm-${row.id}`}>Confirm password</Label>
        <Input
          id={`confirm-${row.id}`}
          name="confirm"
          type="password"
          autoComplete="new-password"
          minLength={8}
          required
        />
        <FieldError messages={state.fieldErrors?.confirm} />
      </div>

      <p className="text-sm text-muted-foreground">
        {row.status === 'invited'
          ? 'Share this password with them directly. They can sign in with it straight away, no email needed.'
          : 'Share the new password with them directly. Their old one stops working immediately.'}
      </p>

      <div>
        <Button type="submit" disabled={pending || Boolean(state.success)}>
          {pending ? 'Saving...' : row.status === 'invited' ? 'Activate' : 'Set password'}
        </Button>
      </div>
    </form>
  )
}

export function ResetPasswordDialog({ row }: { row: StaffListRow }) {
  const [open, setOpen] = useState(false)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="sm" />}>
        {row.status === 'invited' ? 'Activate' : 'Reset password'}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {row.status === 'invited' ? 'Activate' : 'Reset password for'} {row.full_name}
          </DialogTitle>
          <DialogDescription>
            {row.status === 'invited'
              ? 'They have not signed up yet. This creates their account now with the password you choose and marks them Active, so nobody has to wait for an email.'
              : 'Use this when they have forgotten it. They can change it again themselves from the sign-in page.'}
          </DialogDescription>
        </DialogHeader>
        {/* Keyed so a reopened dialog starts clean, not with a stale result. */}
        {open ? (
          <ResetPasswordForm key={row.id} row={row} onDone={() => setOpen(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

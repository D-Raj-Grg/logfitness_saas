'use client'

import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { dismissPinResetRequest, sendMemberPinSms } from '@/app/(app)/members/pin-reset-actions'
import { AuthFormMessage } from '@/components/auth/auth-form-message'
import { MemberPinControls } from '@/components/members/member-pin-controls'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

/** Text a new PIN to the phone on the member's record, after a confirm. */
function SendPinSmsDialog({
  memberId,
  fullName,
  phone,
}: {
  memberId: string
  fullName: string
  phone: string | null
}) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function send() {
    setError(null)
    startTransition(async () => {
      const result = await sendMemberPinSms(memberId)
      if (!result.ok) {
        setError(result.error)
        return
      }
      setOpen(false)
      toast.success(`New PIN queued by SMS to ${result.to}. If it does not arrive, the request comes back here.`)
    })
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setError(null)
        setOpen(next)
      }}
    >
      <AlertDialogTrigger
        render={<Button size="sm" disabled={!phone} title={phone ? undefined : 'No phone on the record'} />}
      >
        Send new PIN by SMS
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Send {fullName} a new PIN?</AlertDialogTitle>
          <AlertDialogDescription>
            Text a new PIN to <span className="tabular-nums">{phone}</span>? Their old PIN stops
            working.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AuthFormMessage error={error ?? undefined} />
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          {/* A plain button: the dialog stays open until the RPC answers, so a
              refusal ("No mobile number on file") shows here. */}
          <Button type="button" disabled={pending} onClick={send}>
            {pending ? 'Sending...' : 'Send new PIN'}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function DismissButton({ requestId }: { requestId: string }) {
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={() => {
          setError(null)
          startTransition(async () => {
            const result = await dismissPinResetRequest(requestId)
            if (!result.ok) setError(result.error)
            else toast.success('Request dismissed.')
          })
        }}
      >
        {pending ? 'Saving...' : 'Dismiss'}
      </Button>
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  )
}

/**
 * The desk's three answers to "I forgot my app PIN": text a new one, generate
 * one to hand over in person (the member PIN dialog), or dismiss. A new PIN
 * either way closes the request by itself.
 */
export function PinResetRequestActions({
  requestId,
  memberId,
  fullName,
  phone,
}: {
  requestId: string
  memberId: string
  fullName: string
  phone: string | null
}) {
  return (
    <>
      <SendPinSmsDialog memberId={memberId} fullName={fullName} phone={phone} />
      <MemberPinControls
        layout="compact"
        compactLabel="Hand over at desk"
        memberId={memberId}
        fullName={fullName}
        phone={phone}
      />
      <DismissButton requestId={requestId} />
    </>
  )
}

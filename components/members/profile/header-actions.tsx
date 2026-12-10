'use client'

import Link from 'next/link'
import { startTransition, useActionState, useState, useTransition } from 'react'
import { Check, ChevronDown, LogIn, MessageCircle, MoreHorizontal, Phone } from 'lucide-react'
import { toast } from 'sonner'

import {
  checkIn,
  undoCheckInAction,
  type CheckInActionState,
} from '@/app/(app)/check-in/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { MemberMessageActions } from '@/components/members/member-message-actions'
import {
  MemberRecordDialogs,
  MemberRecordMenuItems,
  type MemberRecordDialog,
} from '@/components/members/member-record-actions'
import { MemberStatusActions } from '@/components/members/member-status-actions'
import { CheckInLine } from '@/components/members/profile/check-in-line'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

// One stable reference: an inline {} loops the render-phase checks that compare
// action state (see check-in-console.tsx).
const INITIAL_STATE: CheckInActionState = {}

export function MemberHeaderActions({
  memberId,
  fullName,
  checkInBranchId,
  todayVisit,
  telHref,
  whatsappHref,
  left,
  archived,
  canMessage,
  canEdit,
  canDelete,
  initialSmsOpen,
}: {
  memberId: string
  fullName: string
  /** Null hides the Check in button. */
  checkInBranchId: string | null
  todayVisit: { id: string; time: string; undoBlocked: string | null } | null
  telHref: string | null
  whatsappHref: string | null
  left: boolean
  archived: boolean
  canMessage: boolean
  canEdit: boolean
  canDelete: boolean
  initialSmsOpen: boolean
}) {
  const [state, formAction, pending] = useActionState<CheckInActionState, FormData>(
    checkIn,
    INITIAL_STATE
  )
  const [dismissed, setDismissed] = useState<CheckInActionState>(INITIAL_STATE)
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [recordDialog, setRecordDialog] = useState<MemberRecordDialog>(null)

  const [undoing, startUndo] = useTransition()

  function undo(attendanceId: string) {
    if (undoing) return
    startUndo(async () => {
      const result = await undoCheckInAction(attendanceId, memberId)
      if (result.error) {
        toast.error(result.error)
        return
      }
      setDismissed(state)
      toast.success('Check-in removed.')
    })
  }

  function submit(branchId: string, overrideReason?: string) {
    if (pending) return
    const formData = new FormData()
    formData.set('memberId', memberId)
    formData.set('branchId', branchId)
    formData.set('method', 'manual')
    if (overrideReason) {
      formData.set('override', 'on')
      formData.set('overrideReason', overrideReason)
    }
    // Inside a transition, or `pending` never turns on and a second click
    // checks the member in again.
    startTransition(() => formAction(formData))
  }

  const fieldError = state.fieldErrors?.branchId ?? state.fieldErrors?.memberId
  const showOutcome =
    dismissed !== state && Boolean(state.result || state.error || state.fieldErrors)

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 print:hidden [&_a]:h-9 [&_button]:h-9">
        {checkInBranchId && !todayVisit ? (
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={() => submit(checkInBranchId)}
          >
            <LogIn />
            {pending ? 'Checking in...' : 'Check in'}
          </Button>
        ) : null}
        {checkInBranchId && todayVisit ? (
          // Already in: the same button now takes it back, so a mis-click is
          // never more than two taps to undo.
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="outline" disabled={pending || undoing} />}
            >
              <Check />
              {undoing ? 'Removing...' : `In at ${todayVisit.time}`}
              <ChevronDown />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-60">
              <DropdownMenuItem
                disabled={Boolean(todayVisit.undoBlocked)}
                onClick={() => undo(todayVisit.id)}
              >
                <span className="flex flex-col">
                  Undo check-in
                  <span className="text-xs text-muted-foreground">
                    {todayVisit.undoBlocked ?? 'Clicked by mistake? Removes this visit.'}
                  </span>
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => submit(checkInBranchId)}>
                Add a second visit today
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {telHref ? (
          <a href={telHref} className={cn(buttonVariants({ variant: 'outline' }))}>
            <Phone />
            Call
          </a>
        ) : null}
        {whatsappHref ? (
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants({ variant: 'outline' }))}
          >
            <MessageCircle />
            WhatsApp
          </a>
        ) : null}
        {canMessage ? (
          <MemberMessageActions
            memberId={memberId}
            fullName={fullName}
            initialOpen={initialSmsOpen}
          />
        ) : null}
        {canEdit || canDelete ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="outline" size="icon" aria-label="More actions" />}
            >
              <MoreHorizontal />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-52">
              {canEdit ? (
                <>
                  <DropdownMenuItem render={<Link href={`/members/${memberId}/edit`} />}>
                    Edit details
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => setLeaveOpen(true)}>
                    {left ? 'Reactivate' : 'Mark as left'}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              ) : null}
              <MemberRecordMenuItems
                archived={archived}
                canArchive={canEdit}
                isOwner={canDelete}
                onSelect={setRecordDialog}
              />
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>

      {/* The dialogs sit outside the menu: inside it they would unmount with it. */}
      {canEdit ? (
        <MemberStatusActions
          memberId={memberId}
          fullName={fullName}
          left={left}
          open={leaveOpen}
          onOpenChange={setLeaveOpen}
        />
      ) : null}
      {canEdit || canDelete ? (
        <MemberRecordDialogs
          memberId={memberId}
          fullName={fullName}
          dialog={recordDialog}
          onDialogChange={setRecordDialog}
        />
      ) : null}

      {showOutcome ? (
        <div className="basis-full print:hidden">
          <AuthFormMessage error={state.error} />
          <FieldError messages={fieldError} />
          {state.result ? (
            <CheckInLine
              result={state.result}
              pending={pending}
              fieldErrors={state.fieldErrors}
              onOverride={(reason) =>
                state.result ? submit(state.result.branch.id, reason) : undefined
              }
              onUndo={
                state.result.attendance
                  ? () => undo(state.result!.attendance!.id)
                  : undefined
              }
              onDismiss={() => setDismissed(state)}
            />
          ) : null}
        </div>
      ) : null}
    </>
  )
}

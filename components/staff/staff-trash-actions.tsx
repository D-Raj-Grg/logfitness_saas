'use client'

import { RotateCcwIcon, Trash2Icon } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import {
  deleteStaffForever,
  restoreStaff,
  trashStaff,
  type RoleActionResult,
} from '@/app/(app)/staff/actions'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'

type Person = { id: string; full_name: string }

/** A button that asks first, then runs the action and keeps any refusal on screen. */
function ConfirmButton({
  trigger,
  title,
  description,
  confirmLabel,
  destructive,
  run,
  done,
  after,
}: {
  trigger: React.ReactNode
  title: string
  description: React.ReactNode
  confirmLabel: string
  destructive?: boolean
  run: () => Promise<RoleActionResult>
  done: string
  after?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  function confirm() {
    setError(null)
    startTransition(async () => {
      const result = await run()
      if ('error' in result) {
        setError(result.error)
        return
      }
      toast.success(done)
      setOpen(false)
      after?.()
    })
  }

  return (
    <>
      <span onClick={() => setOpen(true)}>{trigger}</span>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (!pending) setOpen(next)
          if (!next) setError(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <Button
              variant={destructive ? 'destructive' : 'default'}
              disabled={pending}
              onClick={confirm}
            >
              {pending ? 'Working...' : confirmLabel}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}

export function MoveToTrashButton({ row }: { row: Person }) {
  return (
    <ConfirmButton
      trigger={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Move ${row.full_name} to the trash`}
          title="Move to trash"
        >
          <Trash2Icon />
        </Button>
      }
      title={`Move ${row.full_name} to the trash?`}
      description="They lose access, cannot sign in, and leave the team list. Their payments, check-ins and sessions stay. You can restore them from the trash."
      confirmLabel="Move to trash"
      destructive
      run={() => trashStaff(row.id)}
      done={`${row.full_name} moved to the trash.`}
    />
  )
}

export function TrashRowActions({ row, canDeleteForever }: { row: Person; canDeleteForever: boolean }) {
  const router = useRouter()
  return (
    <div className="flex justify-end gap-2">
      <ConfirmButton
        trigger={
          <Button type="button" variant="outline" size="sm">
            <RotateCcwIcon data-icon="inline-start" />
            Restore
          </Button>
        }
        title={`Restore ${row.full_name}?`}
        description="They come back to the team list as Deactivated. Use Reactivate on their row when they should sign in again."
        confirmLabel="Restore"
        run={() => restoreStaff(row.id)}
        done={`${row.full_name} restored.`}
      />
      {canDeleteForever ? (
        <ConfirmButton
          trigger={
            <Button type="button" variant="ghost" size="sm" className="text-destructive">
              Delete forever
            </Button>
          }
          title={`Delete ${row.full_name} forever?`}
          description="This cannot be undone. Their staff card and clock-in history go with them. If they have taken payments, checked members in or run sessions, they stay in the trash instead."
          confirmLabel="Delete forever"
          destructive
          run={() => deleteStaffForever(row.id)}
          done={`${row.full_name} deleted.`}
          // Their own page is gone; the list is where to land.
          after={() => router.push('/staff')}
        />
      ) : null}
    </div>
  )
}

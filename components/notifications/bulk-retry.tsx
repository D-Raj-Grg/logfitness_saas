'use client'

import { createContext, useContext, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { bulkRetryNotifications, previewBulkRetry } from '@/app/(app)/notifications/actions'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { OLD_AFTER_DAYS } from '@/lib/notifications/bulk-retry'
import type { BulkRetryInput } from '@/lib/validation/notifications'

type Selection = {
  picked: Set<string>
  allFailed: boolean
  toggle: (ids: string[], on: boolean) => void
  pickAllFailed: () => void
  clear: () => void
}

const SelectionContext = createContext<Selection | null>(null)

function useSelection() {
  const selection = useContext(SelectionContext)
  if (!selection) throw new Error('BulkRetryProvider is missing')
  return selection
}

export function BulkRetryProvider({ children }: { children: React.ReactNode }) {
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [allFailed, setAllFailed] = useState(false)

  const selection: Selection = {
    picked,
    allFailed,
    toggle(ids, on) {
      setAllFailed(false)
      setPicked((current) => {
        const next = new Set(current)
        for (const id of ids) {
          if (on) next.add(id)
          else next.delete(id)
        }
        return next
      })
    },
    pickAllFailed: () => setAllFailed(true),
    clear() {
      setAllFailed(false)
      setPicked(new Set())
    },
  }

  return <SelectionContext.Provider value={selection}>{children}</SelectionContext.Provider>
}

export function RowCheckbox({ id, label, failed }: { id: string; label: string; failed: boolean }) {
  const { picked, allFailed, toggle } = useSelection()
  return (
    <Checkbox
      aria-label={`Select message to ${label}`}
      // "All failed" takes every one of them; Clear to choose by hand.
      checked={allFailed ? failed : picked.has(id)}
      disabled={allFailed}
      onCheckedChange={(on) => toggle([id], on === true)}
    />
  )
}

/** Ticks every failed row on this page. */
export function PageCheckbox({ failedIds }: { failedIds: string[] }) {
  const { picked, allFailed, toggle } = useSelection()
  if (failedIds.length === 0) return null
  return (
    <Checkbox
      aria-label="Select all failed messages on this page"
      checked={allFailed || failedIds.every((id) => picked.has(id))}
      disabled={allFailed}
      onCheckedChange={(on) => toggle(failedIds, on === true)}
    />
  )
}

type Preview = {
  resend: number
  newPin: number
  blockedPin: number
  superseded: number
  repeats: number
  old: number
}

export function BulkRetryBar({
  failedTotal,
  filter,
}: {
  /** Failed messages under the current filters, across every page. */
  failedTotal: number
  filter: Extract<BulkRetryInput, { filter: unknown }>
}) {
  const { picked, allFailed, pickAllFailed, clear } = useSelection()
  const [preview, setPreview] = useState<Preview | null>(null)
  // Separate from the preview, so the box keeps its words while it closes.
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()

  if (failedTotal === 0 && picked.size === 0) return null

  const input: BulkRetryInput = allFailed ? filter : { ids: [...picked] }
  const count = allFailed ? failedTotal : picked.size
  const sending = preview ? preview.resend + preview.newPin : 0

  function review() {
    startTransition(async () => {
      const result = await previewBulkRetry(input)
      if ('error' in result) toast.error(result.error)
      else {
        setPreview(result)
        setOpen(true)
      }
    })
  }

  function send() {
    startTransition(async () => {
      const result = await bulkRetryNotifications(input)
      if (result.error) toast.error(result.error)
      if (result.success) toast.success(result.success)
      setOpen(false)
      clear()
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {count > 0 ? (
        <>
          <span className="text-sm font-medium">{count} selected</span>
          <Button size="sm" onClick={review} disabled={pending}>
            {pending && !open ? 'Checking...' : 'Retry selected'}
          </Button>
          <Button size="sm" variant="ghost" onClick={clear} disabled={pending}>
            Clear
          </Button>
        </>
      ) : null}
      {!allFailed && failedTotal > 0 ? (
        <Button size="sm" variant="outline" onClick={pickAllFailed} disabled={pending}>
          Select all {failedTotal} failed
        </Button>
      ) : null}

      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {sending === 0 ? 'Nothing to send' : `Retry ${sending} messages?`}
            </AlertDialogTitle>
            <AlertDialogDescription render={<div className="flex flex-col gap-2" />}>
              {preview && preview.resend > 0 ? (
                <p>{preview.resend} go out again with the same text.</p>
              ) : null}
              {preview && preview.old > 0 ? (
                <p className="font-medium text-amber-700 dark:text-amber-400">
                  {preview.old} are older than {OLD_AFTER_DAYS} days. Amounts and dates in them may
                  be out of date.
                </p>
              ) : null}
              {preview && preview.newPin > 0 ? (
                <p>
                  {preview.newPin} app invites or PIN texts get a new PIN. The member&apos;s old PIN
                  stops working.
                </p>
              ) : null}
              {preview && preview.superseded > 0 ? (
                <p>
                  {preview.superseded} PIN texts left out: the member already has a newer one, or has signed
                  in since.
                </p>
              ) : null}
            </AlertDialogDescription>
            {preview && preview.repeats > 0 ? (
              <p className="text-sm text-muted-foreground">
                {preview.repeats} left out: a newer copy of that message exists for the same number.
              </p>
            ) : null}
            {preview && preview.blockedPin > 0 ? (
              <p className="text-sm text-muted-foreground">
                {preview.blockedPin} app invites or PIN texts left out: your role cannot send them
                in bulk.
              </p>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            {sending > 0 ? (
              <AlertDialogAction onClick={send} disabled={pending}>
                {pending ? 'Queuing...' : `Send ${sending}`}
              </AlertDialogAction>
            ) : null}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

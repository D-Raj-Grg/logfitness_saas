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
import {
  applyRetryOptions,
  DEFAULT_RETRY_OPTIONS,
  OLD_AFTER_DAYS,
  type RetryItem,
  type RetryOptions,
} from '@/lib/notifications/bulk-retry'
import { NOTIFICATION_EVENTS } from '@/lib/notifications/labels'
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
  items: RetryItem[]
  blockedPin: number
  superseded: number
  repeats: number
}

const LIMITS = [
  { value: null, label: 'All' },
  { value: 25, label: '25' },
  { value: 50, label: '50' },
  { value: 100, label: '100' },
]

function Choice({
  checked,
  onChange,
  label,
  hint,
  count,
}: {
  checked: boolean
  onChange: (on: boolean) => void
  label: string
  hint?: string
  count: number | string
}) {
  return (
    <label className="flex cursor-pointer items-start gap-3 py-1.5 text-sm">
      <Checkbox
        className="mt-0.5"
        checked={checked}
        onCheckedChange={(on) => onChange(on === true)}
      />
      <span className="min-w-0 flex-1">
        <span className="block text-foreground">{label}</span>
        {hint ? <span className="block text-xs text-muted-foreground">{hint}</span> : null}
      </span>
      <span className="text-muted-foreground tabular-nums">{count}</span>
    </label>
  )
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
  const [options, setOptions] = useState<RetryOptions>(DEFAULT_RETRY_OPTIONS)
  // Separate from the preview, so the box keeps its words while it closes.
  const [open, setOpen] = useState(false)
  const [pending, startTransition] = useTransition()

  if (failedTotal === 0 && picked.size === 0) return null

  const input: BulkRetryInput = allFailed ? filter : { ids: [...picked] }
  const count = allFailed ? failedTotal : picked.size

  const items = preview?.items ?? []
  const chosen = applyRetryOptions(items, options)
  const sending = chosen.length
  const events = [...new Set(items.map((item) => item.event))]
    .map((event) => {
      const of = items.filter((item) => item.event === event)
      const goes = applyRetryOptions(of, {
        ...options,
        skipEvents: [],
        limit: null,
      }).length
      return { event, total: of.length, goes, pin: of.some((item) => item.pin) }
    })
    .sort((a, b) => b.total - a.total)
  const old = items.filter((item) => item.old && !item.pin).length
  const settled = items.filter((item) => item.settled).length
  const left = items.filter((item) => item.left).length
  const newPins = chosen.filter((item) => item.pin).length
  const waiting = applyRetryOptions(items, { ...options, limit: null }).length - sending

  /** How many more would go with this group ticked. */
  const adds = (flag: 'includeOld' | 'includeSettled' | 'includeLeft') => {
    const count = (on: boolean) =>
      applyRetryOptions(items, { ...options, [flag]: on, limit: null }).length
    return `+${count(true) - count(false)}`
  }

  const set = (change: Partial<RetryOptions>) => setOptions((now) => ({ ...now, ...change }))

  function review() {
    startTransition(async () => {
      const result = await previewBulkRetry(input)
      if ('error' in result) toast.error(result.error)
      else {
        setPreview(result)
        setOptions(DEFAULT_RETRY_OPTIONS)
        setOpen(true)
      }
    })
  }

  function send() {
    startTransition(async () => {
      const result = await bulkRetryNotifications(
        input,
        options,
        chosen.map((item) => item.id)
      )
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
        <AlertDialogContent className="flex max-h-[85dvh] flex-col">
          <AlertDialogHeader>
            <AlertDialogTitle>Retry messages</AlertDialogTitle>
            <AlertDialogDescription>
              Tick what should go. The same text is sent again.
            </AlertDialogDescription>
          </AlertDialogHeader>

          <div className="-mx-1 flex min-h-0 flex-col gap-4 overflow-y-auto px-1">
            {events.length > 0 ? (
              <fieldset className="rounded-lg border px-3 py-1.5">
                <legend className="px-1 text-xs text-muted-foreground">What to send</legend>
                {events.map(({ event, total, goes, pin }) => (
                  <Choice
                    key={event}
                    checked={!options.skipEvents.includes(event)}
                    onChange={(on) =>
                      set({
                        skipEvents: on
                          ? options.skipEvents.filter((skipped) => skipped !== event)
                          : [...options.skipEvents, event],
                      })
                    }
                    label={
                      NOTIFICATION_EVENTS[event as keyof typeof NOTIFICATION_EVENTS] ?? event
                    }
                    hint={pin ? 'Sends a new PIN. The old one stops working.' : undefined}
                    count={goes === total ? total : `${goes} of ${total}`}
                  />
                ))}
              </fieldset>
            ) : null}

            {old + settled + left > 0 ? (
              <fieldset className="rounded-lg border px-3 py-1.5">
                <legend className="px-1 text-xs text-muted-foreground">Also send</legend>
                {old > 0 ? (
                  <Choice
                    checked={options.includeOld}
                    onChange={(on) => set({ includeOld: on })}
                    label={`Older than ${OLD_AFTER_DAYS} days`}
                    hint="Amounts and dates in them may be out of date."
                    count={adds('includeOld')}
                  />
                ) : null}
                {settled > 0 ? (
                  <Choice
                    checked={options.includeSettled}
                    onChange={(on) => set({ includeSettled: on })}
                    label="Reminders already paid or renewed"
                    hint="Dues cleared, or a new membership bought since."
                    count={adds('includeSettled')}
                  />
                ) : null}
                {left > 0 ? (
                  <Choice
                    checked={options.includeLeft}
                    onChange={(on) => set({ includeLeft: on })}
                    label="Members who have left"
                    count={adds('includeLeft')}
                  />
                ) : null}
              </fieldset>
            ) : null}

            {items.length > LIMITS[1].value! ? (
              <div className="flex flex-wrap items-center gap-1.5 text-sm">
                <span className="mr-1 text-muted-foreground">Send now</span>
                {LIMITS.map((limit) => (
                  <Button
                    key={limit.label}
                    type="button"
                    size="sm"
                    variant={options.limit === limit.value ? 'secondary' : 'ghost'}
                    aria-pressed={options.limit === limit.value}
                    onClick={() => set({ limit: limit.value })}
                  >
                    {limit.label}
                  </Button>
                ))}
                <p className="basis-full text-xs text-muted-foreground">
                  {waiting > 0
                    ? `Newest first. ${waiting} stay failed, to send later.`
                    : 'Small batches are less likely to be blocked as spam.'}
                </p>
              </div>
            ) : null}

            {preview && preview.repeats + preview.superseded + preview.blockedPin > 0 ? (
              <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
                {preview.repeats > 0 ? (
                  <li>{preview.repeats} left out: a newer copy exists for the same number.</li>
                ) : null}
                {preview.superseded > 0 ? (
                  <li>
                    {preview.superseded} PIN texts left out: a newer one exists, or they have
                    signed in since.
                  </li>
                ) : null}
                {preview.blockedPin > 0 ? (
                  <li>{preview.blockedPin} PIN texts left out: your role cannot send them in bulk.</li>
                ) : null}
              </ul>
            ) : null}
          </div>

          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={send} disabled={pending || sending === 0}>
              {pending
                ? 'Queuing...'
                : sending === 0
                  ? 'Nothing to send'
                  : `Send ${sending}${newPins > 0 ? ` (${newPins} new PINs)` : ''}`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

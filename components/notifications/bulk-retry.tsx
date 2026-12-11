'use client'

import { useState, useTransition } from 'react'
import { RotateCcw, Search } from 'lucide-react'
import { toast } from 'sonner'

import { bulkRetryNotifications, previewBulkRetry } from '@/app/(app)/notifications/actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { formatDateTime } from '@/lib/format'
import {
  defaultTicks,
  OLD_AFTER_DAYS,
  RETRY_BATCH,
  type RetryItem,
} from '@/lib/notifications/bulk-retry'
import { NOTIFICATION_EVENTS } from '@/lib/notifications/labels'
import { cn } from 'cn'

type Preview = {
  items: RetryItem[]
  blockedPin: number
  superseded: number
  repeats: number
}

const eventLabel = (event: string) =>
  NOTIFICATION_EVENTS[event as keyof typeof NOTIFICATION_EVENTS] ?? event

/** Why a row might be better left alone. */
function warnings(item: RetryItem) {
  return [
    item.settled ? 'Already paid' : null,
    item.left ? 'Has left' : null,
    item.old && !item.pin ? `Over ${OLD_AFTER_DAYS} days old` : null,
  ].filter((text): text is string => text !== null)
}

/** The "Failed" tally, which opens the list of what can be sent again. */
export function RetryFailedPill({
  count,
  branch,
  waiting,
  className,
}: {
  /** Messages already queued: they go through the same SIM first. */
  waiting: number
  count: number
  branch?: string
  className?: string
}) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [reason, setReason] = useState<string | null>(null)
  const [term, setTerm] = useState('')
  const [open, setOpen] = useState(false)
  const [, startTransition] = useTransition()
  // Not the transition's own flag: it stays up while the page behind refreshes,
  // which made the button read "Queuing..." before anything had been pressed.
  const [queuing, setQueuing] = useState(false)

  const items = preview?.items ?? []
  const needle = term.trim().toLowerCase()
  const visible = items.filter(
    (item) =>
      (!reason || item.event === reason) &&
      (!needle || `${item.name ?? ''} ${item.to}`.toLowerCase().includes(needle))
  )
  const reasons = [...new Set(items.map((item) => item.event))].map((event) => ({
    event,
    total: items.filter((item) => item.event === event).length,
  }))
  const chosen = items.filter((item) => ticked.has(item.id))
  const newPins = chosen.filter((item) => item.pin).length
  // Ticked rows the reason or search has pushed off screen still get sent.
  const hidden = chosen.length - visible.filter((item) => ticked.has(item.id)).length

  function review() {
    setOpen(true)
    setPreview(null)
    setReason(null)
    setTerm('')
    startTransition(async () => {
      const result = await previewBulkRetry({ branch })
      if ('error' in result) {
        toast.error(result.error)
        setOpen(false)
        return
      }
      setPreview(result)
      setTicked(new Set(defaultTicks(result.items)))
    })
  }

  function send() {
    setQueuing(true)
    startTransition(async () => {
      const result = await bulkRetryNotifications(
        { branch },
        chosen.map((item) => item.id),
        chosen.filter((item) => item.settled || item.left).map((item) => item.id)
      )
      if (result.error) toast.error(result.error)
      if (result.success) toast.success(result.success)
      setQueuing(false)
      setOpen(false)
    })
  }

  /** Ticks or clears what the reason and search leave on screen. */
  function tickVisible(on: boolean) {
    setTicked((current) => {
      const next = new Set(current)
      for (const item of visible) {
        if (on) next.add(item.id)
        else next.delete(item.id)
      }
      return next
    })
  }

  const allVisibleTicked = visible.length > 0 && visible.every((item) => ticked.has(item.id))

  return (
    <>
      <button
        type="button"
        onClick={review}
        aria-haspopup="dialog"
        className="rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
      >
        <Badge variant="outline" className={cn('cursor-pointer gap-1.5 hover:bg-destructive/20', className)}>
          Failed {count}
          <span aria-hidden className="opacity-40">|</span>
          <RotateCcw aria-hidden className="size-3" />
          Retry
        </Badge>
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[85dvh] flex-col gap-4 overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Retry failed messages</DialogTitle>
            <DialogDescription>
              Tick who should get theirs again.
              {preview ? ` ${items.length} of ${count} failed can be retried.` : ''}
              {count > 1000 ? ' Only the newest 1000 were checked.' : ''}
            </DialogDescription>
          </DialogHeader>

          {!preview ? (
            <p className="py-8 text-center text-muted-foreground">Checking {count} messages...</p>
          ) : items.length === 0 ? (
            <p className="py-8 text-center text-muted-foreground">
              Nothing you can retry here.
            </p>
          ) : (
            <>
              {reasons.length > 1 ? (
                <div className="flex flex-wrap gap-1.5">
                  {[{ event: null, total: items.length }, ...reasons].map(({ event, total }) => (
                    <Button
                      key={event ?? 'all'}
                      type="button"
                      size="sm"
                      variant={reason === event ? 'secondary' : 'ghost'}
                      aria-pressed={reason === event}
                      onClick={() => setReason(event)}
                    >
                      {event ? eventLabel(event) : 'All'}
                      <span className="text-muted-foreground tabular-nums">{total}</span>
                    </Button>
                  ))}
                </div>
              ) : null}

              <div className="relative">
                <Search
                  aria-hidden
                  className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                />
                <Input
                  className="pl-9"
                  placeholder="Name or number"
                  aria-label="Search failed messages"
                  value={term}
                  onChange={(event) => setTerm(event.target.value)}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex cursor-pointer items-center gap-3 px-3">
                  <Checkbox
                    aria-label="Tick all shown"
                    checked={allVisibleTicked}
                    disabled={visible.length === 0}
                    onCheckedChange={(on) => tickVisible(on === true)}
                  />
                  <span className="font-medium">
                    {chosen.length} of {items.length} ticked
                    {hidden > 0 ? (
                      <span className="font-normal text-muted-foreground">
                        {' '}
                        ({hidden} not shown)
                      </span>
                    ) : null}
                  </span>
                </label>
                <div className="flex gap-1">
                  {items.length > RETRY_BATCH ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      onClick={() => setTicked(new Set(defaultTicks(items)))}
                    >
                      Newest {RETRY_BATCH}
                    </Button>
                  ) : null}
                  <Button type="button" size="sm" variant="ghost" onClick={() => setTicked(new Set())}>
                    Clear
                  </Button>
                </div>
              </div>

              <ul className="min-h-32 flex-1 divide-y overflow-y-auto rounded-xl border">
                {visible.map((item) => (
                  <li key={item.id}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-muted/50">
                      <Checkbox
                        checked={ticked.has(item.id)}
                        onCheckedChange={(on) =>
                          setTicked((current) => {
                            const next = new Set(current)
                            if (on === true) next.add(item.id)
                            else next.delete(item.id)
                            return next
                          })
                        }
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{item.name ?? item.to}</span>
                        <span className="block text-xs text-muted-foreground">
                          {item.name ? `${item.to} · ` : ''}
                          {eventLabel(item.event)} · {formatDateTime(item.createdAt)}
                        </span>
                        {warnings(item).length > 0 ? (
                          <span className="mt-1 flex flex-wrap gap-1">
                            {warnings(item).map((text) => (
                              <Badge key={text} variant="outline" className="text-muted-foreground">
                                {text}
                              </Badge>
                            ))}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  </li>
                ))}
                {visible.length === 0 ? (
                  <li className="p-6 text-center text-muted-foreground">No match.</li>
                ) : null}
              </ul>
            </>
          )}

          {preview ? (
            <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
              {newPins > 0 ? (
                <li>New PINs: {newPins}. The old PIN stops working.</li>
              ) : null}
              {chosen.length > 0 && chosen.length + waiting > RETRY_BATCH ? (
                <li role="status" className="text-amber-700 dark:text-amber-400">
                  {waiting > 0 ? `Already waiting to send: ${waiting}. ` : ''}
                  More than {RETRY_BATCH} at once can get the SIM blocked as spam.
                </li>
              ) : null}
              {preview.repeats > 0 ? (
                <li>{preview.repeats} not listed: a newer copy exists for the same number.</li>
              ) : null}
              {preview.superseded > 0 ? (
                <li>
                  PIN texts not listed: {preview.superseded}. A newer one exists, or they have
                  signed in since.
                </li>
              ) : null}
              {preview.blockedPin > 0 ? (
                <li>
                  PIN texts not listed: {preview.blockedPin}. Your role cannot send them in bulk.
                </li>
              ) : null}
            </ul>
          ) : null}

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={queuing}>
              Cancel
            </Button>
            <Button onClick={send} disabled={queuing || !preview || chosen.length === 0}>
              {queuing ? 'Queuing...' : `Retry ${chosen.length}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

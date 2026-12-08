'use client'

import { useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'

import {
  loadSendNowPreview,
  runSendNow,
  sendNowTest,
} from '@/app/(app)/settings/notifications/actions'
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
import { Label } from '@/components/ui/label'
import type { SendNowPreview } from '@/lib/db/notifications'
import type { SendNowEvent } from '@/lib/notifications/send-now'

/** Who each message goes to when sent by hand. Mirrors send_now_candidates. */
const AUDIENCE: Record<SendNowEvent, string> = {
  renewal_reminder: 'Members whose plan ends between today and the reminder’s days ahead, and who have not renewed.',
  dues_reminder: 'Members with money still owing (at least the dues rule’s minimum).',
  birthday_greeting: 'Members whose birthday is today.',
  visitor_follow_up: 'Open visitors (new or contacted) who came in the last 30 days.',
}

/**
 * "Send now" next to an automatic message: the same wording, to everyone it
 * applies to today, without waiting for the nightly run. The saved wording is
 * what goes out -- an unsaved edit in the box above is not.
 */
export function SendNowDialog({
  event,
  label,
  unsaved,
}: {
  event: SendNowEvent
  label: string
  /** The wording box has changes that are not saved yet. */
  unsaved: boolean
}) {
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<SendNowPreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [includeRecent, setIncludeRecent] = useState(false)
  const [testPhone, setTestPhone] = useState('')
  const [loading, startLoading] = useTransition()
  const [sending, startSending] = useTransition()
  const [testing, startTesting] = useTransition()

  // Each open gets a number; a slow answer from an earlier open is dropped.
  const requestId = useRef(0)

  function openDialog() {
    const id = ++requestId.current
    setPreview(null)
    setError(null)
    setIncludeRecent(false)
    setOpen(true)
    startLoading(async () => {
      const res = await loadSendNowPreview(event)
      if (id !== requestId.current) return
      if (res.error) setError(res.error)
      else setPreview(res.preview ?? null)
    })
  }

  // People with no usable number are counted but never texted.
  const reach = preview
    ? Math.max(preview.total - (includeRecent ? 0 : preview.recent) - preview.noNumber, 0)
    : 0
  const nameWord = event === 'visitor_follow_up' ? 'visitor' : 'member'

  return (
    <>
      <Button type="button" variant="ghost" size="sm" onClick={openDialog}>
        Send now
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Send the {label.toLowerCase()} now</DialogTitle>
            <DialogDescription>{AUDIENCE[event]}</DialogDescription>
          </DialogHeader>

          {unsaved ? (
            <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
              The wording box has unsaved changes. This sends the saved wording; save
              first if you want the new one.
            </p>
          ) : null}

          <div className="rounded-md border bg-muted/40 p-3 text-sm">
            {loading && !preview ? (
              <span className="text-muted-foreground">Counting…</span>
            ) : error ? (
              <span className="text-destructive">{error}</span>
            ) : preview ? (
              <div className="flex flex-col gap-1">
                <span className="font-medium tabular-nums">
                  {reach} {reach === 1 ? 'person' : 'people'} will be texted
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {preview.total} {nameWord}
                  {preview.total === 1 ? '' : 's'} match
                  {preview.recent > 0
                    ? ` · ${preview.recent} already got it in the last 3 days${includeRecent ? '' : ' (left out)'}`
                    : ''}
                  {preview.noNumber > 0
                    ? ` · ${preview.noNumber} with no usable number, left out`
                    : ''}
                </span>
                {!preview.canSend ? (
                  <span className="text-xs text-destructive">
                    No SIM or SMS gateway is set up, so nothing would go out.
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          {preview && preview.recent > 0 ? (
            <label className="flex items-center gap-2 text-sm" htmlFor={`send-now-recent-${event}`}>
              <Checkbox
                id={`send-now-recent-${event}`}
                checked={includeRecent}
                onCheckedChange={(checked) => setIncludeRecent(Boolean(checked))}
              />
              Include the {preview.recent} reminded in the last 3 days
            </label>
          ) : null}

          {preview?.sampleBody ? (
            <div className="rounded-md bg-muted/50 p-3 text-sm">
              <div className="text-xs font-medium text-muted-foreground">
                {preview.sampleName} would read
              </div>
              <div className="mt-1">{preview.sampleBody}</div>
            </div>
          ) : null}

          {preview?.sampleBody ? (
            <div className="flex flex-col gap-2 rounded-md border border-dashed p-3">
              <Label htmlFor={`send-now-test-${event}`}>Try it on one number first</Label>
              <div className="flex flex-wrap gap-2">
                <Input
                  id={`send-now-test-${event}`}
                  type="tel"
                  inputMode="tel"
                  className="min-w-0 flex-1"
                  value={testPhone}
                  onChange={(item) => setTestPhone(item.target.value)}
                  placeholder="98XXXXXXXX"
                  aria-label="Number to send the test to"
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={testing || testPhone.trim().length === 0}
                  onClick={() =>
                    startTesting(async () => {
                      const res = await sendNowTest({
                        body: preview.sampleBody,
                        to: testPhone,
                      })
                      if (res.error) toast.error(res.error)
                      else toast.success('Test queued. It goes out within a minute.')
                    })
                  }
                >
                  {testing ? 'Sending…' : 'Send test'}
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                The message above, word for word, to this number only.
              </p>
            </div>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              disabled={sending || !preview || !preview.canSend || reach === 0}
              onClick={() =>
                startSending(async () => {
                  const res = await runSendNow({ event, includeRecent })
                  if (res.error) {
                    toast.error(res.error)
                    return
                  }
                  const r = res.result
                  toast.success(
                    `${r?.queued ?? 0} queued. They go out over the next few minutes.` +
                      (r?.noNumber ? ` ${r.noNumber} had no usable number.` : '')
                  )
                  setOpen(false)
                })
              }
            >
              {sending ? 'Queueing…' : `Send to ${reach}`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

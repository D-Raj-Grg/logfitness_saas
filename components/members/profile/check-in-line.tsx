'use client'

import { useState } from 'react'
import { Check, TriangleAlert, X } from 'lucide-react'

import { FieldError } from '@/components/auth/auth-form-message'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { BANNER_ADVICE, BANNER_LABELS, bannerTone } from '@/lib/attendance'
import type { CheckInResult } from '@/lib/db/attendance'
import { formatMoney, formatTime } from '@/lib/format'
import { cn } from '@/lib/utils'

const TONE = {
  ok: 'border-primary/40 bg-primary/5',
  warn: 'border-amber-500/40 bg-amber-500/10',
  stop: 'border-destructive/30 bg-destructive/10',
}

/**
 * The answer to "Check in" on a profile, in one line. The desk's large banner
 * names the member, plan and dues; here all of that is already on the page, so
 * only the verdict and the next step are said.
 */
export function CheckInLine({
  result,
  pending,
  fieldErrors,
  onOverride,
  onUndo,
  onDismiss,
}: {
  result: CheckInResult
  pending: boolean
  fieldErrors?: Record<string, string[]>
  onOverride: (reason: string) => void
  onDismiss: () => void
  /** Present only when this click recorded a visit. */
  onUndo?: () => void
}) {
  const [reason, setReason] = useState('')
  const duplicate = result.reason === 'already_checked_in'
  const tone = duplicate || (result.due_paisa > 0 && result.banner === 'active')
    ? 'warn'
    : bannerTone(result.banner)
  // Plain anchors below: the action panel reads ?action= only when it mounts,
  // so a client-side Link to this same page would open nothing.
  const profile = `/members/${result.member.id}`
  const time = (value: string | undefined) => (value ? formatTime(value) : '--')

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('flex flex-col gap-2 rounded-lg border px-3 py-2 text-sm', TONE[tone])}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {tone === 'ok' ? (
          <Check className="size-4 shrink-0 text-primary" aria-hidden />
        ) : (
          <TriangleAlert className="size-4 shrink-0" aria-hidden />
        )}
        <p className="min-w-0 flex-1">
          <span className="font-medium">
            {duplicate
              ? `Already checked in today at ${time(result.existing?.checked_in_at)}.`
              : `Checked in at ${time(result.attendance?.checked_in_at)}.`}
          </span>{' '}
          {duplicate ? null : result.banner === 'active' ? (
            BANNER_ADVICE.active
          ) : (
            <>
              {BANNER_LABELS[result.banner]}. {BANNER_ADVICE[result.banner]}
            </>
          )}
          {result.due_paisa > 0 ? ` Owes ${formatMoney(result.due_paisa)}.` : null}
        </p>
        {result.due_paisa > 0 ? (
          <a href={`${profile}?action=pay`} className="font-medium underline underline-offset-4">
            Take payment
          </a>
        ) : null}
        {result.banner !== 'active' && result.banner !== 'left' ? (
          <a
            href={`${profile}?action=${result.banner === 'frozen' ? 'unfreeze' : 'renew'}`}
            className="font-medium underline underline-offset-4"
          >
            {result.banner === 'frozen' ? 'Unfreeze' : 'Renew'}
          </a>
        ) : null}
        {onUndo ? (
          <Button type="button" variant="ghost" size="sm" onClick={onUndo}>
            Undo
          </Button>
        ) : null}
        <Button type="button" variant="ghost" size="icon" aria-label="Dismiss" onClick={onDismiss}>
          <X />
        </Button>
      </div>

      {duplicate ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Reason for a second entry"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && reason.trim()) {
                event.preventDefault()
                onOverride(reason.trim())
              }
            }}
            placeholder="Reason for a second entry, e.g. evening class"
            maxLength={500}
            autoComplete="off"
            className="min-w-48 flex-1 bg-background"
          />
          <Button
            type="button"
            disabled={pending || !reason.trim()}
            onClick={() => onOverride(reason.trim())}
          >
            {pending ? 'Checking in...' : 'Check in again'}
          </Button>
          <FieldError messages={fieldErrors?.overrideReason} />
        </div>
      ) : null}
    </div>
  )
}

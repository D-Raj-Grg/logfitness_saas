import { NOTIFICATION_EVENTS } from '@/lib/notifications/labels'
import type { PinMessageWaiting } from '@/lib/db/notifications'
import { formatDateTime } from '@/lib/format'

/**
 * App invites and Forgot PIN texts still on their way. Their rows stay out of
 * the main log until final because the body holds the PIN; here the PIN is
 * masked by the database, so the desk can see they are queued, not missing.
 */
export function PinMessagesWaiting({
  rows,
  staffNames,
}: {
  rows: PinMessageWaiting[]
  staffNames: Record<string, string>
}) {
  if (rows.length === 0) return null
  const sending = rows.filter((r) => r.status === 'sending').length
  return (
    <details className="rounded-xl border border-amber-500/30 bg-amber-500/5" open={rows.length <= 10}>
      <summary className="cursor-pointer px-4 py-3 text-sm">
        <span className="font-medium text-amber-700 dark:text-amber-400">
          {rows.length} PIN message{rows.length === 1 ? '' : 's'} waiting to send
        </span>
        <span className="text-muted-foreground">
          {sending ? ` (${sending} with the SIM now)` : ''} — app invites and Forgot PIN texts. The PIN
          stays hidden; each one moves to the log below once sent.
        </span>
      </summary>
      <ul className="divide-y border-t text-sm">
        {rows.map((r) => (
          <li key={r.id} className="grid gap-1 px-4 py-2 sm:grid-cols-[10rem_8rem_12rem_1fr_6rem] sm:gap-3">
            <span className="text-xs tabular-nums text-muted-foreground">{formatDateTime(r.created_at)}</span>
            <span className="tabular-nums">{r.to_address}</span>
            <span>
              {NOTIFICATION_EVENTS[r.event as keyof typeof NOTIFICATION_EVENTS] ?? r.event}
              {r.created_by && staffNames[r.created_by] ? (
                <span className="block text-xs text-muted-foreground">{staffNames[r.created_by]}</span>
              ) : null}
            </span>
            <span className="truncate text-muted-foreground" title={r.body}>
              {r.body}
            </span>
            <span className="text-xs text-amber-700 dark:text-amber-400">
              {r.status === 'sending' ? 'Sending' : r.attempts > 0 ? 'Retrying' : 'Waiting'}
            </span>
          </li>
        ))}
      </ul>
    </details>
  )
}

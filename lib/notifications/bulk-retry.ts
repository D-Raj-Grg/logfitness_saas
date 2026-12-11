/**
 * Decides what "Retry selected" does with each message. Pure, so it can be
 * tested without a database (scripts/bulk-retry.test.mjs).
 *
 * Most messages are re-queued as written. App invites and Forgot PIN texts
 * cannot be (the PIN is blanked once final): they need a new PIN, and each new
 * PIN kills the one before it, so a member gets at most one -- and none if a
 * newer PIN message already exists.
 */

export const RETRYABLE_STATUSES = ['failed', 'cancelled', 'skipped']

export const PIN_EVENTS = ['pin_reset', 'app_invite', 'app_invite_ios', 'app_invite_android']

/** Older than this gets a warning: amounts and dates in the text may be stale. */
export const OLD_AFTER_DAYS = 7

/** A newer one of these replaces the older: only the latest is worth sending. */
const LATEST_ONLY = ['renewal_reminder', 'dues_reminder', 'birthday_greeting', 'visitor_follow_up']

export type BulkRetryRow = {
  id: string
  event: string
  status: string
  created_at: string
  member_id: string | null
  channel: string
  to_address?: string
  body?: string
}

/** Two rows with the same key say the same thing to the same person. */
function textKey(row: BulkRetryRow) {
  return JSON.stringify([
    row.channel,
    row.to_address ?? row.id,
    row.event,
    LATEST_ONLY.includes(row.event) ? null : (row.body ?? row.id),
  ])
}

export function planBulkRetry<T extends BulkRetryRow>(
  selected: T[],
  /** Every PIN message in the log for the selected members. */
  pinHistory: Pick<BulkRetryRow, 'member_id' | 'created_at'>[],
  /** Members with a PIN message still queued (hidden from the log). */
  waitingMemberIds: string[],
  now = new Date(),
  /** Log rows, any status, to the same people: an older text never overtakes a newer one. */
  textHistory: BulkRetryRow[] = []
) {
  const time = (value: string) => new Date(value).getTime()
  const newestPin = new Map<string, number>()
  for (const row of pinHistory) {
    if (!row.member_id) continue
    newestPin.set(row.member_id, Math.max(newestPin.get(row.member_id) ?? 0, time(row.created_at)))
  }

  const retryable = selected
    .filter((row) => RETRYABLE_STATUSES.includes(row.status))
    .sort((a, b) => time(b.created_at) - time(a.created_at) || b.id.localeCompare(a.id))

  const newestText = new Map<string, BulkRetryRow>()
  for (const row of textHistory) {
    const key = textKey(row)
    const best = newestText.get(key)
    if (
      !best ||
      time(row.created_at) > time(best.created_at) ||
      (time(row.created_at) === time(best.created_at) && row.id > best.id)
    ) {
      newestText.set(key, row)
    }
  }

  const resend: T[] = []
  const newPin: T[] = []
  const handled = new Set(waitingMemberIds)
  let superseded = 0
  let repeats = 0
  // Rows run newest first, so the first of each kind is the one that goes.
  const texts = new Set<string>()

  for (const row of retryable) {
    if (!PIN_EVENTS.includes(row.event)) {
      const key = textKey(row)
      const newest = newestText.get(key)
      if (texts.has(key) || (newest && newest.id !== row.id)) repeats += 1
      else {
        texts.add(key)
        resend.push(row)
      }
    } else if (
      !row.member_id ||
      handled.has(row.member_id) ||
      (newestPin.get(row.member_id) ?? 0) > time(row.created_at)
    ) {
      superseded += 1
    } else {
      handled.add(row.member_id)
      newPin.push(row)
    }
  }

  const cutoff = now.getTime() - OLD_AFTER_DAYS * 24 * 60 * 60 * 1000
  const old = resend.filter((row) => time(row.created_at) < cutoff).length

  return { resend, newPin, superseded, repeats, old }
}

// ---------------------------------------------------------------------------
// The retry box: one tick per message.
// ---------------------------------------------------------------------------

/** Ticked to begin with: more than this at once is what gets a SIM blocked. */
export const RETRY_BATCH = 25

/** What the box needs to know about one message the plan would send. */
export type RetryItem = {
  id: string
  event: string
  createdAt: string
  /** Member name, when the message belongs to one. */
  name: string | null
  to: string
  old: boolean
  /** Sends a new PIN, and ends the old one. */
  pin: boolean
  /** A reminder the member has since paid or renewed. */
  settled: boolean
  /** The member has left or was archived. */
  left: boolean
}

/** The newest batch of messages with nothing against them. */
export function defaultTicks(items: RetryItem[]) {
  return (
    items
      // A PIN text carries no stale amounts: age does not matter to it.
      .filter((item) => !item.settled && !item.left && (item.pin || !item.old))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, RETRY_BATCH)
      .map((item) => item.id)
  )
}

/**
 * The server's second look. Only ticked messages go, and one that was paid or
 * whose member left after the box opened is dropped: the box showed no warning
 * on it (`warned` lists the ticks that did carry one).
 */
export function stillSendable<T extends RetryItem>(items: T[], ids: string[], warned: string[]) {
  const ticked = new Set(ids)
  const accepted = new Set(warned)
  return items.filter(
    (item) => ticked.has(item.id) && ((!item.settled && !item.left) || accepted.has(item.id))
  )
}

/** Whether a reminder has been overtaken by what the member did since. */
export function isSettled(
  event: string,
  createdAt: string,
  duePaisa: number,
  /** created_at of the member's memberships that were not cancelled. */
  boughtAt: string[]
) {
  if (event === 'dues_reminder') return duePaisa <= 0
  if (event === 'renewal_reminder') {
    return boughtAt.some((bought) => new Date(bought) > new Date(createdAt))
  }
  return false
}

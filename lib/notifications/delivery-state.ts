/**
 * What a row of the notifications log says about where its message is. "Waiting"
 * covers queued, scheduled, retrying and held, which a SIM that sends one SMS a
 * minute makes worth telling apart. Pure, so it is tested without a database
 * (scripts/delivery-state.test.mjs).
 */

export type SendQueue = {
  route: 'sim' | 'gateway'
  /** Seconds the SIM leaves between SMS. */
  gapSec: number
  maxTries: number
  giveUpHours: number
  /** Why the SIM is sending nothing right now; null when it is. */
  hold: string | null
  /** Place in line of each SMS that is due now, 1 first. */
  positions: Record<string, number>
}

export type DeliveryRow = {
  id: string
  status: string
  channel: string
  attempts: number
  next_attempt_at: string
  scheduled_for: string
  retry_window_started_at: string
  /** When the SIM or gateway last took it. */
  sent_at: string | null
  delivered_at: string | null
  delivery_status: string | null
  last_error: string | null
}

export type DeliveryState = {
  label: string
  /** Which colour: a status, or `delivered` / `held`. */
  tone: 'queued' | 'sending' | 'sent' | 'delivered' | 'held' | 'failed' | 'cancelled' | 'skipped'
  lines: string[]
}

/** "about 12 min", "about 2 h". An estimate: long messages take longer. */
export function roughly(seconds: number) {
  const minutes = Math.max(1, Math.ceil(seconds / 60))
  if (minutes < 90) return `about ${minutes} min`
  return `about ${Math.round(minutes / 60)} h`
}

export function deliveryState(
  row: DeliveryRow,
  queue: SendQueue,
  /** How to write a moment: time only for today. */
  at: (value: string) => string,
  now = Date.now()
): DeliveryState {
  const time = (value: string) => new Date(value).getTime()

  if (row.status === 'sending') {
    return { label: 'Sending', tone: 'sending', lines: row.sent_at ? [`with the SIM since ${at(row.sent_at)}`] : [] }
  }

  if (row.status === 'sent') {
    const sent = row.sent_at ? [`sent ${at(row.sent_at)}`] : []
    if (row.delivery_status === 'delivered') {
      const took =
        row.sent_at && row.delivered_at
          ? Math.max(0, Math.round((time(row.delivered_at) - time(row.sent_at)) / 60_000))
          : null
      return {
        label: 'Delivered',
        tone: 'delivered',
        lines: row.delivered_at
          ? [
              ...sent,
              `delivered ${at(row.delivered_at)}${took === null ? '' : ` (${took < 1 ? 'under 1' : took} min)`}`,
            ]
          : sent,
      }
    }
    if (row.delivery_status === 'failed') {
      return { label: 'Not delivered', tone: 'failed', lines: sent }
    }
    return {
      label: 'Sent',
      tone: 'sent',
      lines: row.delivery_status === 'pending' ? [...sent, 'no delivery report yet'] : sent,
    }
  }

  if (row.status === 'failed') {
    return { label: 'Failed', tone: 'failed', lines: row.sent_at ? [`last try ${at(row.sent_at)}`] : [] }
  }
  if (row.status === 'cancelled') return { label: 'Cancelled', tone: 'cancelled', lines: [] }
  if (row.status === 'skipped') return { label: 'Not sent', tone: 'skipped', lines: [] }

  const due = Math.max(time(row.next_attempt_at), time(row.scheduled_for))
  // A row the SIM handed back also has no tries and a time just ahead; its
  // error tells it apart from one that is really waiting for its send time.
  if (row.attempts === 0 && !row.last_error && due > now) {
    const later = time(row.scheduled_for) > time(row.next_attempt_at) ? row.scheduled_for : row.next_attempt_at
    return { label: 'Scheduled', tone: 'queued', lines: [`goes ${at(later)}`] }
  }
  if (row.channel !== 'sms') return { label: 'Queued', tone: 'queued', lines: [] }

  const givesUp = new Date(
    time(row.retry_window_started_at) + queue.giveUpHours * 3_600_000
  ).toISOString()
  if (queue.hold) {
    return { label: 'On hold', tone: 'held', lines: [queue.hold, `gives up ${at(givesUp)}`] }
  }
  if (row.attempts > 0) {
    const tries = `try ${row.attempts + 1} of ${queue.maxTries}`
    return {
      label: 'Retrying',
      tone: 'queued',
      lines: [due > now ? `${tries} · not before ${at(row.next_attempt_at)}` : tries],
    }
  }
  const place = queue.positions[row.id]
  if (queue.route !== 'sim' || !place) return { label: 'Queued', tone: 'queued', lines: [] }
  return {
    label: `Queued · #${place}`,
    tone: 'queued',
    lines: [roughly(place * queue.gapSec)],
  }
}

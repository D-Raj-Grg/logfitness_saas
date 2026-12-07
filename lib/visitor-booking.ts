/**
 * Visits booked in the members' app. A booking is a visitors row with
 * source = 'app' that the desk has not yet marked Arrived (arrived_at is
 * null). Until then it is a promise, not a visit: it gets no SMS of any kind
 * (owner decision, 2026-12-07; enforced in Postgres) and its date is the day
 * the person wants to come.
 * Pure helpers, so the table, the row menu and the server actions agree.
 */

export type BookingFields = {
  source: string
  arrived_at: string | null
  status: string
}

/**
 * Booked in the app and not yet walked in: the one state the desk acts on. A
 * booking that has since become a member (`converted`) is not waiting for
 * anything -- it is a member's record now, and message and Arrived rules for
 * visitors no longer apply to it.
 */
export function isPendingAppBooking(visitor: BookingFields) {
  return (
    visitor.source === 'app' &&
    visitor.arrived_at === null &&
    visitor.status !== 'converted'
  )
}

/**
 * What the visit date means for this row: "Visited" for a walk-in or someone
 * marked Arrived, "Wants to visit" for a booking still to come (today
 * included), "Wanted to visit" once the day has passed without them arriving.
 * `visitedOn` and `today` are YYYY-MM-DD, which compare correctly as strings.
 */
export function visitDateLabel(
  visitor: BookingFields & { visited_on: string },
  today: string
) {
  if (!isPendingAppBooking(visitor)) return 'Visited'
  return visitor.visited_on >= today ? 'Wants to visit' : 'Wanted to visit'
}

/**
 * A deliberately loose ILIKE pattern for a normalised mobile: the ten digits in
 * order with anything between them, so "98123 45678" and "+977-9812345678" are
 * both candidates. PostgREST cannot normalise a column, so the database
 * narrows and `normaliseMsisdn` makes the exact call on each candidate.
 */
export function looseMsisdnPattern(msisdn: string) {
  return `%${msisdn.split('').join('%')}%`
}

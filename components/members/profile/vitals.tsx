import Link from 'next/link'

import { addDays, daysBetween, formatDate, formatMoney } from '@/lib/format'
import { lastVisitLabel } from '@/lib/last-visit'
import { cn } from '@/lib/utils'

export type MemberVitalsProps = {
  memberId: string
  /** YYYY-MM-DD in the gym's timezone. */
  today: string
  lastVisitOn: string | null
  /** attended_on values covering at least the last 56 days (listVisitDays). */
  visitDays: string[]
  /** Shortens the weekly average for someone newer than 8 weeks. */
  joinedOn?: string | null
  duePaisa: number
  oldestDueOn?: string | null
  /** Omit to leave "Paid so far" out. Refunds are negative rows. */
  payments?: { amount_paisa: number }[]
  membershipCount?: number
}

function Vital({
  label,
  value,
  hint,
  href,
  danger = false,
}: {
  label: string
  value: React.ReactNode
  hint?: React.ReactNode
  href?: string
  danger?: boolean
}) {
  const body = (
    <>
      <span className="text-xs text-muted-foreground">{label}</span>
      <span
        className={cn(
          'text-lg font-semibold tabular-nums break-words',
          danger && 'text-destructive'
        )}
      >
        {value}
      </span>
      {hint ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
    </>
  )
  const cell = 'flex min-w-0 flex-col gap-0.5 bg-card px-4 py-3'

  return href ? (
    <Link
      href={href}
      className={cn(
        cell,
        'transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring'
      )}
    >
      {body}
    </Link>
  ) : (
    <div className={cell}>{body}</div>
  )
}

/** Distinct days visited in the last `span` days, today included. */
function visitsWithin(visitDays: string[], today: string, span: number) {
  const from = addDays(today, 1 - span)
  return new Set(visitDays.filter((day) => day >= from && day <= today)).size
}

function weeklyHint(visitDays: string[], today: string, joinedOn?: string | null) {
  const age = joinedOn ? daysBetween(joinedOn, today) + 1 : 56
  // Never less than one week, and never longer than the window being counted.
  const span = Math.min(56, Math.max(7, age))
  const count = visitsWithin(visitDays, today, span)
  if (count === 0) return span === 56 ? 'None in 8 weeks' : 'No visits yet'
  const weekly = count / (span / 7)
  return weekly < 1 ? 'Less than 1 a week' : `About ${Math.round(weekly)} a week`
}

export function MemberVitals({
  memberId,
  today,
  lastVisitOn,
  visitDays,
  joinedOn,
  duePaisa,
  oldestDueOn,
  payments,
  membershipCount,
}: MemberVitalsProps) {
  const lastVisit = lastVisitLabel(lastVisitOn, today)

  return (
    <div
      className={cn(
        'grid gap-px overflow-hidden rounded-lg border bg-border',
        payments ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-1 sm:grid-cols-3'
      )}
    >
      <Vital
        label="Last visit"
        value={lastVisit.label}
        hint={lastVisitOn ? formatDate(lastVisitOn) : 'Never checked in'}
        href={`/members/${memberId}?tab=attendance`}
      />
      <Vital
        label="Visits, last 30 days"
        value={visitsWithin(visitDays, today, 30)}
        hint={weeklyHint(visitDays, today, joinedOn)}
      />
      {payments ? (
        <Vital
          label="Paid so far"
          value={formatMoney(payments.reduce((sum, row) => sum + row.amount_paisa, 0))}
          hint={
            membershipCount === undefined
              ? null
              : `${membershipCount} membership${membershipCount === 1 ? '' : 's'} bought`
          }
        />
      ) : null}
      <Vital
        label="Dues"
        value={formatMoney(duePaisa)}
        danger={duePaisa > 0}
        hint={
          duePaisa > 0
            ? oldestDueOn
              ? `Oldest from ${formatDate(oldestDueOn)}`
              : 'Outstanding'
            : 'Nothing owed'
        }
      />
    </div>
  )
}

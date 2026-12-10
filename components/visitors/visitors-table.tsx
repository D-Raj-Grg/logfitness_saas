'use client'

import Link from 'next/link'

import { Badge } from '@/components/ui/badge'
import { VisitorRowActions } from '@/components/visitors/visitor-row-actions'
import type { AppBookingHint, VisitorRow } from '@/lib/db/visitors'
import { daysBetween, formatDate } from '@/lib/format'
import { normaliseMsisdn } from '@/lib/phone/format'
import { cn } from '@/lib/utils'
import { isPendingAppBooking, visitDateLabel } from '@/lib/visitor-booking'

/** A new visitor left this long without a call is called out. */
const LATE_AFTER_DAYS = 3

function plural(count: number, unit: string) {
  return `${count} ${unit}${count === 1 ? '' : 's'}`
}

function ago(date: string, today: string) {
  const days = daysBetween(date, today)
  if (days < 0) return formatDate(date)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  if (days < 14) return `${days} days ago`
  if (days < 60) return `${plural(Math.floor(days / 7), 'week')} ago`
  return `${plural(Math.floor(days / 30), 'month')} ago`
}

/** The "how long / when next" column, in words. */
function timing(
  visitor: VisitorRow,
  today: string
): { main: string; sub?: string; urgent?: boolean } {
  // Once someone has been called, the next call matters more than the booked day.
  if (isPendingAppBooking(visitor) && !visitor.follow_up_on) {
    return {
      main: visitor.visited_on === today ? 'Today' : formatDate(visitor.visited_on),
      sub: visitDateLabel(visitor, today),
    }
  }

  const visited = ago(visitor.visited_on, today)

  switch (visitor.status) {
    case 'converted':
      return { main: 'Joined', sub: `Visited ${visited.toLowerCase()}` }
    case 'lost':
      return { main: 'Not coming', sub: `Visited ${visited.toLowerCase()}` }
    case 'contacted': {
      if (!visitor.follow_up_on) return { main: 'No call date', sub: 'Following up' }
      const due = daysBetween(today, visitor.follow_up_on)
      if (due < 0) return { main: `Overdue ${plural(-due, 'day')}`, urgent: true }
      if (due === 0) return { main: 'Call today', urgent: true }
      return {
        main: due === 1 ? 'Call tomorrow' : `Call ${formatDate(visitor.follow_up_on)}`,
      }
    }
    default:
      return {
        main: visited,
        urgent: daysBetween(visitor.visited_on, today) > LATE_AFTER_DAYS,
      }
  }
}

export function VisitorsTable({
  rows,
  branchNames,
  showBranch,
  planNames,
  plans,
  memberMatches,
  canDelete,
  canMessage,
  canMarkArrived,
  hints,
  today,
  canOpenMember = true,
  canRegister = true,
}: {
  rows: VisitorRow[]
  branchNames: Record<string, string>
  /** One branch means the same name on every row. */
  showBranch: boolean
  planNames: Record<string, string>
  /** For the edit dialog. */
  plans: { id: string; name: string; is_active: boolean }[]
  /** Open visitors whose number is already a member's: visitor id → member. */
  memberMatches: Record<string, { id: string; memberCode: string }>
  /** Owner-only, mirroring the RLS delete policy. */
  canDelete: boolean
  canMessage: boolean
  /** Owner, manager and front desk: the people who may tap Arrived. */
  canMarkArrived: boolean
  /** Staff-only match notes for app bookings, by visitor id. */
  hints: Record<string, AppBookingHint>
  /** The gym's today (YYYY-MM-DD). */
  today: string
  /** members.view: member badges are not links without it. */
  canOpenMember?: boolean
  /** members.edit: the Register button on each visitor. */
  canRegister?: boolean
}) {
  return (
    <ul className="@container divide-y rounded-lg border">
      {rows.map((visitor) => {
        const hint = hints[visitor.id]
        const member = memberMatches[visitor.id] ?? hint?.member
        const when = timing(visitor, today)
        const detail = [
          visitor.interested_plan_id
            ? (planNames[visitor.interested_plan_id] ?? 'A plan since removed')
            : null,
          // Call notes are prepended, so the first line is the latest.
          visitor.note?.split('\n')[0],
          hint?.visitedBefore ? 'Visited before' : null,
        ]
          .filter(Boolean)
          .join(' · ')

        return (
          <li
            key={visitor.id}
            className="flex flex-col gap-2 px-3 py-2.5 @3xl:grid @3xl:grid-cols-[minmax(0,1fr)_9rem_21rem] @3xl:items-center @3xl:gap-3"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium break-words">{visitor.full_name}</span>
                {member && visitor.status !== 'converted' ? (
                  <Badge
                    variant="secondary"
                    className="rounded-md"
                    title={`Member ${member.memberCode}`}
                    render={
                      canOpenMember ? <Link href={`/members/${member.id}`} /> : undefined
                    }
                  >
                    Already a member
                  </Badge>
                ) : null}
                {normaliseMsisdn(visitor.phone) ? null : (
                  <Badge variant="destructive" className="rounded-md">
                    Check number
                  </Badge>
                )}
                {visitor.kind === 'guest' ? (
                  <Badge variant="outline" className="rounded-md">
                    Guest
                  </Badge>
                ) : null}
                {visitor.source === 'app' ? (
                  <Badge variant="outline" className="rounded-md">
                    App booking
                  </Badge>
                ) : null}
              </div>
              <p className="flex min-w-0 gap-1.5 text-sm text-muted-foreground">
                <span className="shrink-0 tabular-nums select-all">{visitor.phone}</span>
                {detail ? (
                  <span className="truncate" title={visitor.note ?? undefined}>
                    · {detail}
                  </span>
                ) : null}
              </p>
            </div>

            <div className="flex flex-wrap items-baseline gap-x-2 text-sm @3xl:flex-col @3xl:gap-0">
              <span
                className={cn(
                  when.urgent ? 'font-semibold text-foreground' : 'text-muted-foreground'
                )}
                title={`Visit date ${formatDate(visitor.visited_on)}`}
              >
                {when.main}
              </span>
              {when.sub ? (
                <span className="text-xs text-muted-foreground">{when.sub}</span>
              ) : null}
              {showBranch ? (
                <span className="text-xs text-muted-foreground">
                  {branchNames[visitor.branch_id] ?? 'Unknown branch'}
                </span>
              ) : null}
            </div>

            <VisitorRowActions
              visitor={visitor}
              today={today}
              // The visitor's own plan stays on offer even once it is retired.
              plans={plans
                .filter((plan) => plan.is_active || plan.id === visitor.interested_plan_id)
                .map(({ id, name }) => ({ id, name }))}
              canDelete={canDelete}
              canMessage={canMessage}
              canMarkArrived={canMarkArrived}
              canOpenMember={canOpenMember}
              canRegister={canRegister}
            />
          </li>
        )
      })}
    </ul>
  )
}

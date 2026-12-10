import { contactLists, expiringWithin } from '@/components/reports/overview/contact-lists'
import { ContactToday, type ContactList } from '@/components/reports/overview/contact-today'
import type { listDueFollowUps } from '@/lib/db/member-activity'
import type { PendingPinResetRequest } from '@/lib/db/pin-reset-requests'
import type { PendingRenewalRequest } from '@/lib/db/renewal-requests'
import type { ReportsOverview } from '@/lib/db/reports-overview'
import type { listDueVisitorFollowUps } from '@/lib/db/visitors'
import { daysBetween, formatDate, formatMoney } from '@/lib/format'
import type { Permissions } from '@/lib/permissions'
import { relativeTimeLabel } from '@/lib/relative-time'
import { canViewMembers, canViewReports } from '@/lib/roles'

const asked = (at: string) => `Asked ${relativeTimeLabel(at) ?? formatDate(at)}`

const REQUESTS = { href: '/members/requests', label: 'Open requests' }

/** When a follow-up was due, said the way the desk would. */
function dueLabel(due: string, today: string) {
  const late = daysBetween(due, today)
  return late > 0
    ? `Overdue by ${late} ${late === 1 ? 'day' : 'days'} (${formatDate(due)})`
    : 'Due today'
}

/**
 * The people the desk should act on today, one tab per reason. ContactToday is
 * a Client Component, so a list the role may not see is never built into its
 * props, and an empty one is left out.
 */
export function DoToday({
  overview,
  followUps,
  visitorFollowUps,
  renewals,
  pinResets,
  perms,
}: {
  overview: ReportsOverview
  followUps: Awaited<ReturnType<typeof listDueFollowUps>>
  visitorFollowUps: Awaited<ReturnType<typeof listDueVisitorFollowUps>>
  renewals: PendingRenewalRequest[]
  pinResets: PendingPinResetRequest[]
  perms: Permissions
}) {
  const members = canViewMembers(perms)
  const visitors = perms.includes('visitors.view')
  if (!members && !visitors) return null

  const expiring = expiringWithin(overview, 7)
  const shared = contactLists({ ...overview, expiring }, perms)
  const find = (key: string) => shared.find((list) => list.key === key)!

  const lists: ContactList[] = []

  // Members and visitors share one list, oldest first. Each source is empty for
  // a role that may not see it.
  const due = [
    ...followUps.map((row) => ({
      // The queries only return rows that have a date.
      on: row.follow_up_on!,
      row: {
        id: row.id,
        name: row.member.full_name,
        phone: row.member.phone || null,
        href: `/members/${row.member_id}`,
        detail: `${dueLabel(row.follow_up_on!, overview.today)} · ${row.body}`,
      },
    })),
    ...visitorFollowUps.map((row) => ({
      on: row.follow_up_on!,
      row: {
        id: row.id,
        name: row.full_name,
        phone: row.phone || null,
        href: '/visitors?view=followup',
        // The note is kept newest first, so its first line is the latest.
        detail: [
          'Visitor',
          dueLabel(row.follow_up_on!, overview.today),
          row.note?.split('\n')[0].trim(),
        ]
          .filter(Boolean)
          .join(' · '),
      },
    })),
  ].sort((a, b) => a.on.localeCompare(b.on))

  lists.push({
    key: 'follow-ups',
    title: 'Follow-ups due',
    count: due.length,
    stake: 'Promised a follow-up',
    action: visitorFollowUps.length
      ? 'Call them, then mark it done or log the call.'
      : 'Call them, then mark it done on their page.',
    empty: 'No follow-ups are due.',
    rows: due.map((entry) => entry.row),
  })

  if (members) {
    lists.push(
      {
        key: 'renewals',
        title: 'Renewal requests',
        count: renewals.length,
        stake: 'Waiting for a call',
        action: 'Call them and renew the plan.',
        empty: 'No one is waiting.',
        more: REQUESTS,
        rows: renewals.map((row) => {
          const phone = row.member?.phone || row.phone || null
          return {
            id: row.id,
            name: row.member?.full_name ?? 'Unknown member',
            phone,
            href: `/members/${row.member_id}`,
            detail: [
              asked(row.last_requested_at),
              row.member?.member_code,
              row.phone && row.phone !== phone ? `also gave ${row.phone}` : null,
              row.note,
            ]
              .filter(Boolean)
              .join(' · '),
          }
        }),
      },
      {
        ...find('expiring'),
        title: 'Expiring in 7 days',
        stake: canViewReports(perms)
          ? `${expiring.truncated ? 'Over ' : ''}${formatMoney(expiring.value_paisa)} in renewals`
          : 'Ask them to renew',
        empty: 'No memberships end in the next 7 days.',
        more: { href: '/members?status=expiring', label: 'All expiring members' },
      }
    )
  }

  if (visitors) lists.push(find('enquiries'))

  if (members) {
    lists.push(
      {
        ...find('quiet'),
        // The full report is behind its own permission.
        more: canViewReports(perms) ? find('quiet').more : undefined,
      },
      {
        key: 'pin-resets',
        title: 'PIN reset requests',
        count: pinResets.length,
        stake: 'Waiting for a new app PIN',
        action: 'Send them a new PIN from the requests page.',
        empty: 'No one is waiting.',
        more: REQUESTS,
        rows: pinResets.map((row) => ({
          id: row.id,
          name: row.member?.full_name ?? 'Unknown member',
          phone: row.member?.phone || null,
          href: REQUESTS.href,
          detail: [asked(row.last_requested_at), row.member?.member_code]
            .filter(Boolean)
            .join(' · '),
        })),
      }
    )
  }

  const open = lists.filter((list) => list.count > 0)
  if (open.length === 0) {
    return (
      <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
        Nothing to do right now.
      </p>
    )
  }

  // Keyed by the set of tabs: a refresh that removes the open one starts again.
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Do today</h2>
      <ContactToday key={open.map((list) => list.key).join()} lists={open} />
    </section>
  )
}

import type { ReportsOverview } from '@/lib/db/reports-overview'
import { addDays, daysBetween, formatDate, formatMoney } from '@/lib/format'
import type { Permissions } from '@/lib/permissions'

import type { ContactList } from './contact-today'

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Without a card their visits may simply not be recorded. */
const noCard = (row: { has_card: boolean }) => (row.has_card ? '' : ' · no card')

/**
 * The part of the 14-day expiring list that ends within `days`. The rows come
 * ordered by end date and capped, so `truncated` means more of them fall inside
 * the window than were sent and the count and value are only a minimum.
 */
export function expiringWithin(
  data: ReportsOverview,
  days: number
): ReportsOverview['expiring'] & { truncated: boolean } {
  const cutoff = addDays(data.today, days)
  const rows = data.expiring.rows.filter((row) => row.end_date <= cutoff)
  return {
    rows,
    count: rows.length,
    value_paisa: rows.reduce((sum, row) => sum + Number(row.value_paisa), 0),
    truncated: rows.length === data.expiring.rows.length && data.expiring.count > rows.length,
  }
}

export function contactLists(data: ReportsOverview, perms: Permissions): ContactList[] {
  const canMembers = perms.includes('members.view')
  const canVisitors = perms.includes('visitors.view')
  // Plan values are takings: they stay behind the reports permission.
  const value = (paisa: number) => (perms.includes('reports.view') ? ` · ${formatMoney(paisa)}` : '')

  const person = (row: { id: string; full_name: string; phone: string | null }) => ({
    id: row.id,
    name: row.full_name,
    phone: row.phone,
    href: canMembers ? `/members/${row.id}` : null,
  })

  return [
    {
      key: 'expiring',
      title: 'Expiring in 14 days',
      count: data.expiring.count,
      stake: `${formatMoney(data.expiring.value_paisa)} in renewals`,
      action: 'Remind them to renew before the plan ends.',
      empty: 'No memberships end in the next 14 days.',
      rows: data.expiring.rows.map((row) => {
        const days = daysBetween(data.today, row.end_date)
        const when = days === 0 ? 'today' : `in ${plural(days, 'day')}`
        return {
          ...person(row),
          detail: `Ends ${formatDate(row.end_date)} (${when}) · ${row.plan_name}${value(row.value_paisa)}`,
        }
      }),
    },
    {
      key: 'lapsed',
      title: 'Lapsed in last 30 days',
      count: data.lapsed.count,
      stake: `${formatMoney(data.lapsed.value_paisa)} to win back`,
      action: 'Call and invite them back while the habit is fresh.',
      empty: 'Nobody has lapsed in the last 30 days.',
      more: { href: '/reports/expired', label: 'All expired members' },
      rows: data.lapsed.rows.map((row) => ({
        ...person(row),
        detail: `Ended ${formatDate(row.end_date)} · ${row.plan_name}${value(row.value_paisa)}`,
      })),
    },
    {
      key: 'quiet',
      title: 'Not seen 14+ days',
      count: data.quiet.count,
      stake: 'Active, but may not renew',
      action: 'Ask how they are and when they are coming next.',
      empty: 'Every active member has been in during the last 14 days.',
      more: { href: '/reports/absent', label: 'Full absent report' },
      rows: data.quiet.rows.map((row) => ({
        ...person(row),
        detail:
          (row.last_seen_on
            ? `Last seen ${formatDate(row.last_seen_on)} · ${plural(row.days_absent, 'day')} ago`
            : `No check-in on record · ${plural(row.days_absent, 'day')}`) + noCard(row),
      })),
    },
    {
      key: 'enquiries',
      title: 'Walk-ins to follow up',
      count: data.enquiries.count,
      stake: 'Possible new members',
      action: 'Visited in the last 30 days and still marked new.',
      empty: canVisitors
        ? 'No walk-ins are waiting for a follow-up.'
        : 'Your role cannot see visitor details.',
      more: canVisitors ? { href: '/visitors', label: 'Open visitors' } : undefined,
      rows: (canVisitors ? data.enquiries.rows : []).map((row) => ({
        id: row.id,
        name: row.full_name,
        phone: row.phone,
        href: canVisitors ? '/visitors' : null,
        detail: `Visited ${formatDate(row.visited_on)}`,
      })),
    },
    {
      key: 'joiners',
      title: 'New members rarely coming',
      count: data.joiners.count,
      stake: `Of ${data.joiners.total} who joined in 12 weeks`,
      action: 'Coming less than once a week. Help them start a routine.',
      empty: 'No recent joiner is coming less than once a week.',
      rows: data.joiners.rows.map((row) => ({
        ...person(row),
        detail: `Joined ${formatDate(row.joined_on)} · ${plural(row.visits, 'visit')} in ${plural(row.days_in, 'day')}${noCard(row)}`,
      })),
    },
  ]
}

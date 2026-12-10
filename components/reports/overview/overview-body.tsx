import { ArrowDown, ArrowUp, Minus } from 'lucide-react'

import { StatTile } from '@/components/app/stat-tile'
import { ChartCard, ChartEmpty } from '@/components/dashboard/chart-card'
import { BarList } from '@/components/reports/bar-list'
import { VisitHeatmap } from '@/components/reports/visit-heatmap'
import { reportsOverview, type ReportsOverview } from '@/lib/db/reports-overview'
import { daysBetween, formatDate, formatMoney } from '@/lib/format'
import type { Permissions } from '@/lib/permissions'

import { JoinedLostChart, WeeklyCollectionsChart } from './charts-lazy'
import { ContactToday, type ContactList } from './contact-today'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Without a card their visits may simply not be recorded. */
const noCard = (row: { has_card: boolean }) => (row.has_card ? '' : ' · no card')

function contactLists(data: ReportsOverview, perms: Permissions): ContactList[] {
  const canMembers = perms.includes('members.view')
  const canVisitors = perms.includes('visitors.view')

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
          detail: `Ends ${formatDate(row.end_date)} (${when}) · ${row.plan_name} · ${formatMoney(row.value_paisa)}`,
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
      rows: data.lapsed.rows.map((row) => ({
        ...person(row),
        detail: `Ended ${formatDate(row.end_date)} · ${row.plan_name} · ${formatMoney(row.value_paisa)}`,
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

function MonthChange({ current, previous }: { current: number; previous: number }) {
  const difference = current - previous
  const Icon = difference > 0 ? ArrowUp : difference < 0 ? ArrowDown : Minus
  const percent = previous > 0 ? Math.round((100 * Math.abs(difference)) / previous) : null
  const words =
    difference === 0
      ? 'Same as'
      : `${difference > 0 ? 'Up' : 'Down'} ${percent === null ? formatMoney(Math.abs(difference)) : `${percent}%`} on`

  return (
    <span className="mt-1 flex items-start gap-1 text-sm">
      <Icon aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>
        {words} the same days last month ({formatMoney(previous)})
      </span>
    </span>
  )
}

export async function OverviewBody({
  branchIds,
  perms,
}: {
  branchIds: string[] | null
  perms: Permissions
}) {
  const data = await reportsOverview(branchIds)

  const weeks = data.weekly_collections ?? []
  const months = data.movement.map((row) => ({
    month: row.month,
    new_members: Number(row.new_members),
    lost: Number(row.lost),
  }))
  const thisMonth = months.find((row) => row.month.slice(0, 7) === data.today.slice(0, 7))

  const walkins = Object.values(data.walkins).reduce((sum, n) => sum + n, 0)
  const joined = data.walkins.converted ?? 0
  const followedUp = walkins - (data.walkins.new ?? 0)
  const share = (n: number) => `${Math.round((100 * n) / walkins)}%`

  return (
    <>
      <Section title="Contact today">
        <ContactToday lists={contactLists(data, perms)} />
      </Section>

      <Section title="Money">
        <div className="grid gap-3 lg:grid-cols-3 print:block print:space-y-3">
          <div className="grid content-start gap-3 sm:grid-cols-2 lg:grid-cols-1 print:grid-cols-2">
            <StatTile
              label="Collected this month"
              value={formatMoney(data.month.collected_paisa)}
              footer={
                <MonthChange
                  current={data.month.collected_paisa}
                  previous={data.month.previous_paisa}
                />
              }
            />
            <StatTile
              label="Dues outstanding"
              value={formatMoney(data.dues.value_paisa)}
              hint={`Owed by ${plural(data.dues.count, 'member')}`}
              href={perms.includes('payments.view') ? '/payments?view=arrears' : undefined}
            />
          </div>
          <div className="min-w-0 break-inside-avoid lg:col-span-2">
            <ChartCard
              title="Weekly collections"
              description="Last 12 weeks. The faded, dashed bar is this week, still unfinished."
              href="/reports/revenue"
              linkLabel="Revenue report"
            >
              {weeks.some((week) => week.paisa !== 0) ? (
                <WeeklyCollectionsChart weeks={weeks} />
              ) : (
                <ChartEmpty>Nothing has been collected in the last 12 weeks.</ChartEmpty>
              )}
              <p className="text-xs text-muted-foreground">
                Records start in September 2026, so earlier weeks are not a true low.
              </p>
            </ChartCard>
          </div>
        </div>
      </Section>

      <Section title="Members">
        <div className="grid gap-3 lg:grid-cols-3 print:block print:space-y-3">
          <div>
            <StatTile
              label="Active now"
              value={String(data.active_members)}
              hint={
                thisMonth
                  ? `This month so far: ${thisMonth.new_members} new, ${thisMonth.lost} lost`
                  : undefined
              }
              href={perms.includes('members.view') ? '/members' : undefined}
            />
          </div>
          <div className="min-w-0 break-inside-avoid lg:col-span-2">
            <ChartCard
              title="New and lost members each month"
              description="Renewals are not counted as new. The current month is still running."
              href="/reports/movement"
              linkLabel="Movement report"
            >
              {months.some((row) => row.new_members || row.lost) ? (
                <JoinedLostChart months={months} />
              ) : (
                <ChartEmpty>No new or lost members in the last six months.</ChartEmpty>
              )}
              <p className="text-xs text-muted-foreground">
                Many existing members were entered in September 2026, so that month is not real
                growth.
              </p>
            </ChartCard>
          </div>
        </div>
      </Section>

      <div className="grid gap-3 xl:grid-cols-3 print:block print:space-y-3">
        <div className="min-w-0 break-inside-avoid xl:col-span-2">
          <ChartCard
            title="Busy hours"
            description="Check-ins by day and hour, last 60 days. Plan staff and classes around it."
            href="/reports/attendance"
            linkLabel="Attendance report"
          >
            <VisitHeatmap cells={data.heatmap} />
          </ChartCard>
        </div>
        <div className="min-w-0 break-inside-avoid">
          <ChartCard
            title="Walk-ins to members"
            description={
              walkins
                ? `Last 90 days: ${joined} of ${walkins} joined (${share(joined)}), matched by phone.`
                : 'Last 90 days.'
            }
            href={perms.includes('visitors.view') ? '/visitors' : undefined}
            linkLabel="Visitors"
          >
            <BarList
              empty="No walk-ins recorded in the last 90 days."
              items={
                walkins
                  ? [
                      { label: 'Walked in', value: walkins, display: String(walkins) },
                      {
                        label: 'Followed up',
                        value: followedUp,
                        display: String(followedUp),
                        hint: share(followedUp),
                      },
                      {
                        label: 'Joined',
                        value: joined,
                        display: String(joined),
                        hint: share(joined),
                      },
                    ]
                  : []
              }
            />
          </ChartCard>
        </div>
      </div>
    </>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  )
}

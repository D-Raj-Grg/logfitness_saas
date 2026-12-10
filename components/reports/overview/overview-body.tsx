import { ArrowDown, ArrowUp, Minus } from 'lucide-react'

import { StatTile } from '@/components/app/stat-tile'
import { ChartCard, ChartEmpty } from '@/components/dashboard/chart-card'
import { BarList } from '@/components/reports/bar-list'
import { VisitHeatmap } from '@/components/reports/visit-heatmap'
import { reportsOverview } from '@/lib/db/reports-overview'
import { formatMoney } from '@/lib/format'
import type { Permissions } from '@/lib/permissions'

import { JoinedLostChart, WeeklyCollectionsChart } from './charts-lazy'
import { contactLists, plural } from './contact-lists'
import { ContactToday } from './contact-today'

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
          <div className="flex min-w-0 flex-col break-inside-avoid lg:col-span-2">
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
          <div className="flex min-w-0 flex-col break-inside-avoid lg:col-span-2">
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
        <div className="flex min-w-0 flex-col break-inside-avoid xl:col-span-2">
          <ChartCard
            title="Busy hours"
            description="Check-ins by day and hour, last 60 days. Plan staff and classes around it."
            href="/reports/attendance"
            linkLabel="Attendance report"
          >
            <VisitHeatmap cells={data.heatmap} />
          </ChartCard>
        </div>
        <div className="flex min-w-0 flex-col break-inside-avoid">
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

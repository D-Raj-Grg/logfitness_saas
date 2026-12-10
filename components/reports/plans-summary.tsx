import { StatTile } from '@/components/app/stat-tile'
import { BarList } from '@/components/reports/bar-list'
import { ReportPanel, TILE_GRID } from '@/components/reports/revenue-movement-plans-layout'
import type { planMix } from '@/lib/db/reports'
import { formatMoney } from '@/lib/format'

type Row = Awaited<ReturnType<typeof planMix>>[number]

/** Whole-scope totals: the same plan sold at two branches is one bar. */
export function PlansSummary({ rows }: { rows: Row[] }) {
  const byPlan = new Map<string, { name: string; active: number; value: number }>()
  for (const row of rows) {
    const plan = byPlan.get(row.plan_id) ?? { name: row.plan_name, active: 0, value: 0 }
    plan.active += row.active_memberships
    plan.value += row.revenue_paisa
    byPlan.set(row.plan_id, plan)
  }
  const plans = Array.from(byPlan.values())
  const byActive = [...plans].sort((a, b) => b.active - a.active || b.value - a.value)
  const byValue = [...plans].sort((a, b) => b.value - a.value || b.active - a.active)
  const active = plans.reduce((sum, plan) => sum + plan.active, 0)
  const value = plans.reduce((sum, plan) => sum + plan.value, 0)

  const share = (part: number, whole: number) =>
    whole > 0 ? `${Math.round((100 * part) / whole)}%` : '0%'

  const popular = byActive[0]
  const earner = byValue[0]
  const small = plans.filter((plan) => plan.active / active < 0.05)

  const advice: string[] = []
  if (plans.length > 1) {
    advice.push(
      popular === earner
        ? `${popular.name} leads on both members (${share(popular.active, active)}) and value (${share(popular.value, value)}). Check its price first: a change there moves the most money.`
        : `${popular.name} has the most members, but ${earner.name} carries the most value. Offer ${earner.name} when ${popular.name} members renew.`
    )
  }
  if (small.length > 0 && plans.length > 2) {
    advice.push(
      `Under 5% of members each: ${small.map((plan) => plan.name).join(', ')}. Consider promoting, merging or retiring them.`
    )
  }

  return (
    <>
      <div className={TILE_GRID}>
        <StatTile
          label="Active memberships"
          value={String(active)}
          hint={`Across ${plans.length} plan${plans.length === 1 ? '' : 's'}`}
        />
        <StatTile
          label="Value after discount"
          value={formatMoney(value)}
          hint="Of memberships active now"
        />
        <StatTile
          label="Average per membership"
          value={formatMoney(active > 0 ? Math.round(value / active / 100) * 100 : 0)}
          hint="After discount, all durations"
        />
        <StatTile
          label="Most popular plan"
          value={popular.name}
          hint={`${share(popular.active, active)} of active memberships`}
          className="text-lg break-words"
        />
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <ReportPanel title="Where members are" description="Active memberships by plan.">
          <BarList
            items={byActive.map((plan) => ({
              label: plan.name,
              value: plan.active,
              display: String(plan.active),
              hint: share(plan.active, active),
            }))}
          />
        </ReportPanel>
        <ReportPanel
          title="Where the value is"
          description="Price after discount of active memberships. Not cash collected, and longer plans count in full."
        >
          <BarList
            items={byValue.map((plan) => ({
              label: plan.name,
              value: plan.value,
              display: formatMoney(plan.value),
              hint: share(plan.value, value),
            }))}
          />
        </ReportPanel>
      </div>

      {advice.length > 0 ? (
        <ReportPanel title="What to do with this">
          <ul className="flex list-disc flex-col gap-1 pl-4 text-sm">
            {advice.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </ReportPanel>
      ) : null}
    </>
  )
}

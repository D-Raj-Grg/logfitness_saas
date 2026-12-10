'use client'

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'

import { bucketTick, bucketTitle } from '@/components/reports/revenue-movement-buckets'
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import type { ReportPeriod } from '@/lib/db/reports'
import { formatMoney } from '@/lib/format'

export type RevenueNetPoint = { period: string; net_paisa: number }

const chartConfig = {
  net_paisa: { label: 'Net collected', color: 'var(--chart-1)' },
} satisfies ChartConfig

/** Rupees, short, for an axis tick. */
function compactRupees(paisa: number) {
  return new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(
    paisa / 100
  )
}

export function RevenueNetChart({
  points,
  group,
}: {
  points: RevenueNetPoint[]
  group: ReportPeriod
}) {
  return (
    <ChartContainer
      config={chartConfig}
      className="aspect-auto h-[240px] w-full print:[&_.recharts-surface]:!w-full print:[&_.recharts-wrapper]:!w-full"
    >
      <BarChart data={points} margin={{ left: 4, right: 8, top: 4 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="period"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={16}
          tickFormatter={(value: string) => bucketTick(value, group)}
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          width={48}
          tickFormatter={compactRupees}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(_, payload) =>
                bucketTitle(String(payload?.[0]?.payload?.period), group)
              }
              formatter={(value) => `Net ${formatMoney(Number(value))}`}
            />
          }
        />
        <Bar
          dataKey="net_paisa"
          fill="var(--color-net_paisa)"
          radius={[4, 4, 0, 0]}
          maxBarSize={40}
          isAnimationActive={false}
        />
      </BarChart>
    </ChartContainer>
  )
}

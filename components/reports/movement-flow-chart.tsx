'use client'

import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'

import { bucketTick, bucketTitle } from '@/components/reports/revenue-movement-buckets'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import type { ReportPeriod } from '@/lib/db/reports'

export type MovementFlowPoint = { period: string; joined: number; lost: number }

const chartConfig = {
  joined: { label: 'Joined (new + renewals)', color: 'var(--chart-1)' },
  lost: { label: 'Lost', color: 'var(--chart-3)' },
} satisfies ChartConfig

export function MovementFlowChart({
  points,
  group,
}: {
  points: MovementFlowPoint[]
  group: ReportPeriod
}) {
  return (
    <ChartContainer
      config={chartConfig}
      className="aspect-auto h-[260px] w-full [print-color-adjust:exact] print:[&_.recharts-surface]:!w-full print:[&_.recharts-wrapper]:!w-full"
    >
      <BarChart data={points} barGap={2} margin={{ left: 4, right: 8, top: 4 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="period"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={16}
          tickFormatter={(value: string) => bucketTick(value, group)}
        />
        <YAxis tickLine={false} axisLine={false} tickMargin={8} width={32} allowDecimals={false} />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(_, payload) =>
                bucketTitle(String(payload?.[0]?.payload?.period), group)
              }
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar
          dataKey="joined"
          fill="var(--color-joined)"
          radius={[4, 4, 0, 0]}
          maxBarSize={28}
          isAnimationActive={false}
        />
        <Bar
          dataKey="lost"
          fill="var(--color-lost)"
          radius={[4, 4, 0, 0]}
          maxBarSize={28}
          isAnimationActive={false}
        />
      </BarChart>
    </ChartContainer>
  )
}

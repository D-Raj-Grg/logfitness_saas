'use client'

import { Bar, CartesianGrid, ComposedChart, Line, XAxis, YAxis } from 'recharts'

import { BarKey, DashedLineKey } from '@/components/dashboard/series-swatch'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'

export type HourPoint = { label: string; today: number; usual: number | null }

export function TodayHoursChart({
  points,
  weekday,
  compare,
}: {
  points: HourPoint[]
  weekday: string
  compare: boolean
}) {
  const chartConfig = {
    today: { label: 'Today', color: 'var(--chart-1)', icon: BarKey },
    usual: { label: `Usual ${weekday}`, color: 'var(--chart-3)', icon: DashedLineKey },
  } satisfies ChartConfig

  return (
    <ChartContainer config={chartConfig} className="h-[180px] w-full">
      <ComposedChart data={points} margin={{ left: 4, right: 8, top: 4 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tickMargin={8} minTickGap={12} />
        <YAxis tickLine={false} axisLine={false} tickMargin={8} width={32} allowDecimals={false} />
        <ChartTooltip content={<ChartTooltipContent />} />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar dataKey="today" fill="var(--color-today)" radius={[3, 3, 0, 0]} isAnimationActive={false} />
        {compare ? (
          <Line
            dataKey="usual"
            type="monotone"
            stroke="var(--color-usual)"
            strokeWidth={2}
            strokeDasharray="5 4"
            dot={points.length === 1}
            isAnimationActive={false}
          />
        ) : null}
      </ComposedChart>
    </ChartContainer>
  )
}

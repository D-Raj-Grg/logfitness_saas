'use client'

import { CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'

import { DashedLineKey, SolidLineKey } from '@/components/dashboard/series-swatch'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import { formatMoney } from '@/lib/format'

export type MonthMoneyPoint = {
  day: string
  this_paisa: number | null
  last_paisa: number | null
}

const chartConfig = {
  this_paisa: { label: 'This month', color: 'var(--chart-1)', icon: SolidLineKey },
  last_paisa: { label: 'Last month', color: 'var(--chart-3)', icon: DashedLineKey },
} satisfies ChartConfig

function compactRupees(paisa: number) {
  return new Intl.NumberFormat('en-IN', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(paisa / 100)
}

export function MonthMoneyChart({
  points,
  compare,
}: {
  points: MonthMoneyPoint[]
  /** False when last month holds no money, so no flat zero line is drawn. */
  compare: boolean
}) {
  return (
    <ChartContainer config={chartConfig} className="h-[180px] w-full">
      <LineChart data={points} margin={{ left: 4, right: 8, top: 4 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
        <YAxis
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          width={44}
          tickFormatter={(value: number) => compactRupees(value)}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(value) => `Day ${value}`}
              formatter={(value, name) => (
                <span className="flex flex-1 justify-between gap-3">
                  <span className="text-muted-foreground">
                    {chartConfig[name as keyof typeof chartConfig].label}
                  </span>
                  <span className="font-medium tabular-nums">{formatMoney(Number(value))}</span>
                </span>
              )}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        {compare ? (
          <Line
            dataKey="last_paisa"
            type="monotone"
            stroke="var(--color-last_paisa)"
            strokeWidth={2}
            strokeDasharray="5 4"
            dot={false}
            isAnimationActive={false}
          />
        ) : null}
        <Line
          dataKey="this_paisa"
          type="monotone"
          stroke="var(--color-this_paisa)"
          strokeWidth={2}
          // On the 1st there is one point, which a line alone would not show.
          dot={points.filter((point) => point.this_paisa !== null).length === 1}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartContainer>
  )
}

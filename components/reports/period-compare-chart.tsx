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
import { formatDate, formatMoney } from '@/lib/format'

/**
 * One day of a running total, aligned by day index: day 1 of this period sits
 * over day 1 of the previous one. Built on the server by
 * components/reports/period-compare.ts.
 */
export type ComparePoint = {
  day: string
  current: number | null
  previous: number | null
  /** The real dates behind the index, for the tooltip. */
  currentDate: string | null
  previousDate: string | null
}

/** Serialisable stand-in for a formatter: this renders under a Server Component. */
export type CompareUnit = 'money' | 'count'

function compactRupees(paisa: number) {
  return new Intl.NumberFormat('en-IN', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(paisa / 100)
}

const compactCount = new Intl.NumberFormat('en-IN', {
  notation: 'compact',
  maximumFractionDigits: 1,
})

/**
 * Two running totals: a solid line for this period, dashed for the one before
 * it. Drawn by the revenue and attendance reports and the dashboard's "Money
 * this month" card. `current` may stop early (null past today) while
 * `previous` runs its full length.
 */
export function PeriodCompareChart({
  points,
  unit,
  currentLabel,
  previousLabel,
  showPrevious = true,
  compact = false,
}: {
  points: ComparePoint[]
  unit: CompareUnit
  currentLabel: string
  previousLabel: string
  /** False when the previous period holds nothing, so no flat zero line is drawn. */
  showPrevious?: boolean
  /** The dashboard's shorter plot (180px against the reports' 220px). */
  compact?: boolean
}) {
  const chartConfig = {
    current: { label: currentLabel, color: 'var(--chart-1)', icon: SolidLineKey },
    previous: { label: previousLabel, color: 'var(--chart-3)', icon: DashedLineKey },
  } satisfies ChartConfig

  const format = (value: number) =>
    unit === 'money' ? formatMoney(value) : value.toLocaleString('en-IN')
  const tick = (value: number) =>
    unit === 'money' ? compactRupees(value) : compactCount.format(value)

  return (
    <ChartContainer config={chartConfig} className={`${compact ? 'h-[180px]' : 'h-[220px]'} w-full`}>
      <LineChart data={points} margin={{ left: 4, right: 8, top: 4 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="day" tickLine={false} axisLine={false} tickMargin={8} minTickGap={16} />
        <YAxis
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          width={44}
          allowDecimals={false}
          tickFormatter={(value: number) => tick(value)}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(value, payload) => {
                const point = payload?.[0]?.payload as ComparePoint | undefined
                return point?.currentDate ? `Day ${value} · ${formatDate(point.currentDate)}` : `Day ${value}`
              }}
              formatter={(value, name, item) => {
                const point = item.payload as ComparePoint
                const date = name === 'previous' ? point.previousDate : point.currentDate
                return (
                  <span className="flex flex-1 justify-between gap-3">
                    <span className="text-muted-foreground">
                      {chartConfig[name as keyof typeof chartConfig].label}
                      {name === 'previous' && date ? ` (${formatDate(date).slice(0, 6)})` : ''}
                    </span>
                    <span className="font-medium tabular-nums">{format(Number(value))}</span>
                  </span>
                )
              }}
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        {showPrevious ? (
          <Line
            dataKey="previous"
            type="monotone"
            stroke="var(--color-previous)"
            strokeWidth={2}
            strokeDasharray="5 4"
            dot={false}
            isAnimationActive={false}
          />
        ) : null}
        <Line
          dataKey="current"
          type="monotone"
          stroke="var(--color-current)"
          strokeWidth={2}
          // On day 1 there is one point, which a line alone would not show.
          dot={points.filter((point) => point.current !== null).length === 1}
          isAnimationActive={false}
        />
      </LineChart>
    </ChartContainer>
  )
}

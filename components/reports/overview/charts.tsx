'use client'

import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from 'recharts'

import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'
import { formatDate, formatMoney } from '@/lib/format'

/** Recharts sizes to the screen; on paper the drawing has to shrink to the page. */
const PRINT_FIT =
  'print:[&_.recharts-responsive-container]:!w-full print:[&_.recharts-wrapper]:!w-full print:[&_.recharts-surface]:!h-auto print:[&_.recharts-surface]:!w-full [&_.recharts-legend-wrapper]:[print-color-adjust:exact]'

const weeklyConfig = {
  paisa: { label: 'Collected', color: 'var(--chart-1)' },
} satisfies ChartConfig

const compact = new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 })

/** The last week is still running, so it is drawn hollow rather than solid. */
export function WeeklyCollectionsChart({ weeks }: { weeks: { week: string; paisa: number }[] }) {
  const current = weeks.at(-1)?.week

  return (
    <ChartContainer config={weeklyConfig} className={`aspect-auto h-[220px] w-full ${PRINT_FIT}`}>
      <BarChart data={weeks} margin={{ left: 4, right: 8, top: 4 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="week"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          minTickGap={12}
          tickFormatter={(value: string) => formatDate(value).slice(0, 6)}
        />
        <YAxis
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          width={44}
          tickFormatter={(value: number) => compact.format(value / 100)}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(_, payload) => {
                const week = String(payload?.[0]?.payload?.week)
                return `Week of ${formatDate(week)}${week === current ? ' (so far)' : ''}`
              }}
              formatter={(value) => formatMoney(Number(value))}
            />
          }
        />
        <Bar dataKey="paisa" maxBarSize={24} radius={[4, 4, 0, 0]}>
          {weeks.map((point) => (
            <Cell
              key={point.week}
              fill="var(--color-paisa)"
              fillOpacity={point.week === current ? 0.3 : 1}
              stroke={point.week === current ? 'var(--color-paisa)' : undefined}
              strokeDasharray={point.week === current ? '4 3' : undefined}
            />
          ))}
        </Bar>
      </BarChart>
    </ChartContainer>
  )
}

const movementConfig = {
  new_members: { label: 'New', color: 'var(--chart-1)' },
  lost: { label: 'Lost', color: 'var(--chart-3)' },
} satisfies ChartConfig

function monthLabel(value: string, month: 'short' | 'long') {
  return new Intl.DateTimeFormat('en-GB', {
    month,
    year: month === 'long' ? 'numeric' : undefined,
    timeZone: 'UTC',
  }).format(new Date(value))
}

export function JoinedLostChart({
  months,
}: {
  months: { month: string; new_members: number; lost: number }[]
}) {
  return (
    <ChartContainer config={movementConfig} className={`aspect-auto h-[220px] w-full ${PRINT_FIT}`}>
      <BarChart data={months} margin={{ left: 4, right: 8, top: 4 }} barGap={2}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="month"
          tickLine={false}
          axisLine={false}
          tickMargin={8}
          tickFormatter={(value: string) => monthLabel(value, 'short')}
        />
        <YAxis tickLine={false} axisLine={false} tickMargin={8} width={32} allowDecimals={false} />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(_, payload) =>
                monthLabel(String(payload?.[0]?.payload?.month), 'long')
              }
            />
          }
        />
        <ChartLegend content={<ChartLegendContent />} />
        <Bar dataKey="new_members" fill="var(--color-new_members)" maxBarSize={18} radius={[4, 4, 0, 0]} />
        <Bar dataKey="lost" fill="var(--color-lost)" maxBarSize={18} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ChartContainer>
  )
}

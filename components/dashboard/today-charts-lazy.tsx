'use client'

import dynamic from 'next/dynamic'

import { Skeleton } from '@/components/ui/skeleton'

/** Keeps recharts out of the first bundle, as in charts-lazy.tsx. */
function PlotSkeleton() {
  return <Skeleton className="h-[180px] w-full rounded-lg" />
}

/** The reports' running-total chart, at the dashboard's height. */
export const MonthCompareChart = dynamic(
  () => import('@/components/reports/period-compare-chart').then((mod) => mod.PeriodCompareChart),
  { ssr: false, loading: PlotSkeleton }
)

export const TodayHoursChart = dynamic(
  () => import('@/components/dashboard/today-hours-chart').then((mod) => mod.TodayHoursChart),
  { ssr: false, loading: PlotSkeleton }
)

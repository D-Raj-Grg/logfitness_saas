'use client'

import dynamic from 'next/dynamic'

import { Skeleton } from '@/components/ui/skeleton'

/** Keeps recharts out of the first bundle, as in charts-lazy.tsx. */
function PlotSkeleton() {
  return <Skeleton className="h-[180px] w-full rounded-lg" />
}

export const MonthMoneyChart = dynamic(
  () => import('@/components/dashboard/month-money-chart').then((mod) => mod.MonthMoneyChart),
  { ssr: false, loading: PlotSkeleton }
)

export const TodayHoursChart = dynamic(
  () => import('@/components/dashboard/today-hours-chart').then((mod) => mod.TodayHoursChart),
  { ssr: false, loading: PlotSkeleton }
)

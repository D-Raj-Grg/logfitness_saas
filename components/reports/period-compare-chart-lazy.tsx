'use client'

import dynamic from 'next/dynamic'

import { Skeleton } from '@/components/ui/skeleton'

/** recharts is heavy: load the comparison after the tiles and table, as the other report plots do. */
export const PeriodCompareChart = dynamic(
  () => import('@/components/reports/period-compare-chart').then((mod) => mod.PeriodCompareChart),
  { ssr: false, loading: () => <Skeleton className="h-[220px] w-full rounded-lg" /> }
)

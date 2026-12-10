'use client'

import dynamic from 'next/dynamic'

import { Skeleton } from '@/components/ui/skeleton'

/** recharts is heavy: load the plot after the tiles and table. */
export const RevenueNetChart = dynamic(
  () => import('@/components/reports/revenue-net-chart').then((mod) => mod.RevenueNetChart),
  { ssr: false, loading: () => <Skeleton className="h-[240px] w-full rounded-lg" /> }
)

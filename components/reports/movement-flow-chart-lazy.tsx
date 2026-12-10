'use client'

import dynamic from 'next/dynamic'

import { Skeleton } from '@/components/ui/skeleton'

/** recharts is heavy: load the plot after the tiles and table. */
export const MovementFlowChart = dynamic(
  () => import('@/components/reports/movement-flow-chart').then((mod) => mod.MovementFlowChart),
  { ssr: false, loading: () => <Skeleton className="h-[240px] w-full rounded-lg" /> }
)

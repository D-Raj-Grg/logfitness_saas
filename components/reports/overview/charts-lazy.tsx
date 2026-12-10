'use client'

import dynamic from 'next/dynamic'

import { Skeleton } from '@/components/ui/skeleton'

/** recharts loads after the call lists, which are what the page is opened for. */
function PlotSkeleton() {
  return <Skeleton className="h-[220px] w-full rounded-lg" />
}

export const WeeklyCollectionsChart = dynamic(
  () => import('./charts').then((mod) => mod.WeeklyCollectionsChart),
  { ssr: false, loading: PlotSkeleton }
)

export const JoinedLostChart = dynamic(
  () => import('./charts').then((mod) => mod.JoinedLostChart),
  { ssr: false, loading: PlotSkeleton }
)

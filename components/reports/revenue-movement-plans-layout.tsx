import type { ReactNode } from 'react'

import { ChartSkeleton, TableSkeleton } from '@/components/app/skeletons'
import { Card, CardContent, CardDescription, CardTitle } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'

/** Layout shared by the revenue, movement and plan mix reports. */
export const TILE_GRID = 'grid gap-3 sm:grid-cols-2 xl:grid-cols-4 print:grid-cols-2'

export function ReportPanel({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}) {
  return (
    <Card className="avoid-break h-full">
      <CardContent className="flex flex-col gap-3 py-4">
        <div>
          <CardTitle className="text-base">{title}</CardTitle>
          {description ? <CardDescription className="mt-0.5">{description}</CardDescription> : null}
        </div>
        {children}
      </CardContent>
    </Card>
  )
}

export function ReportBodySkeleton({
  charts,
  rows,
  columns,
}: {
  charts: number
  rows: number
  columns: number
}) {
  return (
    <div className="flex flex-col gap-6">
      <div className={TILE_GRID}>
        {Array.from({ length: 4 }, (_, i) => (
          <Card key={i}>
            <CardContent className="flex flex-col gap-2 py-4">
              <Skeleton className="h-3 w-24 rounded-md" />
              <Skeleton className="h-8 w-28 rounded-md" />
              <Skeleton className="h-3 w-32 rounded-md" />
            </CardContent>
          </Card>
        ))}
      </div>
      <div className={charts > 1 ? 'grid gap-3 lg:grid-cols-2' : 'grid gap-3'}>
        {Array.from({ length: charts }, (_, i) => (
          <ChartSkeleton key={i} />
        ))}
      </div>
      <TableSkeleton rows={rows} columns={columns} />
    </div>
  )
}

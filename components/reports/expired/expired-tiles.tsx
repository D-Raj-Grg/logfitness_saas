import { PendingLink } from '@/components/app/pending-nav'
import { Card, CardContent } from '@/components/ui/card'
import type { LapsedMember } from '@/lib/db/lapsed-members'
import { EXPIRED_BANDS, rowsInRange, type ExpiredBand } from '@/lib/reports/expired'
import { cn } from '@/lib/utils'

export const EXPIRED_TILE_COLUMNS = 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'

/** Counts that double as the tabs. Each keeps the search and the branch. */
export function ExpiredTiles({
  rows,
  active,
  params,
}: {
  rows: LapsedMember[]
  active: ExpiredBand | null
  params: Record<string, string | undefined>
}) {
  function href(band: ExpiredBand) {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) {
      if (value) query.set(key, value)
    }
    if (band !== 'all') query.set('band', band)
    const encoded = query.toString()
    return encoded ? `/reports/expired?${encoded}` : '/reports/expired'
  }

  return (
    <nav aria-label="Time since the plan ended" className={cn('grid gap-3', EXPIRED_TILE_COLUMNS)}>
      {EXPIRED_BANDS.map((band) => (
        <PendingLink
          key={band.key}
          href={href(band.key)}
          aria-current={active === band.key ? 'page' : undefined}
          className="block rounded-xl focus-visible:outline-2 focus-visible:outline-ring"
        >
          <Card
            className={cn(
              'h-full transition-colors',
              active === band.key ? 'border-primary bg-muted/40' : 'hover:border-primary/50'
            )}
          >
            <CardContent className="flex flex-col gap-0.5 py-3">
              <span className="text-xs text-muted-foreground">{band.label}</span>
              <span className="text-2xl font-semibold tabular-nums">
                {rowsInRange(rows, { band: band.key, from: band.from, to: band.to }).length}
              </span>
            </CardContent>
          </Card>
        </PendingLink>
      ))}
    </nav>
  )
}

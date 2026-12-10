'use client'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** "The search broke", which must never read as "nobody matches". */
export function SearchFailed({ onRetry, className }: { onRetry: () => void; className?: string }) {
  return (
    <div
      role="alert"
      className={cn(
        'flex items-center justify-between gap-3 rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive',
        className
      )}
    >
      Could not search.
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  )
}

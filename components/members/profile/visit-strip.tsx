import { addDays, daysBetween, formatDate } from '@/lib/format'
import { cn } from '@/lib/utils'

const WEEKS = 12
const QUIET_DAYS = 14

export type VisitStripProps = {
  /** YYYY-MM-DD in the gym's timezone. */
  today: string
  /** attended_on values from at least 83 days back (listVisitDays). */
  visitDays: string[]
  /** All-time last visit; it may be older than the strip. */
  lastVisitOn: string | null
  /** An active, unarchived member: only they are warned about staying away. */
  active: boolean
  /** Keeps someone who registered this week from being warned. */
  joinedOn?: string | null
  className?: string
}

/** The last 12 weeks, a column per week, Sunday at the top. */
export function VisitStrip({
  today,
  visitDays,
  lastVisitOn,
  active,
  joinedOn,
  className,
}: VisitStripProps) {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay()
  const start = addDays(today, -weekday - (WEEKS - 1) * 7)
  const visited = new Set(visitDays)
  const days = Array.from({ length: WEEKS * 7 }, (_, index) => addDays(start, index))
  const count = days.filter((day) => day <= today && visited.has(day)).length

  // A member who never came has been away since they joined.
  const since = lastVisitOn ?? joinedOn ?? null
  const away = since ? daysBetween(since, today) : null
  const warning =
    active && away !== null && away >= QUIET_DAYS
      ? lastVisitOn
        ? `No visit in ${away} days.`
        : `No visit since joining ${away} days ago.`
      : null

  const summary = `${count} ${count === 1 ? 'visit day' : 'visit days'} in the last ${WEEKS} weeks`

  return (
    <section className={cn('flex flex-col gap-2 rounded-lg border bg-card p-4', className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h2 className="text-sm font-medium">Visits, last {WEEKS} weeks</h2>
        <p className="text-xs text-muted-foreground">
          {count} {count === 1 ? 'day' : 'days'}
        </p>
      </div>
      <div className="flex gap-1.5">
        <div
          aria-hidden
          className="grid grid-rows-7 gap-1 text-[10px] leading-3.5 text-muted-foreground"
        >
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((letter, index) => (
            <span key={index}>{letter}</span>
          ))}
        </div>
        <div
          role="img"
          aria-label={`${summary}, from ${formatDate(start)} to today`}
          className="grid min-w-0 flex-1 grid-flow-col grid-rows-7 gap-1 [-webkit-print-color-adjust:exact] [print-color-adjust:exact]"
        >
          {days.map((day) => (
            <span
              key={day}
              title={
                day > today
                  ? undefined
                  : `${formatDate(day)}${visited.has(day) ? ', visited' : ''}`
              }
              className={cn(
                'h-3.5 rounded-[3px]',
                day > today ? 'invisible' : visited.has(day) ? 'bg-chart-1' : 'bg-muted'
              )}
            />
          ))}
        </div>
      </div>
      {warning ? <p className="text-xs font-medium text-destructive">{warning}</p> : null}
    </section>
  )
}

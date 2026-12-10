/**
 * Ranked horizontal bars with the value written beside each, for "which is
 * biggest" over a handful of named things (plans, methods, ageing bands). Plain
 * markup: it prints, and the numbers are readable without the bars.
 */
export function BarList({
  items,
  empty = 'Nothing to show.',
}: {
  items: { label: string; value: number; display: string; hint?: string }[]
  empty?: string
}) {
  if (items.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        {empty}
      </p>
    )
  }

  const max = Math.max(...items.map((item) => item.value), 1)

  return (
    <ul className="flex flex-col gap-3">
      {items.map((item) => (
        <li key={item.label} className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate">{item.label}</span>
            <span className="shrink-0 font-medium tabular-nums">
              {item.display}
              {item.hint ? (
                <span className="ml-2 font-normal text-muted-foreground">{item.hint}</span>
              ) : null}
            </span>
          </div>
          <div className="h-2 rounded-full bg-muted [print-color-adjust:exact]">
            <div
              className="h-2 rounded-full bg-[var(--chart-1)] [print-color-adjust:exact]"
              style={{ width: `${Math.max((100 * item.value) / max, item.value > 0 ? 2 : 0)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  )
}

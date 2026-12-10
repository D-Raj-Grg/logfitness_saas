/**
 * Check-ins by weekday and hour. One hue, light to dark: the question is only
 * "how busy". Plain CSS grid, so it prints and needs no script.
 */

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const hourLabel = (hour: number) => `${hour % 12 || 12}${hour < 12 ? 'a' : 'p'}`

export function VisitHeatmap({ cells }: { cells: { dow: number; hour: number; visits: number }[] }) {
  if (cells.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
        No check-ins in this period.
      </p>
    )
  }

  const first = Math.min(...cells.map((cell) => cell.hour))
  const last = Math.max(...cells.map((cell) => cell.hour))
  const hours = Array.from({ length: last - first + 1 }, (_, i) => first + i)
  const max = Math.max(...cells.map((cell) => cell.visits))
  const visits = new Map(cells.map((cell) => [`${cell.dow}:${cell.hour}`, cell.visits]))
  const busiest = cells.reduce((a, b) => (b.visits > a.visits ? b : a))

  return (
    <figure className="flex flex-col gap-2">
      {/* relative: keeps the sr-only counts inside the scroll box. */}
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[28rem] border-separate border-spacing-0.5 text-xs">
          <thead>
            <tr>
              <th className="w-10" />
              {hours.map((hour) => (
                <th key={hour} scope="col" className="font-normal text-muted-foreground">
                  {hourLabel(hour)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DAYS.map((day, dow) => (
              <tr key={day}>
                <th scope="row" className="pr-1 text-left font-normal text-muted-foreground">
                  {day}
                </th>
                {hours.map((hour) => {
                  const count = visits.get(`${dow}:${hour}`) ?? 0
                  return (
                    <td
                      key={hour}
                      title={`${day} ${hourLabel(hour)}: ${count} check-ins`}
                      className="h-6 rounded-sm bg-muted [print-color-adjust:exact]"
                      style={
                        count
                          ? {
                              backgroundColor: `color-mix(in oklab, var(--chart-1) ${20 + Math.round((80 * count) / max)}%, var(--card))`,
                            }
                          : undefined
                      }
                    >
                      <span className="sr-only">{count}</span>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <figcaption className="text-xs text-muted-foreground">
        Darker is busier. Busiest: {DAYS[busiest.dow]} {hourLabel(busiest.hour)} ({busiest.visits}{' '}
        check-ins).
      </figcaption>
    </figure>
  )
}

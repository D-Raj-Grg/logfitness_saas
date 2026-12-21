import Link from 'next/link'
import { TriangleAlert } from 'lucide-react'

import { listDevices } from '@/lib/db/devices'
import { deviceHealth, deviceProblem } from '@/lib/device-health'
import { formatDateTime } from '@/lib/format'

/** The instant this rendered, for judging which readers have gone quiet. */
function renderTime() {
  return Date.now()
}

/**
 * Door readers that are offline or still on a replaced key. Renders nothing
 * when all is well, and nothing when the read fails: the dashboard must not go
 * down with it.
 */
export async function ReaderAlert({
  branchIds,
  branchNames,
}: {
  branchIds: string[] | null
  /** Set when more than one branch is on screen, to tell two "Front door"s apart. */
  branchNames: Record<string, string> | null
}) {
  const devices = await listDevices(branchIds).catch(() => [])
  const now = renderTime()

  const rows = devices.flatMap((device) => {
    const health = deviceHealth(device, now)
    const problem = deviceProblem(health)
    return problem ? [{ device, since: health.since, ...problem }] : []
  })
  if (rows.length === 0) return null

  return (
    <section
      aria-label="Door readers that need attention"
      className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm"
    >
      <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="font-medium text-destructive">
          {rows.length === 1
            ? 'A door reader needs attention'
            : `${rows.length} door readers need attention`}
        </p>
        <ul className="flex flex-col gap-1">
          {rows.map(({ device, since, label, advice }) => {
            const branch = branchNames?.[device.branch_id]
            return (
              <li key={device.id}>
                <span className="font-medium">
                  {device.name}
                  {branch ? ` (${branch})` : ''}: {label.toLowerCase()}
                </span>
                {since ? `, last worked ${formatDateTime(since)}` : ''}. {advice}
              </li>
            )
          })}
        </ul>
      </div>
      <Link
        href="/settings/devices"
        className="shrink-0 font-medium underline underline-offset-4"
      >
        Open devices
      </Link>
    </section>
  )
}

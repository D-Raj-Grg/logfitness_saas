import { AnnouncementMessage } from '@/components/announcements/announcement-message'
import { AnnouncementRowActions } from '@/components/announcements/announcement-row-actions'
import { describeExpiredRange } from '@/components/announcements/expired-range'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { AnnouncementOverviewRow } from '@/lib/db/announcements'
import { formatDateTime } from '@/lib/format'

const AUDIENCE_LABELS = {
  members: 'Members',
  visitors: 'Visitors',
  both: 'Members and visitors',
} as const

/**
 * Delivery is a sentence, not a status. A broadcast is rarely in one state:
 * most of it has arrived, a few numbers were unusable, one failed. So the
 * column reads as counts, in the order the desk asks about them, and the badge
 * says only what stage the announcement as a whole is at.
 */
function deliveryLine(row: AnnouncementOverviewRow) {
  const parts: string[] = []
  if (row.sent) parts.push(`${row.sent} delivered`)
  if (row.queued) parts.push(`${row.queued} waiting`)
  if (row.failed) parts.push(`${row.failed} failed`)
  if (row.skipped) parts.push(`${row.skipped} not sent`)
  if (row.cancelled) parts.push(`${row.cancelled} stopped`)
  return parts.length ? parts.join(' · ') : 'Nothing queued'
}

type RowState = {
  scheduled: boolean
  sending: boolean
  cancelled: boolean
}

function rowState(row: AnnouncementOverviewRow): RowState {
  // `state` is derived in the view from the outbox, not from what was asked
  // for: a scheduled announcement whose hour has passed reads as sent,
  // because it was.
  const state = row.state ?? 'sent'
  return {
    scheduled: state === 'scheduled',
    sending: state === 'sending',
    cancelled: state === 'cancelled',
  }
}

function StateBadge({ scheduled, sending, cancelled }: RowState) {
  return (
    <Badge
      variant="outline"
      className={
        cancelled
          ? 'border-border bg-muted text-muted-foreground'
          : scheduled
            ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400'
            : sending
              ? 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
      }
    >
      {cancelled ? 'Cancelled' : scheduled ? 'Scheduled' : sending ? 'Sending' : 'Sent'}
    </Badge>
  )
}

function audienceDetail(row: AnnouncementOverviewRow) {
  const range = describeExpiredRange(row.expired_min_days, row.expired_max_days)
  return [
    row.branch_name ?? 'Every branch',
    // With visitors in the same send, the days are still about the members.
    range && row.audience === 'both' ? `members whose ${range}` : range,
    row.total ? `${row.total} recipients` : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Nothing left to stop once it has all gone, so the menu is only offered
 * while something can still be caught. */
function canStop(row: AnnouncementOverviewRow, state: RowState) {
  return !state.cancelled && (row.queued ?? 0) > 0
}

export function AnnouncementsTable({ rows }: { rows: AnnouncementOverviewRow[] }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-md border p-8 text-center text-sm text-muted-foreground">
        Nothing announced yet. A closure, a holiday, a change of hours — this is where
        you tell everybody at once.
      </div>
    )
  }

  return (
    <>
      {/* Wide screens: a fixed-layout table, so a long message wraps inside
          its column instead of pushing the page sideways. */}
      <div className="hidden rounded-md border lg:block">
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead>Announcement</TableHead>
              <TableHead className="w-36 xl:w-52">Audience</TableHead>
              <TableHead className="w-40 xl:w-56">Delivery</TableHead>
              <TableHead className="w-32 xl:w-40">When</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => {
              const state = rowState(row)

              return (
                <TableRow key={row.id} className="align-top">
                  <TableCell className="whitespace-normal">
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className="font-medium break-words">{row.title}</span>
                      {/* The wording itself, because "what did we actually
                          tell them" is the question a month later. */}
                      <AnnouncementMessage title={row.title ?? ''} body={row.body ?? ''} />
                      {row.created_by_name ? (
                        <span className="text-xs text-muted-foreground">
                          Sent by {row.created_by_name}
                        </span>
                      ) : null}
                    </div>
                  </TableCell>

                  <TableCell className="text-sm whitespace-normal">
                    <div className="flex flex-col gap-1">
                      <span>{AUDIENCE_LABELS[row.audience ?? 'both']}</span>
                      <span className="text-xs text-muted-foreground">
                        {audienceDetail(row)}
                      </span>
                    </div>
                  </TableCell>

                  <TableCell className="text-sm whitespace-normal tabular-nums">
                    <div className="flex flex-col items-start gap-1">
                      <StateBadge {...state} />
                      <span className="text-xs text-muted-foreground">
                        {deliveryLine(row)}
                      </span>
                    </div>
                  </TableCell>

                  <TableCell className="text-sm whitespace-normal">
                    <div className="flex flex-col gap-1">
                      <span>{formatDateTime(row.scheduled_for ?? row.created_at!)}</span>
                      {state.scheduled ? (
                        <span className="text-xs text-muted-foreground">Not sent yet</span>
                      ) : null}
                    </div>
                  </TableCell>

                  <TableCell>
                    {canStop(row, state) ? (
                      <AnnouncementRowActions id={row.id!} title={row.title!} />
                    ) : null}
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>

      {/* Phones and tablets: one card per announcement, the same facts
          stacked, so nothing needs a sideways scroll. */}
      <ul className="flex flex-col gap-3 lg:hidden">
        {rows.map((row) => {
          const state = rowState(row)

          return (
            <li key={row.id} className="flex flex-col gap-3 rounded-md border p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-1">
                  <span className="font-medium break-words">{row.title}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(row.scheduled_for ?? row.created_at!)}
                    {state.scheduled ? ' · not sent yet' : ''}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <StateBadge {...state} />
                  {canStop(row, state) ? (
                    <AnnouncementRowActions id={row.id!} title={row.title!} />
                  ) : null}
                </div>
              </div>

              <AnnouncementMessage title={row.title ?? ''} body={row.body ?? ''} />

              <div className="flex flex-col gap-1 text-xs text-muted-foreground tabular-nums">
                <span>
                  <span className="text-foreground">
                    {AUDIENCE_LABELS[row.audience ?? 'both']}
                  </span>{' '}
                  · {audienceDetail(row)}
                </span>
                <span>{deliveryLine(row)}</span>
                {row.created_by_name ? <span>Sent by {row.created_by_name}</span> : null}
              </div>
            </li>
          )
        })}
      </ul>
    </>
  )
}

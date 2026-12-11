import { NotificationRowActions } from '@/components/notifications/notification-row-actions'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { NotificationMessageRow } from '@/lib/db/notifications'
import { deliveryState, type DeliveryState, type SendQueue } from '@/lib/notifications/delivery-state'
import { NOTIFICATION_PROVIDERS } from '@/lib/notifications/labels'
import { plainSendError } from '@/lib/notifications/plain-error'
import { PIN_EVENTS } from '@/lib/notifications/bulk-retry'
import { formatDate, formatDateTime, formatTime } from '@/lib/format'

/**
 * Colour carries the meaning here, because the status column is scanned rather
 * than read. Green for arrived, blue for moving, amber for waiting, red only
 * for a real failure. Skipped and cancelled stay grey: the gym chose not to
 * send. The dot repeats the state without relying on colour alone.
 */
const TONES: Record<DeliveryState['tone'], { badge: string; dot: string }> = {
  queued: {
    badge: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
    dot: 'bg-amber-500',
  },
  held: {
    badge: 'border-orange-500/40 bg-orange-500/10 text-orange-700 dark:text-orange-400',
    dot: 'bg-orange-500',
  },
  sending: {
    badge: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400',
    dot: 'bg-sky-500 animate-pulse',
  },
  sent: {
    badge: 'border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-400',
    dot: 'bg-teal-500',
  },
  delivered: {
    badge: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
    dot: 'bg-emerald-500',
  },
  failed: {
    badge: 'border-destructive/30 bg-destructive/10 text-destructive',
    dot: 'bg-destructive',
  },
  cancelled: { badge: 'border-border bg-muted text-muted-foreground', dot: 'bg-muted-foreground/40' },
  skipped: { badge: 'border-border bg-muted text-muted-foreground', dot: 'bg-muted-foreground/40' },
}

/** Time alone for today, with the date for any other day. */
function moment(value: string) {
  return formatDate(value) === formatDate(new Date()) ? formatTime(value) : formatDateTime(value)
}

function StatusCell({ row, queue }: { row: NotificationMessageRow; queue: SendQueue }) {
  const state = deliveryState(row, queue, moment)
  // A held row's pill already says why; anything else keeps its error in words.
  const error = state.tone === 'held' ? null : plainSendError(row.last_error)

  return (
    <>
      <Badge variant="outline" className={`gap-1.5 whitespace-nowrap ${TONES[state.tone].badge}`}>
        <span aria-hidden className={`size-1.5 rounded-full ${TONES[state.tone].dot}`} />
        {state.label}
      </Badge>
      {state.lines.map((line) => (
        <div key={line} className="mt-1 text-xs text-muted-foreground tabular-nums">
          {line}
        </div>
      ))}
      {error ? (
        <div
          className="mt-1 line-clamp-2 break-words text-xs text-muted-foreground"
          title={row.last_error ?? undefined}
        >
          {error}
        </div>
      ) : null}
      {row.status === 'failed' && row.attempts > 1 ? (
        <div className="mt-1 text-xs text-muted-foreground">{row.attempts} tries</div>
      ) : null}
    </>
  )
}

const EVENT_LABELS: Record<NotificationMessageRow['event'], string> = {
  renewal_reminder: 'Renewal',
  dues_reminder: 'Dues',
  birthday_greeting: 'Birthday',
  staff_invite: 'Staff invite',
  test_message: 'Test',
  custom_message: 'By hand',
  visitor_welcome: 'Visitor welcome',
  visitor_follow_up: 'Visitor follow-up',
  announcement: 'Announcement',
  member_welcome: 'Welcome',
  payment_received: 'Receipt',
  dues_cleared: 'Settled',
  membership_renewed: 'Renewed',
  pin_reset: 'App PIN reset',
  app_invite: 'App invite',
  app_invite_ios: 'App invite — iPhone link',
  app_invite_android: 'App invite — Android link',
}

const CHANNEL_LABELS: Record<NotificationMessageRow['channel'], string> = {
  sms: 'SMS',
  viber: 'Viber',
  email: 'Email',
}

/**
 * What carried the message: the gym's own SIM (with the device it sat in) or
 * the paid gateway by name. Nothing until a sender has claimed the row.
 */
function ViaCell({
  row,
  deviceNames,
}: {
  row: NotificationMessageRow
  deviceNames: Record<string, string>
}) {
  if (row.route === 'sim' || row.provider === 'device_sim') {
    return (
      <div className="flex flex-col items-start gap-1">
        <Badge
          variant="outline"
          className="border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400"
        >
          SIM
        </Badge>
        {row.device_id && deviceNames[row.device_id] ? (
          <span className="truncate text-xs text-muted-foreground">
            {deviceNames[row.device_id]}
          </span>
        ) : null}
      </div>
    )
  }

  if (row.provider) {
    return (
      // One route per org and no fallback: a gateway row never came off the SIM.
      <span className="truncate text-sm">
        {NOTIFICATION_PROVIDERS[row.provider] ?? row.provider.replace(/_/g, ' ')}
      </span>
    )
  }

  return <span className="text-sm text-muted-foreground">—</span>
}

export function NotificationsTable({
  rows,
  branchNames,
  staffNames,
  deviceNames,
  canAct,
  queue,
}: {
  rows: NotificationMessageRow[]
  branchNames: Record<string, string>
  /** Who pressed Send, for the rows a person raised rather than a sweep. */
  staffNames: Record<string, string>
  /** Reader names, for the device a SIM-sent row went out from. */
  deviceNames: Record<string, string>
  /** Owner or the branch's manager. The desk reads the log and cannot resend. */
  canAct: boolean
  queue: SendQueue
}) {
  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center">
        <p className="font-medium">Nothing has been sent yet</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Reminders start going out once a gateway is set up in Settings. Until
          then nothing is queued and nothing is charged.
        </p>
      </div>
    )
  }

  return (
    <div className="rounded-lg border">
      {/* Fixed layout is what keeps the message from spilling over Status. With
          the default auto layout a long body sets the column's intrinsic width
          and max-width on a cell is ignored, so the text ran under the badge. */}
      <Table className="table-fixed min-w-[75rem]">
        <TableHeader>
          <TableRow>
            <TableHead className="w-40">When</TableHead>
            <TableHead className="w-44">To</TableHead>
            <TableHead className="w-32">Reason</TableHead>
            <TableHead>Message</TableHead>
            <TableHead className="w-36">Via</TableHead>
            <TableHead className="w-52">Status</TableHead>
            <TableHead className="w-48 text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="whitespace-nowrap align-top text-sm text-muted-foreground">
                {formatDateTime(row.created_at)}
                {row.branch_id ? (
                  <div className="text-xs">{branchNames[row.branch_id] ?? '—'}</div>
                ) : null}
              </TableCell>
              <TableCell className="align-top">
                <div className="truncate font-medium">{row.to_address}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {CHANNEL_LABELS[row.channel]}
                </div>
              </TableCell>
              <TableCell className="align-top text-sm">
                {EVENT_LABELS[row.event]}
                {/* A sweep raised every row until manual sends landed. Naming
                    the sender is what makes "who texted this member" answerable. */}
                {row.created_by ? (
                  <div className="text-xs text-muted-foreground">
                    {staffNames[row.created_by] ?? 'Sent by hand'}
                  </div>
                ) : null}
              </TableCell>
              {/* TableCell is whitespace-nowrap by default, which is why the
                  clamp had nothing to wrap and the line ran to the edge. */}
              <TableCell className="align-top pr-6 text-sm whitespace-normal">
                {row.subject ? (
                  <div className="truncate font-medium">{row.subject}</div>
                ) : null}
                {/* Two lines is enough to recognise which wording went out; the
                    full text stays reachable on hover rather than pushing every
                    row tall. */}
                <div
                  className="line-clamp-2 break-words text-muted-foreground"
                  title={row.body}
                >
                  {row.body}
                </div>
              </TableCell>
              <TableCell className="align-top whitespace-normal">
                <ViaCell row={row} deviceNames={deviceNames} />
              </TableCell>
              <TableCell className="align-top whitespace-normal">
                <StatusCell row={row} queue={queue} />
              </TableCell>
              <TableCell className="align-top text-right">
                {canAct ? (
                  <NotificationRowActions
                    notificationId={row.id}
                    canSendNext={
                      row.channel === 'sms' &&
                      queue.route === 'sim' &&
                      // Never on a scheduled one: a click would send it early.
                      deliveryState(row, queue, moment).label !== 'Scheduled'
                    }
                    status={row.status}
                    pinKind={
                      row.event === 'pin_reset' ? 'reset' : PIN_EVENTS.includes(row.event) ? 'invite' : null
                    }
                  />
                ) : null}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

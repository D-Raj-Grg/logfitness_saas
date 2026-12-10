import Link from 'next/link'

import { Pagination } from '@/components/app/pagination'
import { TableSkeleton } from '@/components/app/skeletons'
import { SearchResults, SearchScope } from '@/components/app/url-search'
import { BulkRetryBar, BulkRetryProvider } from '@/components/notifications/bulk-retry'
import { NotificationFilters } from '@/components/notifications/notification-filters'
import { LiveRefresh } from '@/components/notifications/live-refresh'
import { NotificationsTable } from '@/components/notifications/notifications-table'
import { SmsRouteBanner } from '@/components/notifications/sms-route-banner'
import { Badge } from '@/components/ui/badge'
import { requirePermission } from '@/lib/auth'
import { listBranches } from '@/lib/db/branches'
import { listDevices } from '@/lib/db/devices'
import { listStaff } from '@/lib/db/staff'
import {
  listNotifications,
  listPinMessagesWaiting,
  pinWaitingAsRow,
  notificationStatusCounts,
} from '@/lib/db/notifications'
import {
  NOTIFICATION_CHANNELS,
  NOTIFICATION_EVENTS,
  NOTIFICATION_ROUTES,
  NOTIFICATION_STATUSES,
  NOTIFICATION_STATUS_SHORT,
} from '@/lib/notifications/labels'
import { getMyPermissions } from '@/lib/permissions'
import { resolveBranchScope } from '@/lib/scope'
import { notificationListQuerySchema } from '@/lib/validation/notifications'

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

const SUMMARY_STATUSES = ['sent', 'queued', 'failed', 'skipped'] as const

/** The same colours the rows use, so the tally and the table agree. */
const SUMMARY_STYLES: Record<(typeof SUMMARY_STATUSES)[number], string> = {
  sent: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  queued: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  failed: 'border-destructive/30 bg-destructive/10 text-destructive',
  skipped: 'border-border bg-muted text-muted-foreground',
}

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  // Owners and managers. The desk sells the renewal; it does not audit whether
  // the chain's SMS credits are running out.
  const staff = await requirePermission('notifications.view')
  const canConfigure = (await getMyPermissions()).includes('settings.notifications')
  const raw = await searchParams

  const scope = await resolveBranchScope(raw, staff)

  const parsed = notificationListQuerySchema.safeParse({
    status: first(raw.status),
    event: first(raw.event),
    channel: first(raw.channel),
    via: first(raw.via),
    q: first(raw.q),
    page: first(raw.page),
    pageSize: first(raw.pageSize),
  })
  const query = parsed.success ? parsed.data : notificationListQuerySchema.parse({})

  const [result, counts, branches, staffList, devices, pinWaiting] = await Promise.all([
    listNotifications({
      branchIds: scope.branchIds,
      status: query.status === 'all' ? undefined : query.status,
      event: query.event === 'all' ? undefined : query.event,
      channel: query.channel === 'all' ? undefined : query.channel,
      via: query.via === 'all' ? undefined : query.via,
      q: query.q,
      page: query.page,
      pageSize: query.pageSize,
    }),
    notificationStatusCounts(scope.branchIds, SUMMARY_STATUSES),
    listBranches(),
    // Names for the rows a person sent by hand rather than a sweep.
    listStaff(),
    // Names for the "SIM" badge on rows a door modem sent.
    listDevices(),
    // App invites / Forgot PIN texts still queued: hidden from the log (PIN).
    listPinMessagesWaiting(scope.branchIds),
  ])
  // The Waiting tally counts them too, or a bulk invite looks like nothing happened.
  counts.queued = (counts.queued ?? 0) + pinWaiting.filter((r) => r.status === 'queued').length

  // Waiting app invites / Forgot PIN texts (PIN masked) join the table on the
  // first page, in time order, when the filters would have shown them.
  const term = query.q?.trim().toLowerCase()
  const waitingRows =
    // The page shown, which is not the one asked for if that was past the end.
    result.page === 1 &&
    (query.status === 'all' || query.status === 'queued' || query.status === 'sending') &&
    query.via === 'all'
      ? pinWaiting
          .filter((r) => query.status === 'all' || r.status === query.status)
          .filter((r) => query.event === 'all' || r.event === query.event)
          .filter((r) => query.channel === 'all' || r.channel === query.channel)
          .filter(
            (r) =>
              !term ||
              r.to_address.toLowerCase().includes(term) ||
              r.body.toLowerCase().includes(term)
          )
          .map((r) => pinWaitingAsRow(r, staff.orgId))
      : []
  const rows = [...waitingRows, ...result.rows].sort(
    (a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id)
  )

  // "Select all failed" follows the filters, so it needs its own count.
  const filter = { event: query.event, channel: query.channel, via: query.via, q: query.q }
  const failedTotal =
    query.status === 'all' || query.status === 'failed'
      ? (
          await listNotifications({
            branchIds: scope.branchIds,
            status: 'failed',
            event: query.event === 'all' ? undefined : query.event,
            channel: query.channel === 'all' ? undefined : query.channel,
            via: query.via === 'all' ? undefined : query.via,
            q: query.q,
            page: 1,
            pageSize: 1,
          })
        ).total
      : 0

  const branchNames = Object.fromEntries(branches.map((branch) => [branch.id, branch.name]))
  const staffNames = Object.fromEntries(staffList.map((member) => [member.id, member.full_name]))
  const deviceNames = Object.fromEntries(devices.map((device) => [device.id, device.name]))

  const filtered =
    query.q !== '' ||
    query.status !== 'all' ||
    query.event !== 'all' ||
    query.channel !== 'all' ||
    query.via !== 'all'

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Notifications</h1>
          <p className="text-sm text-muted-foreground">
            Every reminder the gym has sent, and what the gateway said back.
          </p>
        </div>
        {canConfigure ? (
          <Link
            href="/settings/notifications"
            className="text-sm font-medium underline underline-offset-4"
          >
            Gateway, reminders and wording
          </Link>
        ) : null}
      </div>

      {/* settings.notifications (owner at most): gateway rows are owner-only
          under RLS, and only the owner can change the route. */}
      {canConfigure ? (
        <SmsRouteBanner
          orgId={staff.orgId}
          idle="Reminders are worked out every night but nothing goes out until it can."
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {SUMMARY_STATUSES.map((status) => (
          <Badge key={status} variant="outline" className={SUMMARY_STYLES[status]}>
            {NOTIFICATION_STATUS_SHORT[status]} {counts[status] ?? 0}
          </Badge>
        ))}
        {/* Counted from the page being looked at, not from the whole log: what
            the reader wants to know is whether the rows in front of them are
            about to change. */}
        <LiveRefresh
          pending={
            rows.filter((row) => row.status === 'queued' || row.status === 'sending').length
          }
        />
      </div>


      <SearchScope>
        <NotificationFilters
          status={query.status as keyof typeof NOTIFICATION_STATUSES}
          event={query.event as keyof typeof NOTIFICATION_EVENTS}
          channel={query.channel as keyof typeof NOTIFICATION_CHANNELS}
          via={query.via as keyof typeof NOTIFICATION_ROUTES}
          q={query.q}
        />

        {/* The retry bar is in here too: "Select all failed" means the applied
            filters, not the ones still being typed. */}
        <SearchResults className="flex flex-col gap-6" fallback={<TableSkeleton columns={8} />}>
          {/* Keyed on what is on screen, so a tick never survives onto rows the
              reader can no longer see. */}
          <BulkRetryProvider key={JSON.stringify([query, first(raw.branch)])}>
            <BulkRetryBar
              failedTotal={Math.min(failedTotal, 1000)}
              filter={{ filter, branch: first(raw.branch) }}
            />

            {rows.length === 0 && filtered ? (
              <p className="rounded-lg border border-dashed p-10 text-center text-sm text-muted-foreground">
                No messages match these filters.
              </p>
            ) : (
              <NotificationsTable
                rows={rows}
                branchNames={branchNames}
                staffNames={staffNames}
                deviceNames={deviceNames}
                canAct
              />
            )}
          </BulkRetryProvider>

          <Pagination
            basePath="/notifications"
            page={result.page}
            pageSize={result.pageSize}
            total={result.total}
            params={{
              status: query.status === 'all' ? undefined : query.status,
              event: query.event === 'all' ? undefined : query.event,
              channel: query.channel === 'all' ? undefined : query.channel,
              via: query.via === 'all' ? undefined : query.via,
              q: query.q || undefined,
              branch: first(raw.branch),
              pageSize: first(raw.pageSize),
            }}
          />
        </SearchResults>
      </SearchScope>
    </div>
  )
}

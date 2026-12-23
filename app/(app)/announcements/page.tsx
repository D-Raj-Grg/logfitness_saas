import Link from 'next/link'

import { AnnouncementsTable } from '@/components/announcements/announcements-table'
import { Pagination } from '@/components/app/pagination'
import { LiveRefresh } from '@/components/notifications/live-refresh'
import { SmsRouteBanner } from '@/components/notifications/sms-route-banner'
import { Button } from '@/components/ui/button'
import { requirePermission } from '@/lib/auth'
import { listAnnouncements } from '@/lib/db/announcements'
import { getMyPermissions } from '@/lib/permissions'
import { announcementListQuerySchema } from '@/lib/validation/announcements'

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

export default async function AnnouncementsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  // Owner, manager and the desk (2026-09-18). A broadcast spends the chain's
  // SMS credit on hundreds of messages at once, but the desk is who is there
  // when the gym has to say it is shut, and the database bounds a desk to its
  // own branches. A trainer is still refused, by `jwt_can_announce()` and here.
  const staff = await requirePermission('announcements.send')
  const canSeeRoute = (await getMyPermissions()).includes('settings.notifications')
  const raw = await searchParams

  const parsed = announcementListQuerySchema.safeParse({
    page: first(raw.page),
    pageSize: first(raw.pageSize),
  })
  const query = parsed.success ? parsed.data : announcementListQuerySchema.parse({})

  const result = await listAnnouncements({ page: query.page, pageSize: query.pageSize })

  // How many messages on this page are still in flight. Nothing moving means
  // no polling at all, which is the common case a day after a closure notice.
  const pendingCount = result.rows.reduce((total, row) => total + (row.queued ?? 0), 0)

  return (
    <div className="flex flex-col gap-6">
      {/* A send is still moving for a minute or so after the button. The same
          poll the delivery log uses keeps the counts climbing without anybody
          reaching for refresh. */}
      <LiveRefresh pending={pendingCount} />

      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Announcements</h1>
          <p className="text-sm text-muted-foreground">
            Tell every member and walk-in one thing at once — a closure, a holiday, a
            change of hours.
          </p>
        </div>
        <Button render={<Link href="/announcements/new" />}>New announcement</Button>
      </div>

      {canSeeRoute ? (
        <SmsRouteBanner
          orgId={staff.orgId}
          idle="An announcement can be written and queued, but nothing leaves the building until it can."
        />
      ) : null}

      <AnnouncementsTable rows={result.rows} />

      <Pagination
        basePath="/announcements"
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        params={{}}
      />
    </div>
  )
}

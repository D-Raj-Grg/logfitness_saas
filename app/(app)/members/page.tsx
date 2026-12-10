import { Suspense } from 'react'
import Link from 'next/link'

import { Pagination } from '@/components/app/pagination'
import { TableSkeleton } from '@/components/app/skeletons'
import { SearchResults, SearchScope } from '@/components/app/url-search'
import { BulkAppInvite } from '@/components/members/member-app-access'
import { MemberSearch } from '@/components/members/member-search'
import { MembersTable } from '@/components/members/members-table'
import { RenewalRequestsBadge } from '@/components/members/renewal-requests-badge'
import { Button } from '@/components/ui/button'
import { requirePermission, type CurrentStaff } from '@/lib/auth'
import { listBranches } from '@/lib/db/branches'
import { appAdoption, appStateForMembers, listMembers } from '@/lib/db/members'
import { lastPaymentsForMembers } from '@/lib/db/payments'
import { memberPhotoUrls } from '@/lib/db/photos'
import { getMyPermissions } from '@/lib/permissions'
import { resolveBranchScope } from '@/lib/scope'
import { memberListQuerySchema } from '@/lib/validation/members'

/** Active members on the app, invited and waiting, not invited. */
async function AppAdoptionLine({ branchIds }: { branchIds: string[] | null }) {
  const a = await appAdoption(branchIds)
  return (
    <p className="mt-1 text-sm text-muted-foreground tabular-nums">
      Member app (active members):{' '}
      <span className="font-medium text-foreground">{a.signedIn}</span> signed in ·{' '}
      <span className="font-medium text-foreground">{a.invitedWaiting}</span> invited, not signed in yet ·{' '}
      {a.notInvited} not invited
    </p>
  )
}

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>
type MemberQuery = ReturnType<typeof memberListQuerySchema.parse>

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

/**
 * Everything that costs a query lives here rather than in the page body, so the
 * heading and the search box are part of the static shell and paint while the
 * member page is still being read. The skeleton this suspends into mirrors the
 * table's column count, so nothing shifts when the rows arrive.
 */
async function MembersList({
  query,
  branchIds,
  staff,
  listParams,
}: {
  query: MemberQuery
  branchIds: string[] | null
  staff: CurrentStaff
  listParams: Record<string, string | undefined>
}) {
  // listMembers and listBranches do not depend on each other; waiting for the
  // first before starting the second was costing a whole round trip. The
  // signed photo URLs genuinely depend on the rows, so they follow.
  const [result, allBranches] = await Promise.all([
    listMembers(query, branchIds),
    listBranches(),
  ])

  // One signing round trip for the page, not one per row.
  const [photoUrls, lastPayments, appState] = await Promise.all([
    memberPhotoUrls(result.rows.map((row) => row.photo_path)),
    lastPaymentsForMembers(result.rows.map((row) => row.id)),
    appStateForMembers(result.rows.map((row) => row.id)),
  ])

  // The quick-edit dialog's branch picker. One query for the page, shared by
  // every row. Whether the viewer may edit at all is the row menu's call
  // (members.edit), from the perms passed below.
  const branches =
    staff.role === 'owner'
      ? allBranches
      : allBranches.filter((branch) => staff.branchIds.includes(branch.id))

  const filtered = Boolean(query.q || query.status)
  const perms = await getMyPermissions()
  const canDelete = perms.includes('members.delete')

  return (
    <>
      <MembersTable
        rows={result.rows}
        filtered={filtered}
        photoUrls={photoUrls}
        lastPayments={lastPayments}
        appState={appState}
        sort={query.sort}
        dir={query.dir}
        params={listParams}
        startIndex={(result.page - 1) * result.pageSize}
        branches={branches}
        isOwner={canDelete}
        perms={perms}
      />

      <Pagination
        basePath="/members"
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        params={listParams}
      />
    </>
  )
}

export default async function MembersPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const staff = await requirePermission('members.view')
  const perms = await getMyPermissions()

  const raw = await searchParams
  const scope = await resolveBranchScope(raw, staff)

  const parsed = memberListQuerySchema.safeParse({
    // Cut rather than rejected: an over-long term must not drop the filters.
    q: first(raw.q)?.trim().slice(0, 120),
    status: first(raw.status) || undefined,
    sort: first(raw.sort) || undefined,
    dir: first(raw.dir) || undefined,
    page: first(raw.page),
    pageSize: first(raw.pageSize),
  })
  // A hand-edited URL should not 500 the front desk; fall back to defaults.
  const query = parsed.success ? parsed.data : memberListQuerySchema.parse({})

  // The header switcher is the only way to say which branches to look at --
  // there used to be a second, page-local branch filter here too, but two
  // controls that can disagree (`?branch=` vs `?branchId=`) is worse than one.
  //
  // Carried into both the sort links and the pager, so neither drops the
  // other's state.
  const listParams = {
    q: query.q || undefined,
    status: query.status,
    sort: query.sort,
    dir: query.dir,
    // Preserved so Prev/Next don't silently drop the header's branch
    // scope back to the default.
    branch: first(raw.branch),
    pageSize: first(raw.pageSize),
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Members</h1>
          <p className="text-sm text-muted-foreground">
            Everyone registered at {staff.orgName}, across every branch.
          </p>
          <Suspense fallback={null}>
            <AppAdoptionLine branchIds={scope.branchIds} />
          </Suspense>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {/* Only renders when someone is waiting; its own Suspense so the
              count never holds up the heading. */}
          <Suspense fallback={null}>
            <RenewalRequestsBadge branchIds={scope.branchIds} />
          </Suspense>
          {perms.includes('members.app_invite_bulk') ? <BulkAppInvite /> : null}
          {perms.includes('members.edit') ? (
            <Button render={<Link href="/members/new" />}>Register member</Button>
          ) : null}
        </div>
      </div>

      <SearchScope>
        <MemberSearch q={query.q} status={query.status} />

        <SearchResults className="flex flex-col gap-6" fallback={<TableSkeleton rows={10} columns={10} />}>
          {/* Keyed on the query so a new search swaps in the skeleton rather than
              leaving the previous page's rows on screen while the next set loads. */}
          <Suspense
            key={JSON.stringify({ ...listParams, page: query.page })}
            fallback={<TableSkeleton rows={10} columns={10} />}
          >
            <MembersList
              query={query}
              branchIds={scope.branchIds}
              staff={staff}
              listParams={listParams}
            />
          </Suspense>
        </SearchResults>
      </SearchScope>
    </div>
  )
}

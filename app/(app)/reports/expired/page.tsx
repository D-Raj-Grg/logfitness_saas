import Link from 'next/link'
import { Suspense } from 'react'

import { Pagination } from '@/components/app/pagination'
import { StatusTilesSkeleton, TableSkeleton } from '@/components/app/skeletons'
import { SearchResults, SearchScope } from '@/components/app/url-search'
import { CsvLink } from '@/components/reports/csv-link'
import { ExpiredFilters } from '@/components/reports/expired/expired-filters'
import { ExpiredTable } from '@/components/reports/expired/expired-table'
import { EXPIRED_TILE_COLUMNS, ExpiredTiles } from '@/components/reports/expired/expired-tiles'
import { Button } from '@/components/ui/button'
import { requirePermission } from '@/lib/auth'
import { lapsedMembers } from '@/lib/db/lapsed-members'
import { getMyPermissions } from '@/lib/permissions'
import {
  offerHref,
  offerReach,
  parseExpiredQuery,
  rowsInRange,
  searchRows,
  type ExpiredQuery,
} from '@/lib/reports/expired'
import { resolveBranchScope } from '@/lib/scope'

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

export default async function ExpiredMembersPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const staff = await requirePermission('reports.view')
  const params = await searchParams
  const scope = await resolveBranchScope(params, staff)
  const query = parseExpiredQuery(params)
  const custom = query.band === null

  // What a tile keeps: the search, the branch and the page size, not the range.
  const kept = {
    q: query.q || undefined,
    branch: first(params.branch),
    pageSize: first(params.pageSize),
  }
  const listParams = {
    ...kept,
    band: query.band && query.band !== 'all' ? query.band : undefined,
    from: custom && query.from !== null ? String(query.from) : undefined,
    to: custom && query.to !== null ? String(query.to) : undefined,
  }
  const skeleton = <TableSkeleton rows={10} columns={8} />

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Expired members</h1>
          <p className="text-sm text-muted-foreground">
            Whose plan ended and was not renewed, for {scope.label}. Most recent first.
          </p>
        </div>
        <Suspense fallback={null}>
          <CsvLink report="expired" />
        </Suspense>
      </div>

      <SearchScope>
        <Suspense
          key={scope.label}
          fallback={<StatusTilesSkeleton count={6} columns={EXPIRED_TILE_COLUMNS} />}
        >
          <Tiles branchIds={scope.branchIds} query={query} params={kept} />
        </Suspense>

        <ExpiredFilters
          q={query.q}
          from={custom ? query.from : null}
          to={custom ? query.to : null}
          branchId={scope.selectedId}
          branches={scope.options}
        />

        <SearchResults className="flex flex-col gap-6" fallback={skeleton}>
          <Suspense
            key={JSON.stringify([scope.label, listParams, query.page])}
            fallback={skeleton}
          >
            <Results
              branchIds={scope.branchIds}
              branchId={scope.selectedId}
              query={query}
              params={listParams}
            />
          </Suspense>
        </SearchResults>
      </SearchScope>
    </div>
  )
}

async function Tiles({
  branchIds,
  query,
  params,
}: {
  branchIds: string[] | null
  query: ExpiredQuery
  params: Record<string, string | undefined>
}) {
  return (
    <ExpiredTiles rows={await lapsedMembers(branchIds)} active={query.band} params={params} />
  )
}

async function Results({
  branchIds,
  branchId,
  query,
  params,
}: {
  branchIds: string[] | null
  branchId: string | null
  query: ExpiredQuery
  params: Record<string, string | undefined>
}) {
  const [all, perms] = await Promise.all([lapsedMembers(branchIds), getMyPermissions()])

  const left = query.band === 'left'
  const inRange = rowsInRange(all, query)
  const found = searchRows(inRange, query.q)
  const page = Math.min(query.page, Math.max(1, Math.ceil(found.length / query.pageSize)))
  const rows = found.slice((page - 1) * query.pageSize, page * query.pageSize)

  // Counted as the composer will count it. The search box does not narrow an
  // offer.
  const reach = offerReach(inRange)
  const canOffer = !left && reach.reachable > 0 && perms.includes('announcements.send')

  return (
    <>
      {canOffer ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 print:hidden">
          <Button nativeButton={false} render={<Link href={offerHref(query, branchId)} />}>
            Send offer to {reach.reachable}
          </Button>
          <p className="text-sm text-muted-foreground">
            {query.q ? 'Goes to everyone in this group, not only the search results. ' : null}
            {reach.optedOut > 0 ? `${reach.optedOut} asked for no offers. ` : null}
            {reach.noMobile > 0 ? `${reach.noMobile} without a usable mobile number. ` : null}
            You can check the message before it is sent.
          </p>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <Empty query={query} nobodyInRange={inRange.length === 0} />
      ) : (
        <>
          <ExpiredTable
            rows={rows}
            left={left}
            canOpenMember={perms.includes('members.view')}
            canRenew={perms.includes('payments.collect')}
          />
          <div className="print:hidden">
            <Pagination
              basePath="/reports/expired"
              page={page}
              pageSize={query.pageSize}
              total={found.length}
              params={params}
            />
          </div>
        </>
      )}
    </>
  )
}

function Empty({ query, nobodyInRange }: { query: ExpiredQuery; nobodyInRange: boolean }) {
  const [title, hint] = !nobodyInRange
    ? ['No one here matches that search', 'Try a shorter name or phone number.']
    : query.band === 'left'
      ? ['Nobody is marked as left', 'Members you mark as left on their profile show here.']
      : query.band === 'all'
        ? ['No expired members', 'Everyone is on a plan, frozen or marked as left.']
        : ['Nobody in this range', 'No plan ended that many days ago without a renewal.']

  return (
    <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
      <p className="text-sm font-medium">{title}</p>
      <p className="text-sm text-muted-foreground">{hint}</p>
    </div>
  )
}

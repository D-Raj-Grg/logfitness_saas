import { Suspense } from 'react'
import Link from 'next/link'
import { Palette } from 'lucide-react'

import { Pagination } from '@/components/app/pagination'
import { PendingContent, PendingNavScope } from '@/components/app/pending-nav'
import { StatTile } from '@/components/app/stat-tile'
import { StatusTilesSkeleton, TableSkeleton } from '@/components/app/skeletons'
import { SearchResults, SearchScope } from '@/components/app/url-search'
import { CardHoldersTable } from '@/components/cards/card-holders-table'
import { CardStockSearch } from '@/components/cards/card-stock-search'
import { CardStockTable } from '@/components/cards/card-stock-table'
import { CardViewSwitch } from '@/components/cards/card-view-switch'
import { CreateRangeDialog } from '@/components/cards/create-range-dialog'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { requirePermission, type CurrentStaff } from '@/lib/auth'
import {
  cardStockSummary,
  cardsInUseSummary,
  listCardHolders,
  listCardStock,
  nextFreeCardNo,
} from '@/lib/db/card-stock'
import { listUnassignedCardScans } from '@/lib/db/member-cards'
import { getMyPermissions } from '@/lib/permissions'
import {
  cardHolderListQuerySchema,
  cardStockListQuerySchema,
  type CardHolderListQuery,
  type CardStockListQuery,
} from '@/lib/validation/cards'
import { pageSizeSchema } from '@/lib/validation/pagination'

const HOLDER_OPTIONS = [
  { value: 'all', label: 'Everyone' },
  { value: 'old', label: 'Old card, no number' },
  { value: 'printed', label: 'Printed card' },
  { value: 'none', label: 'No card yet' },
]

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

/**
 * Cards actually in members' hands. Most members still carry an old chip
 * linked before printed cards existed, which the printed-stock counts below
 * cannot see; this row is the answer to "how many cards are out there".
 */
async function CardsInUseCounts() {
  const usage = await cardsInUseSummary()
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <StatTile
        label="Members with a card"
        value={String(usage.withCard)}
        href="/cards?view=in-use"
        hint={`${usage.old} old · ${usage.printed} printed`}
        className="text-3xl"
      />
      <StatTile
        label="Old cards, no number"
        value={String(usage.old)}
        href="/cards?view=in-use&status=old"
        hint="Swap for a printed card when they visit"
      />
      <StatTile
        label="Current members, no card"
        value={String(usage.currentWithoutCard)}
        href="/cards?view=in-use&status=none"
        hint="Active or frozen"
        className={usage.currentWithoutCard > 0 ? 'text-destructive' : undefined}
      />
      <StatTile label="Staff cards" value={String(usage.staff)} href="/staff" />
    </div>
  )
}

async function HolderList({
  query,
  pageSize,
  listParams,
}: {
  query: CardHolderListQuery
  pageSize: number
  listParams: Record<string, string | undefined>
}) {
  const result = await listCardHolders({ ...query, pageSize })
  return (
    <>
      <CardHoldersTable rows={result.rows} filtered={Boolean(query.q || query.status !== 'all')} />
      <Pagination
        basePath="/cards"
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        params={listParams}
      />
    </>
  )
}

async function CardCounts() {
  const summary = await cardStockSummary()
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
      <StatTile label="Printed" value={String(summary.total)} href="/cards" />
      <StatTile label="Assigned" value={String(summary.assigned)} href="/cards?status=assigned" />
      <StatTile label="Free" value={String(summary.free)} href="/cards?status=free" />
      <StatTile
        label="No chip yet"
        value={String(summary.unlinked)}
        href="/cards?status=unlinked"
        hint="Tap each on a reader to link it"
      />
      <StatTile label="Lost" value={String(summary.lost)} href="/cards?status=lost" />
    </div>
  )
}

async function CardList({
  query,
  staff,
  canNumber,
  pageSize,
  listParams,
}: {
  query: CardStockListQuery
  pageSize: number
  staff: CurrentStaff
  canNumber: boolean
  listParams: Record<string, string | undefined>
}) {
  const [result, scans] = await Promise.all([
    listCardStock({ ...query, pageSize }),
    // The enrollment inbox feeds every Link chip dialog on the page. A failed
    // read is an empty picker; typing the UID still works.
    listUnassignedCardScans(staff.role === 'owner' ? null : staff.branchIds).catch(() => []),
  ])

  return (
    <>
      <CardStockTable
        rows={result.rows}
        filtered={Boolean(query.q || query.status !== 'all')}
        scans={scans}
        canNumber={canNumber}
      />
      <Pagination
        basePath="/cards"
        page={result.page}
        pageSize={result.pageSize}
        total={result.total}
        params={listParams}
      />
    </>
  )
}

/**
 * The gym's printed cards: numbered, chip-linked, handed out, lost, retired.
 * The desk finds a card by the number on it; a manager numbers the next run.
 */
export default async function CardsPage({ searchParams }: { searchParams: SearchParams }) {
  const [staff, raw] = await Promise.all([requirePermission('cards.view'), searchParams])
  const canNumber = (await getMyPermissions()).includes('cards.numbering')

  const view = first(raw.view) === 'in-use' ? 'in-use' : 'stock'
  // Cut rather than rejected: an over-long term must not drop the filters.
  const q = first(raw.q)?.trim().slice(0, 120)
  const pageSize = pageSizeSchema.parse(first(raw.pageSize))
  // What Prev/Next must not drop besides the search and filter.
  const kept = { branch: first(raw.branch), pageSize: first(raw.pageSize) }
  const holderParsed = cardHolderListQuerySchema.safeParse({
    q,
    status: first(raw.status) || undefined,
    page: first(raw.page),
  })
  const holderQuery = holderParsed.success ? holderParsed.data : cardHolderListQuerySchema.parse({})
  const holderParams = {
    ...kept,
    view: 'in-use',
    q: holderQuery.q || undefined,
    status: holderQuery.status === 'all' ? undefined : holderQuery.status,
  }
  const parsed = cardStockListQuerySchema.safeParse({
    q,
    status: first(raw.status) || undefined,
    page: first(raw.page),
  })
  // A hand-edited URL should not 500 the front desk; fall back to defaults.
  const query = parsed.success ? parsed.data : cardStockListQuerySchema.parse({})

  const listParams = {
    ...kept,
    q: query.q || undefined,
    status: query.status === 'all' ? undefined : query.status,
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold">Cards</h1>
          <p className="text-sm text-muted-foreground">
            Every card at {staff.orgName}: the ones members carry today, old or printed, and the
            printed stock by number.
          </p>
        </div>
        {canNumber ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" render={<Link href="/cards/designer" />}>
              <Palette />
              Design and print cards
            </Button>
            {/* Only the numbering dialog needs the next free number, and only a
                manager sees it -- so it streams in rather than holding the page. */}
            <Suspense fallback={<Skeleton className="h-9 w-40 rounded-lg" />}>
              <NumberCardsButton />
            </Suspense>
          </div>
        ) : null}
      </div>

      <Suspense fallback={<StatusTilesSkeleton count={4} columns="sm:grid-cols-2 lg:grid-cols-4" />}>
        <CardsInUseCounts />
      </Suspense>

      <PendingNavScope>
        <CardViewSwitch view={view} />

        {/* Swaps to the *other* list's skeleton while the view switch is in
            flight (searching within a list is the inner SearchScope's job). */}
        <PendingContent
          className="flex flex-col gap-6"
          fallback={<TableSkeleton rows={10} columns={view === 'in-use' ? 6 : 5} />}
        >
          {view === 'in-use' ? (
            // Keyed per view: the two lists share `q` and `status`, and a half
            // typed term must not carry from one to the other.
            <SearchScope key="in-use">
              <CardStockSearch
                id="card-holder-search"
                q={holderQuery.q}
                status={holderQuery.status}
                options={HOLDER_OPTIONS}
                placeholder="Member name, code, phone, card number, or chip UID"
                statusLabelText="Card"
              />
              <SearchResults className="flex flex-col gap-6" fallback={<TableSkeleton rows={10} columns={5} />}>
                <Suspense
                  key={JSON.stringify({ ...holderParams, page: holderQuery.page })}
                  fallback={<TableSkeleton rows={10} columns={5} />}
                >
                  <HolderList query={holderQuery} pageSize={pageSize} listParams={holderParams} />
                </Suspense>
              </SearchResults>
            </SearchScope>
          ) : (
            <SearchScope key="stock">
              <Suspense fallback={<StatusTilesSkeleton count={5} columns="sm:grid-cols-2 lg:grid-cols-5" />}>
                <CardCounts />
              </Suspense>

              <p className="-mb-2 text-sm text-muted-foreground">
                Printed cards by the number on them. Link a new card&apos;s chip with a tap, then hand
                it to a member.
              </p>

              <CardStockSearch id="card-stock-search" q={query.q} status={query.status} />

              <SearchResults className="flex flex-col gap-6" fallback={<TableSkeleton rows={10} columns={6} />}>
                <Suspense
                  key={JSON.stringify({ ...listParams, page: query.page })}
                  fallback={<TableSkeleton rows={10} columns={6} />}
                >
                  <CardList
                    query={query}
                    pageSize={pageSize}
                    staff={staff}
                    canNumber={canNumber}
                    listParams={listParams}
                  />
                </Suspense>
              </SearchResults>
            </SearchScope>
          )}
        </PendingContent>
      </PendingNavScope>
    </div>
  )
}

async function NumberCardsButton() {
  const nextFree = await nextFreeCardNo().catch(() => 1)
  return <CreateRangeDialog nextFreeNo={nextFree} />
}

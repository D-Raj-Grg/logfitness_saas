import { Pagination } from '@/components/app/pagination'
import { SearchResults, SearchScope } from '@/components/app/url-search'
import { LinkJoinedBanner } from '@/components/visitors/link-joined'
import { VisitorFilters } from '@/components/visitors/visitor-filters'
import {
  NewVisitorButton,
  type VisitorFormContext,
} from '@/components/visitors/visitor-dialog'
import { VisitorListSkeleton } from '@/components/visitors/visitor-list-skeleton'
import { VisitorTabs } from '@/components/visitors/visitor-tabs'
import { VisitorsTable } from '@/components/visitors/visitors-table'
import { requirePermission } from '@/lib/auth'
import { listBranches } from '@/lib/db/branches'
import { listPlans } from '@/lib/db/plans'
import {
  countVisitorsByStatus,
  listAppBookingHints,
  listVisitorMemberMatches,
  listVisitors,
  type VisitorStatus,
} from '@/lib/db/visitors'
import { todayInTimezone } from '@/lib/format'
import { getMyPermissions } from '@/lib/permissions'
import { resolveBranchScope } from '@/lib/scope'
import {
  visitorListQuerySchema,
  type VisitorListQuery,
} from '@/lib/validation/visitors'

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

const VIEWS: Record<VisitorListQuery['view'], VisitorStatus | 'open' | undefined> = {
  open: 'new',
  followup: 'contacted',
  all: undefined,
  converted: 'converted',
  lost: 'lost',
}

export default async function VisitorsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  // Every role: a walk-in asks whoever is standing there, trainers included.
  const staff = await requirePermission('visitors.view')
  const perms = await getMyPermissions()
  const raw = await searchParams

  const scope = await resolveBranchScope(raw, staff)

  // A hand-edited URL should not 500 the desk: every field falls back rather
  // than throwing, the same way the members list reads its query.
  const parsed = visitorListQuerySchema.safeParse({
    view: first(raw.view),
    kind: first(raw.kind),
    source: first(raw.source),
    q: first(raw.q),
    page: first(raw.page),
    pageSize: first(raw.pageSize),
  })
  const query = parsed.success ? parsed.data : visitorListQuerySchema.parse({})

  const canOpenMember = perms.includes('members.view')
  const searching = query.q !== ''

  const [result, branches, plans, counts, matches] = await Promise.all([
    listVisitors({
      branchIds: scope.branchIds,
      // A search is for one person, whatever became of them.
      status: searching ? undefined : VIEWS[query.view],
      kind: query.kind === 'all' ? undefined : query.kind,
      source: query.source === 'all' ? undefined : query.source,
      q: query.q,
      page: query.page,
      pageSize: query.pageSize,
    }),
    listBranches(),
    listPlans(),
    countVisitorsByStatus(scope.branchIds),
    // A courtesy badge: a failed match must not take the call list down.
    canOpenMember ? listVisitorMemberMatches(scope.branchIds).catch(() => []) : [],
  ])

  // Staff-only: whether an app booking's number is a member's, or an earlier
  // visitor's. Never computed anywhere the booking's own caller can reach.
  const hints = await listAppBookingHints(result.rows)

  const branchNames = Object.fromEntries(branches.map((branch) => [branch.id, branch.name]))
  const planNames = Object.fromEntries(plans.map((plan) => [plan.id, plan.name]))
  const memberMatches = Object.fromEntries(
    matches.map((match) => [
      match.visitor_id,
      { id: match.member_id, memberCode: match.member_code },
    ])
  )

  // The dialog offers only branches the caller may actually log a visitor at --
  // RLS refuses the rest, and an option that always fails is not an option.
  const writableBranches =
    staff.role === 'owner'
      ? branches
      : branches.filter((branch) => staff.branchIds.includes(branch.id))

  // Owner, manager and front desk work the callback list; a trainer logs the
  // walk-in and stops there. `visitor_message_target` and
  // `mark_visitor_arrived` draw the same line.
  const canWorkCallbacks = perms.includes('visitors.manage')

  const context: VisitorFormContext = {
    branches: writableBranches.map(({ id, name }) => ({ id, name })),
    plans: plans
      .filter((plan) => plan.is_active)
      .map(({ id, name, branch_ids }) => ({ id, name, branch_ids })),
    defaultBranchId: scope.selectedId ?? writableBranches[0]?.id,
    today: todayInTimezone(),
  }

  const filtered = searching || query.kind !== 'all' || query.source !== 'all'

  // What the tabs, the filters and Prev/Next all carry along.
  const kept = {
    kind: query.kind === 'all' ? undefined : query.kind,
    source: query.source === 'all' ? undefined : query.source,
    branch: first(raw.branch),
    pageSize: first(raw.pageSize),
  }

  const emptyMessage = filtered
    ? 'No visitors match. Try another name or number, or clear the filters.'
    : Object.values(counts).every((count) => count === 0)
      ? 'Nobody logged yet. The next person who walks in asking about joining goes here.'
      : query.view === 'open'
        ? 'Nobody waiting for a first call.'
        : 'Nobody here yet.'

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold">Visitors</h1>
          <p className="text-sm text-muted-foreground">
            Walk-ins and guests to call back.
          </p>
        </div>
        <NewVisitorButton context={context} />
      </div>

      <VisitorTabs view={query.view} searching={searching} counts={counts} params={kept} />

      <SearchScope>
        <VisitorFilters kind={query.kind} source={query.source} q={query.q} />

        {canWorkCallbacks && canOpenMember ? <LinkJoinedBanner matches={matches} /> : null}

        <SearchResults className="flex flex-col gap-4" fallback={<VisitorListSkeleton />}>
          {searching ? (
            <p className="text-sm text-muted-foreground">
              Searching every status: {result.total} found.
            </p>
          ) : null}

          {result.rows.length === 0 ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              {emptyMessage}
            </p>
          ) : (
            <VisitorsTable
              rows={result.rows}
              branchNames={branchNames}
              showBranch={branches.length > 1}
              planNames={planNames}
              plans={plans}
              memberMatches={memberMatches}
              canDelete={
                canWorkCallbacks && (staff.role === 'owner' || staff.role === 'manager')
              }
              canMessage={canWorkCallbacks}
              canMarkArrived={canWorkCallbacks}
              hints={hints}
              today={context.today}
              canOpenMember={canOpenMember}
              canRegister={perms.includes('members.edit')}
            />
          )}

          <Pagination
            basePath="/visitors"
            page={result.page}
            pageSize={result.pageSize}
            total={result.total}
            params={{
              // Everything the filters own, so Prev/Next do not quietly reset the
              // list to the default view.
              ...kept,
              view: query.view === 'open' ? undefined : query.view,
              q: query.q || undefined,
            }}
          />
        </SearchResults>
      </SearchScope>
    </div>
  )
}

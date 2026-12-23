import { Suspense } from "react";

import { Pagination } from "@/components/app/pagination";
import { SearchResults, SearchScope } from "@/components/app/url-search";
import {
  MemberMatches,
  MemberMatchesIntro,
} from "@/components/visitors/member-matches";
import { VisitorFilters } from "@/components/visitors/visitor-filters";
import {
  NewVisitorButton,
  type VisitorFormContext,
} from "@/components/visitors/visitor-dialog";
import {
  MemberMatchesSkeleton,
  VisitorListSkeleton,
} from "@/components/visitors/visitor-list-skeleton";
import {
  VisitorTabs,
  type VisitorView,
} from "@/components/visitors/visitor-tabs";
import { VisitorsTable } from "@/components/visitors/visitors-table";
import { requirePermission } from "@/lib/auth";
import { listBranches } from "@/lib/db/branches";
import { listPlans } from "@/lib/db/plans";
import {
  countVisitorsByStatus,
  listAppBookingHints,
  listVisitorMessageLogs,
  listVisitorMemberMatches,
  listVisitors,
  MATCH_WINDOW_DAYS,
  recentVisitorMemberMatches,
  type RecentVisitorMemberMatch,
  type VisitorMemberMatch,
  type VisitorStatus,
} from "@/lib/db/visitors";
import { todayInTimezone } from "@/lib/format";
import { getMyPermissions } from "@/lib/permissions";
import { resolveBranchScope } from "@/lib/scope";
import {
  visitorListQuerySchema,
  type VisitorListQuery,
} from "@/lib/validation/visitors";

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

const VIEWS: Record<
  VisitorListQuery["view"],
  VisitorStatus | "open" | undefined
> = {
  open: "new",
  followup: "contacted",
  all: undefined,
  converted: "converted",
  lost: "lost",
};

type Counts = Record<VisitorStatus, number>;

export default async function VisitorsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Every role: a walk-in asks whoever is standing there, trainers included.
  const staff = await requirePermission("visitors.view");
  const perms = await getMyPermissions();
  const raw = await searchParams;

  const scope = await resolveBranchScope(raw, staff);

  // A hand-edited URL should not 500 the desk: every field falls back rather
  // than throwing, the same way the members list reads its query.
  const parsed = visitorListQuerySchema.safeParse({
    view: first(raw.view),
    kind: first(raw.kind),
    source: first(raw.source),
    q: first(raw.q),
    page: first(raw.page),
    pageSize: first(raw.pageSize),
  });
  const query = parsed.success ? parsed.data : visitorListQuerySchema.parse({});

  const canOpenMember = perms.includes("members.view");
  // Owner, manager and front desk work the callback list; a trainer logs the
  // walk-in and stops there. `visitor_message_target` and
  // `mark_visitor_arrived` draw the same line.
  const canWorkCallbacks = perms.includes("visitors.manage");
  // Marking a visitor as the member they became: linkVisitorMembers checks
  // visitors.manage, and the member side is only worth showing with members.view.
  const canReviewMatches = canWorkCallbacks && canOpenMember;

  // "Already members" is not a status, so it sits outside the list schema.
  const showMatches = canReviewMatches && first(raw.view) === "members";
  const view: VisitorView = showMatches ? "members" : query.view;
  const searching = !showMatches && query.q !== "";
  const today = todayInTimezone();

  const [branches, plans] = await Promise.all([listBranches(), listPlans()]);

  // Started here, awaited under their own Suspense boundaries so the header and
  // tabs paint before the slower lists. The no-op catches only keep an early
  // failure from counting as unhandled; the components awaiting these still see it.
  const countsPromise = countVisitorsByStatus(scope.branchIds);
  countsPromise.catch(() => {});
  // The raw matches reject on an RPC error. The badge on the call list and the
  // tab's count take the caught copies -- a courtesy must not take the call
  // list down -- but the "Already members" tab gets the raw one, so a failure
  // shows as an error there instead of "Nothing to review".
  const rawMatchesPromise: Promise<VisitorMemberMatch[]> = canOpenMember
    ? listVisitorMemberMatches(scope.branchIds)
    : Promise.resolve([]);
  rawMatchesPromise.catch(() => {});
  const matchesPromise = rawMatchesPromise.catch(
    (): VisitorMemberMatch[] => [],
  );
  const rawRecentPromise: Promise<RecentVisitorMemberMatch[]> = canReviewMatches
    ? recentVisitorMemberMatches(scope.branchIds, today)
    : Promise.resolve([]);
  rawRecentPromise.catch(() => {});
  const recentPromise = rawRecentPromise.catch(
    (): RecentVisitorMemberMatch[] => [],
  );

  const branchNames = Object.fromEntries(
    branches.map((branch) => [branch.id, branch.name]),
  );

  // The dialog offers only branches the caller may actually log a visitor at --
  // RLS refuses the rest, and an option that always fails is not an option.
  const writableBranches =
    staff.role === "owner"
      ? branches
      : branches.filter((branch) => staff.branchIds.includes(branch.id));

  const context: VisitorFormContext = {
    branches: writableBranches.map(({ id, name }) => ({ id, name })),
    plans: plans
      .filter((plan) => plan.is_active)
      .map(({ id, name, branch_ids }) => ({ id, name, branch_ids })),
    defaultBranchId: scope.selectedId ?? writableBranches[0]?.id,
    today,
  };

  // What the tabs, the filters and Prev/Next all carry along.
  const kept = {
    kind: query.kind === "all" ? undefined : query.kind,
    source: query.source === "all" ? undefined : query.source,
    branch: first(raw.branch),
    pageSize: first(raw.pageSize),
  };

  const tabs = {
    view,
    searching,
    params: kept,
  };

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

      <Suspense
        fallback={
          <VisitorTabs
            {...tabs}
            counts={null}
            matchCount={canReviewMatches ? null : undefined}
          />
        }
      >
        <TabsWithCounts
          {...tabs}
          counts={countsPromise}
          recent={canReviewMatches ? recentPromise : null}
        />
      </Suspense>

      {showMatches ? (
        <div className="flex flex-col gap-3">
          <MemberMatchesIntro windowDays={MATCH_WINDOW_DAYS} />
          {/* Keyed on the view: switching tabs shows the skeleton at once
              instead of leaving the last tab's rows on screen. */}
          <Suspense key="members" fallback={<MemberMatchesSkeleton />}>
            <MatchesSection
              recent={rawRecentPromise}
              today={today}
              branchNames={branchNames}
              showBranch={branches.length > 1}
            />
          </Suspense>
        </div>
      ) : (
        <SearchScope>
          <VisitorFilters kind={query.kind} source={query.source} q={query.q} />

          <SearchResults
            className="flex flex-col gap-4"
            fallback={<VisitorListSkeleton />}
          >
            <Suspense
              key={`list:${query.view}`}
              fallback={<VisitorListSkeleton />}
            >
              <VisitorListSection
                query={query}
                searching={searching}
                branchIds={scope.branchIds}
                counts={countsPromise}
                matches={matchesPromise}
                branchNames={branchNames}
                showBranch={branches.length > 1}
                plans={plans}
                today={today}
                kept={kept}
                canDelete={
                  canWorkCallbacks &&
                  (staff.role === "owner" || staff.role === "manager")
                }
                canWorkCallbacks={canWorkCallbacks}
                canOpenMember={canOpenMember}
                canRegister={perms.includes("members.edit")}
                canOpenMessages={perms.includes("notifications.view")}
              />
            </Suspense>
          </SearchResults>
        </SearchScope>
      )}
    </div>
  );
}

async function TabsWithCounts({
  counts,
  recent,
  ...tabs
}: {
  view: VisitorView;
  searching: boolean;
  params: Record<string, string | undefined>;
  counts: Promise<Counts>;
  /** Null when the caller may not review matches: the tab is left off. */
  recent: Promise<RecentVisitorMemberMatch[]> | null;
}) {
  const [resolvedCounts, matches] = await Promise.all([counts, recent]);
  return (
    <VisitorTabs
      {...tabs}
      counts={resolvedCounts}
      matchCount={
        matches
          ? new Set(matches.map((match) => match.visitor_id)).size
          : undefined
      }
    />
  );
}

async function MatchesSection({
  recent,
  today,
  branchNames,
  showBranch,
}: {
  recent: Promise<RecentVisitorMemberMatch[]>;
  today: string;
  branchNames: Record<string, string>;
  showBranch: boolean;
}) {
  let matches: RecentVisitorMemberMatch[];
  try {
    matches = await recent;
  } catch {
    return (
      <p
        role="alert"
        className="rounded-lg border border-dashed p-6 text-center text-sm text-destructive"
      >
        The matches could not be loaded. Reload the page to try again.
      </p>
    );
  }
  // Keyed on the set listed: after a link the server sends fewer rows, and the
  // first-name pre-ticks are worked out again for what is left.
  return (
    <MemberMatches
      key={matches.map((match) => match.visitor_id).join(",")}
      matches={matches}
      today={today}
      branchNames={branchNames}
      showBranch={showBranch}
      windowDays={MATCH_WINDOW_DAYS}
    />
  );
}

async function VisitorListSection({
  query,
  searching,
  branchIds,
  counts,
  matches,
  branchNames,
  showBranch,
  plans,
  today,
  kept,
  canDelete,
  canWorkCallbacks,
  canOpenMember,
  canRegister,
  canOpenMessages,
}: {
  query: VisitorListQuery;
  searching: boolean;
  branchIds: string[] | null;
  counts: Promise<Counts>;
  matches: Promise<VisitorMemberMatch[]>;
  branchNames: Record<string, string>;
  showBranch: boolean;
  plans: Awaited<ReturnType<typeof listPlans>>;
  today: string;
  kept: Record<string, string | undefined>;
  canDelete: boolean;
  canWorkCallbacks: boolean;
  canOpenMember: boolean;
  canRegister: boolean;
  canOpenMessages: boolean;
}) {
  const [result, resolvedCounts, resolvedMatches] = await Promise.all([
    listVisitors({
      branchIds,
      // A search is for one person, whatever became of them.
      status: searching ? undefined : VIEWS[query.view],
      kind: query.kind === "all" ? undefined : query.kind,
      source: query.source === "all" ? undefined : query.source,
      q: query.q,
      page: query.page,
      pageSize: query.pageSize,
    }),
    counts,
    matches,
  ]);

  // Staff-only: whether an app booking's number is a member's, or an earlier
  // visitor's. Never computed anywhere the booking's own caller can reach.
  const [hints, messageLogs] = await Promise.all([
    listAppBookingHints(result.rows),
    // Message history (bodies included) only for those who text visitors or
    // may read the Messages page; a trainer logs walk-ins and stops there.
    canWorkCallbacks || canOpenMessages
      ? listVisitorMessageLogs(result.rows.map((row) => row.id))
      : Promise.resolve({}),
  ]);

  const planNames = Object.fromEntries(
    plans.map((plan) => [plan.id, plan.name]),
  );
  // Every match, however old: the "Already a member" badge is a fact about the
  // number, not a suggestion to act on.
  const memberMatches = Object.fromEntries(
    resolvedMatches.map((match) => [
      match.visitor_id,
      { id: match.member_id, memberCode: match.member_code },
    ]),
  );

  const filtered = searching || query.kind !== "all" || query.source !== "all";

  const emptyMessage = filtered
    ? "No visitors match. Try another name or number, or clear the filters."
    : Object.values(resolvedCounts).every((count) => count === 0)
      ? "Nobody logged yet. The next person who walks in asking about joining goes here."
      : query.view === "open"
        ? "Nobody waiting for a first call."
        : "Nobody here yet.";

  return (
    <>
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
          showBranch={showBranch}
          planNames={planNames}
          plans={plans}
          memberMatches={memberMatches}
          canDelete={canDelete}
          canMessage={canWorkCallbacks}
          canMarkArrived={canWorkCallbacks}
          hints={hints}
          messageLogs={messageLogs}
          today={today}
          canOpenMember={canOpenMember}
          canRegister={canRegister}
          canOpenMessages={canOpenMessages}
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
          view: query.view === "open" ? undefined : query.view,
          q: query.q || undefined,
        }}
      />
    </>
  );
}

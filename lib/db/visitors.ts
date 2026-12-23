import { orIlike } from "@/lib/db/like";
import { isRangeNotSatisfiable, lastPageFor } from "@/lib/db/paging";
import { addDays } from "@/lib/format";
import { normaliseMsisdn } from "@/lib/phone/format";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/types/database";
import { looseMsisdnPattern } from "@/lib/visitor-booking";

export type VisitorRow = Database["public"]["Tables"]["visitors"]["Row"];
export type VisitorInsert = Database["public"]["Tables"]["visitors"]["Insert"];
export type VisitorUpdate = Database["public"]["Tables"]["visitors"]["Update"];
export type VisitorKind = Database["public"]["Enums"]["visitor_kind"];
export type VisitorStatus = Database["public"]["Enums"]["visitor_status"];

export type VisitorListFilter = {
  /** null = every branch RLS allows, which is what an owner sees by default. */
  branchIds: string[] | null;
  status?: VisitorStatus | "open";
  kind?: VisitorKind;
  /**
   * 'app' = bookings made in the members' app. They are listed soonest day
   * first: the desk is looking ahead at who is coming, not back at who came.
   */
  source?: "app";
  /** Free text over name and phone. */
  q?: string;
  page: number;
  pageSize: number;
};

export type VisitorListResult = {
  rows: VisitorRow[];
  total: number;
  page: number;
  pageSize: number;
};

/**
 * The log, newest visit first -- or, under the app filter, the soonest booking
 * first. RLS bounds it to the org; `branchIds` is the branch switcher's filter
 * on top of that. `total` counts the whole filtered set, not the page, so the
 * footer can say what is being left out.
 */
export async function listVisitors(
  filter: VisitorListFilter,
): Promise<VisitorListResult> {
  const supabase = await createClient();

  const query = (page: number) => {
    let request = supabase
      .from("visitors")
      // Branch and plan names are resolved on the page from the lists it already
      // loads, rather than through an embed: two composite foreign keys point at
      // the same rows and the join hint is a worse thing to maintain than a map.
      .select("*", { count: "exact" });

    // The id tiebreak is what makes paging safe: rows written in one
    // transaction share created_at, and without a unique final sort key a row
    // can land on two pages while another lands on none.
    if (filter.source === "app") {
      // Who is still to come first -- an un-arrived booking has a null
      // arrived_at, and nulls lead a descending sort -- soonest day first; then
      // the ones who did arrive, latest arrival first. Old no-shows still sort
      // by their day among the waiting rows, which is the desk's cue to clear them.
      request = request
        .eq("source", "app")
        .order("arrived_at", { ascending: false, nullsFirst: true })
        .order("visited_on", { ascending: true })
        .order("created_at", { ascending: true })
        .order("id", { ascending: true });
    } else if (filter.status === "contacted") {
      // Who is due a call first; those with no date go last.
      request = request
        .order("follow_up_on", { ascending: true, nullsFirst: false })
        .order("last_contacted_at", { ascending: true, nullsFirst: true })
        .order("id", { ascending: true });
    } else {
      request = request
        .order("visited_on", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id", { ascending: false });
    }

    if (filter.branchIds) {
      request = request.in("branch_id", filter.branchIds);
    }

    // "Open" is the working view: everyone who has not been dealt with yet.
    if (filter.status === "open") {
      request = request.in("status", ["new", "contacted"]);
    } else if (filter.status) {
      request = request.eq("status", filter.status);
    }

    if (filter.kind) {
      request = request.eq("kind", filter.kind);
    }

    const term = filter.q?.trim();
    if (term) {
      request = request.or(
        `full_name.ilike.${orIlike(term, "contains")},phone.ilike.${orIlike(term, "starts")}`,
      );
    }

    const from = (page - 1) * filter.pageSize;
    return request.range(from, from + filter.pageSize - 1);
  };

  let page = filter.page;
  let result = await query(page);

  // Past the end (a stale bookmark, rows deleted): show the last real page.
  if (
    page > 1 &&
    (isRangeNotSatisfiable(result.error) || result.data?.length === 0)
  ) {
    const start = await query(1);
    page = lastPageFor(start.count ?? 0, filter.pageSize);
    result = page === 1 ? start : await query(page);
  }

  if (result.error) throw result.error;

  return {
    rows: result.data ?? [],
    total: result.count ?? 0,
    page,
    pageSize: filter.pageSize,
  };
}

export async function getVisitor(visitorId: string) {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("visitors")
    .select("*")
    .eq("id", visitorId)
    .maybeSingle();

  if (error) throw error;
  return data;
}

/**
 * `visited_on` is optional here although the column is not null: the insert
 * trigger fills it from the org's own today when it is absent, which is the
 * answer for a seed and for the mobile app. The generated Insert type cannot
 * know about the trigger.
 */
/**
 * An existing visitor with this number, if any. RLS bounds the search to the
 * org. Numbers are typed by hand, so "98123 45678" and "9812345678" are the
 * same person: both spellings are tried.
 */
export async function findVisitorByPhone(phone: string) {
  const supabase = await createClient();

  const trimmed = phone.trim();
  const compact = trimmed.replace(/[\s-]/g, "");
  const spellings = [...new Set([trimmed, compact])];

  const { data, error } = await supabase
    .from("visitors")
    .select("id, full_name")
    .in("phone", spellings)
    .limit(1)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export type VisitorMessageLog = Pick<
  Database["public"]["Tables"]["notification_messages"]["Row"],
  "id" | "event" | "status" | "channel" | "body" | "created_at" | "sent_at"
>;

/** Newest first; a visitor with more than this still shows the right total. */
const MESSAGE_LOG_PER_VISITOR = 10;

/**
 * Every message sent (or tried) to the visitors on one page, newest first, for
 * the list's Logs column. One query for the page, not one per row. RLS bounds
 * it to what this staff member may already read on the Messages page.
 */
export async function listVisitorMessageLogs(
  visitorIds: string[],
): Promise<Record<string, { total: number; messages: VisitorMessageLog[] }>> {
  if (visitorIds.length === 0) return {};
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("notification_messages")
    .select("id, visitor_id, event, status, channel, body, created_at, sent_at")
    .in("visitor_id", visitorIds)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    // A page is at most a few dozen visitors with a handful of texts each.
    .limit(1000);

  if (error) throw error;

  const logs: Record<string, { total: number; messages: VisitorMessageLog[] }> =
    {};
  for (const { visitor_id, ...message } of data ?? []) {
    if (!visitor_id) continue;
    const log = (logs[visitor_id] ??= { total: 0, messages: [] });
    log.total += 1;
    if (log.messages.length < MESSAGE_LOG_PER_VISITOR)
      log.messages.push(message);
  }
  return logs;
}

export async function insertVisitor(
  values: Omit<VisitorInsert, "visited_on"> & { visited_on?: string },
) {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("visitors")
    .insert(values as VisitorInsert)
    .select("id")
    .single();

  if (error) throw error;
  return data;
}

export async function updateVisitor(visitorId: string, values: VisitorUpdate) {
  const supabase = await createClient();

  const { error } = await supabase
    .from("visitors")
    .update(values)
    .eq("id", visitorId);

  if (error) throw error;
}

export async function deleteVisitor(visitorId: string) {
  const supabase = await createClient();

  const { error } = await supabase
    .from("visitors")
    .delete()
    .eq("id", visitorId);

  if (error) throw error;
}

/**
 * Marks a visitor as the member they became. Called after register_member has
 * already returned an id -- see the note in app/(app)/members/actions.ts about
 * why a failure here does not undo the registration.
 */
export async function convertVisitor(visitorId: string, memberId: string) {
  const supabase = await createClient();

  const { error } = await supabase.rpc("convert_visitor", {
    p_visitor_id: visitorId,
    p_member_id: memberId,
  });

  if (error) throw error;
}

/**
 * How many app bookings nobody has acted on yet -- the sidebar badge:
 * `source = 'app' and status = 'new'` (spec §6, "not yet actioned"). There is
 * no dashboard alert for these yet. `branchIds` is the header's branch scope
 * (null/undefined = every branch RLS allows), so the count agrees with the
 * list it points at.
 */
export async function countNewAppBookings(
  branchIds?: string[] | null,
): Promise<number> {
  const supabase = await createClient();

  let request = supabase
    .from("visitors")
    .select("id", { head: true, count: "exact" })
    .eq("source", "app")
    .eq("status", "new");
  if (branchIds) request = request.in("branch_id", branchIds);

  const { count, error } = await request;
  if (error) throw error;
  return count ?? 0;
}

/**
 * The desk taps Arrived when someone who booked in the app walks in. The RPC
 * dates the visit today, moves new to contacted and sends the welcome SMS if the
 * gym's rule is on -- the first text this person ever gets. It refuses anything
 * but an app booking not yet marked arrived, in a sentence worth showing.
 */
export async function markVisitorArrived(visitorId: string) {
  const supabase = await createClient();

  const { error } = await supabase.rpc("mark_visitor_arrived", {
    p_visitor_id: visitorId,
  });

  if (error) throw error;
}

/**
 * What the desk should know about an app booking before they ring back: is the
 * number a member's already, and has the person been in before. STAFF ONLY --
 * the booking endpoint answers a member and a stranger identically, so nothing
 * here may ever be computed on, or reach, a public path.
 */
export type AppBookingHint = {
  member: { id: string; memberCode: string } | null;
  visitedBefore: boolean;
};

const HINT_CHUNK = 20;

/**
 * Hints for the app bookings in `rows`, keyed by visitor id (other rows get no
 * entry). Both lookups run as the signed-in staff member, so RLS decides what
 * they may see: a member of another branch the caller cannot read is no hint.
 *
 * Numbers are matched by their normalised form, not their spelling: the
 * database narrows with a loose pattern, then each candidate is normalised here
 * and compared exactly. "Visited before" counts a desk visitor logged earlier
 * or an app booking that was marked arrived -- a booking nobody turned up for
 * is not a visit. A failed lookup returns no hints rather than taking the
 * visitor list down: they are a courtesy, the list is the work.
 */
export async function listAppBookingHints(
  rows: VisitorRow[],
): Promise<Record<string, AppBookingHint>> {
  const bookings = rows.filter((row) => row.source === "app");
  const phones = [
    ...new Set(
      bookings
        .map((row) => normaliseMsisdn(row.phone))
        .filter((phone) => phone !== null),
    ),
  ];
  if (phones.length === 0) return {};

  try {
    const supabase = await createClient();

    const chunks: string[] = [];
    for (let at = 0; at < phones.length; at += HINT_CHUNK) {
      chunks.push(
        phones
          .slice(at, at + HINT_CHUNK)
          .map((phone) => `phone.ilike.${looseMsisdnPattern(phone)}`)
          .join(","),
      );
    }

    // `members`, not member_overview: the view computes dues and visit history
    // per row, and a hint needs only the code and the number.
    const results = await Promise.all(
      chunks.map((filter) =>
        Promise.all([
          supabase.from("members").select("id, member_code, phone").or(filter),
          supabase
            .from("visitors")
            .select("id, phone, created_at, source, arrived_at")
            .or(filter),
        ]),
      ),
    );

    const members = new Map<string, { id: string; memberCode: string }>();
    const others: {
      id: string;
      phone: string;
      created_at: string;
      source: string;
      arrived_at: string | null;
    }[] = [];

    for (const [memberResult, visitorResult] of results) {
      if (memberResult.error) throw memberResult.error;
      if (visitorResult.error) throw visitorResult.error;

      for (const member of memberResult.data ?? []) {
        const phone = normaliseMsisdn(member.phone);
        if (phone && !members.has(phone)) {
          members.set(phone, { id: member.id, memberCode: member.member_code });
        }
      }
      for (const other of visitorResult.data ?? []) {
        const phone = normaliseMsisdn(other.phone);
        if (phone) others.push({ ...other, phone });
      }
    }

    // A pair the desk marked "Not the same person" is no hint either. The
    // bookings come from one page of the list, so one query covers them.
    const { data: dismissed, error: dismissedError } = await supabase
      .from("visitor_member_dismissals")
      .select("visitor_id, member_id")
      .in(
        "visitor_id",
        bookings.map((booking) => booking.id),
      );
    if (dismissedError) throw dismissedError;
    const notThem = new Set(
      (dismissed ?? []).map((row) => `${row.visitor_id}:${row.member_id}`),
    );

    const hints: Record<string, AppBookingHint> = {};
    for (const booking of bookings) {
      const phone = normaliseMsisdn(booking.phone);
      if (!phone) continue;

      const member = members.get(phone);
      hints[booking.id] = {
        member:
          member && !notThem.has(`${booking.id}:${member.id}`) ? member : null,
        visitedBefore: others.some(
          (other) =>
            other.phone === phone &&
            other.id !== booking.id &&
            Date.parse(other.created_at) < Date.parse(booking.created_at) &&
            (other.source === "desk" || other.arrived_at !== null),
        ),
      };
    }
    return hints;
  } catch {
    return {};
  }
}

/** How many sit in each status, for the tabs above the list. */
export async function countVisitorsByStatus(
  branchIds: string[] | null,
): Promise<Record<VisitorStatus, number>> {
  const supabase = await createClient();
  const statuses: VisitorStatus[] = ["new", "contacted", "converted", "lost"];

  const counts = await Promise.all(
    statuses.map(async (status) => {
      let request = supabase
        .from("visitors")
        .select("id", { count: "exact", head: true })
        .eq("status", status);
      if (branchIds) request = request.in("branch_id", branchIds);
      const { count, error } = await request;
      if (error) throw error;
      return [status, count ?? 0] as const;
    }),
  );

  return Object.fromEntries(counts) as Record<VisitorStatus, number>;
}

/**
 * Open visitors whose mobile number already belongs to a member, one member
 * per visitor (an exact name match first, then the newest joiner).
 * `joinedSince` narrows to members who joined on or after that day *before*
 * the pick, so an old member on a shared family number cannot hide a new
 * joiner; without it every match counts (the list's "Already a member" badge).
 */
export async function listVisitorMemberMatches(
  branchIds: string[] | null,
  joinedSince?: string,
) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("visitor_member_matches", {
    p_branch_ids: branchIds ?? undefined,
    p_joined_since: joinedSince,
  });
  if (error) throw error;
  return data;
}

export type VisitorMemberMatch = Awaited<
  ReturnType<typeof listVisitorMemberMatches>
>[number];

/**
 * "Not the same person": the pair stops being suggested, for good. Idempotent
 * (a second call is a no-op); the RPC checks visitors.manage and audits.
 */
export async function dismissVisitorMemberMatch(
  visitorId: string,
  memberId: string,
) {
  const supabase = await createClient();
  const { error } = await supabase.rpc("dismiss_visitor_member_match", {
    p_visitor_id: visitorId,
    p_member_id: memberId,
  });
  if (error) throw error;
}

/**
 * How long a match stays on the "Already members" list: days since the member
 * joined. Someone who joined weeks ago and was never linked is not worth the
 * desk's time, and a family that shares a number would otherwise sit there for
 * ever, so older matches drop off on their own.
 */
export const MATCH_WINDOW_DAYS = 14;

export type RecentVisitorMemberMatch = VisitorMemberMatch & {
  /** The visitor's own visit date, for telling two people apart. */
  visited_on: string | null;
  branch_id: string | null;
};

const MATCH_CHUNK = 100;

/**
 * The matches still worth reviewing -- the member joined (members.joined_on)
 * within the last MATCH_WINDOW_DAYS days of `today` -- with each visitor's
 * visit date. The window is applied in `visitor_member_matches` before it
 * picks one member per visitor; filtering afterwards here let an older
 * same-name member on a shared number hide the new joiner.
 */
export async function recentVisitorMemberMatches(
  branchIds: string[] | null,
  today: string,
): Promise<RecentVisitorMemberMatch[]> {
  const recent = await listVisitorMemberMatches(
    branchIds,
    addDays(today, -MATCH_WINDOW_DAYS),
  );
  if (recent.length === 0) return [];

  const supabase = await createClient();
  const ids = recent.map((match) => match.visitor_id);
  const visits = new Map<string, { visited_on: string; branch_id: string }>();
  for (let at = 0; at < ids.length; at += MATCH_CHUNK) {
    const { data, error } = await supabase
      .from("visitors")
      .select("id, visited_on, branch_id")
      .in("id", ids.slice(at, at + MATCH_CHUNK));
    if (error) throw error;
    for (const row of data ?? []) visits.set(row.id, row);
  }

  return recent
    .map((match) => ({
      ...match,
      visited_on: visits.get(match.visitor_id)?.visited_on ?? null,
      branch_id: visits.get(match.visitor_id)?.branch_id ?? null,
    }))
    .sort(
      (a, b) =>
        b.joined_on.localeCompare(a.joined_on) ||
        a.visitor_name.localeCompare(b.visitor_name),
    );
}

/** Contacted visitors whose next call is due today or earlier, oldest first. */
export async function listDueVisitorFollowUps(
  branchIds: string[] | null,
  today: string,
) {
  const supabase = await createClient();
  let request = supabase
    .from("visitors")
    .select("id, full_name, phone, note, follow_up_on")
    .eq("status", "contacted")
    .not("follow_up_on", "is", null)
    .lte("follow_up_on", today)
    .order("follow_up_on")
    .limit(100);
  if (branchIds) request = request.in("branch_id", branchIds);
  const { data, error } = await request;
  if (error) throw error;
  return data;
}

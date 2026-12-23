"use client";

import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import {
  VisitorLogsCell,
  VisitorNoteCell,
} from "@/components/visitors/visitor-cells";
import {
  VisitorContactButtons,
  VisitorRowActions,
} from "@/components/visitors/visitor-row-actions";
import type {
  AppBookingHint,
  VisitorMessageLog,
  VisitorRow,
} from "@/lib/db/visitors";
import { daysBetween, formatDate } from "@/lib/format";
import { normaliseMsisdn } from "@/lib/phone/format";
import { cn } from "@/lib/utils";
import { isPendingAppBooking, visitDateLabel } from "@/lib/visitor-booking";

/**
 * Name · Number · Notes · Date added · Logs · Actions. One template for the
 * header and every row, so the columns line up; below @4xl each row stacks.
 */
const COLUMNS =
  "@4xl:grid @4xl:grid-cols-[minmax(9rem,1fr)_10.5rem_minmax(0,1.25fr)_7.5rem_7rem_auto] @4xl:items-center @4xl:gap-3";

/** A new visitor left this long without a call is called out. */
const LATE_AFTER_DAYS = 3;

function plural(count: number, unit: string) {
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

function ago(date: string, today: string) {
  const days = daysBetween(date, today);
  if (days < 0) return formatDate(date);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${plural(Math.floor(days / 7), "week")} ago`;
  return `${plural(Math.floor(days / 30), "month")} ago`;
}

/** The "how long / when next" column, in words. */
function timing(
  visitor: VisitorRow,
  today: string,
): { main: string; sub?: string; urgent?: boolean } {
  // Once someone has been called, the next call matters more than the booked day.
  if (isPendingAppBooking(visitor) && !visitor.follow_up_on) {
    return {
      main:
        visitor.visited_on === today ? "Today" : formatDate(visitor.visited_on),
      sub: visitDateLabel(visitor, today),
    };
  }

  const visited = ago(visitor.visited_on, today);

  switch (visitor.status) {
    case "converted":
      return { main: "Joined", sub: `Visited ${visited.toLowerCase()}` };
    case "lost":
      return { main: "Not coming", sub: `Visited ${visited.toLowerCase()}` };
    case "contacted": {
      if (!visitor.follow_up_on)
        return { main: "No call date", sub: "Following up" };
      const due = daysBetween(today, visitor.follow_up_on);
      if (due < 0)
        return { main: `Overdue ${plural(-due, "day")}`, urgent: true };
      if (due === 0) return { main: "Call today", urgent: true };
      return {
        main:
          due === 1
            ? "Call tomorrow"
            : `Call ${formatDate(visitor.follow_up_on)}`,
      };
    }
    default:
      return {
        main: visited,
        urgent: daysBetween(visitor.visited_on, today) > LATE_AFTER_DAYS,
      };
  }
}

export function VisitorsTable({
  rows,
  branchNames,
  showBranch,
  planNames,
  plans,
  memberMatches,
  canDelete,
  canMessage,
  canMarkArrived,
  hints,
  messageLogs,
  today,
  canOpenMember = true,
  canRegister = true,
  canOpenMessages = false,
}: {
  rows: VisitorRow[];
  branchNames: Record<string, string>;
  /** One branch means the same name on every row. */
  showBranch: boolean;
  planNames: Record<string, string>;
  /** For the edit dialog. */
  plans: { id: string; name: string; is_active: boolean }[];
  /** Open visitors whose number is already a member's: visitor id → member. */
  memberMatches: Record<string, { id: string; memberCode: string }>;
  /** Owner-only, mirroring the RLS delete policy. */
  canDelete: boolean;
  canMessage: boolean;
  /** Owner, manager and front desk: the people who may tap Arrived. */
  canMarkArrived: boolean;
  /** Staff-only match notes for app bookings, by visitor id. */
  hints: Record<string, AppBookingHint>;
  /** Texts sent to each visitor on this page, by visitor id. */
  messageLogs: Record<string, { total: number; messages: VisitorMessageLog[] }>;
  /** The gym's today (YYYY-MM-DD). */
  today: string;
  /** members.view: member badges are not links without it. */
  canOpenMember?: boolean;
  /** members.edit: the Register button on each visitor. */
  canRegister?: boolean;
  /** notifications.view: "See all" in the Logs popover. */
  canOpenMessages?: boolean;
}) {
  return (
    <div className="@container overflow-hidden rounded-lg border">
      <div
        aria-hidden
        className={cn(
          "hidden border-b bg-muted/40 px-3 py-2 text-xs font-medium text-muted-foreground",
          COLUMNS,
        )}
      >
        <span>Name</span>
        <span>Number</span>
        <span>Notes</span>
        <span>Date added</span>
        <span>Logs</span>
        <span className="text-right">Actions</span>
      </div>
      <ul className="divide-y">
        {rows.map((visitor) => {
          const hint = hints[visitor.id];
          const member = memberMatches[visitor.id] ?? hint?.member;
          const when = timing(visitor, today);
          const planName = visitor.interested_plan_id
            ? (planNames[visitor.interested_plan_id] ?? "A plan since removed")
            : null;

          return (
            <li
              key={visitor.id}
              className={cn("flex flex-col gap-2 px-3 py-2.5", COLUMNS)}
            >
              {/* Name and what kind of visitor this is. */}
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium break-words">
                  {visitor.full_name}
                </span>
                {member && visitor.status !== "converted" ? (
                  <Badge
                    variant="secondary"
                    className="rounded-md"
                    title={`Member ${member.memberCode}`}
                    render={
                      canOpenMember ? (
                        <Link href={`/members/${member.id}`} />
                      ) : undefined
                    }
                  >
                    Already a member
                  </Badge>
                ) : null}
                {visitor.kind === "guest" ? (
                  <Badge variant="outline" className="rounded-md">
                    Guest
                  </Badge>
                ) : null}
                {visitor.source === "app" ? (
                  <Badge variant="outline" className="rounded-md">
                    App booking
                  </Badge>
                ) : null}
              </div>

              {/* The number, with call and WhatsApp right beside it. */}
              <div className="flex min-w-0 items-center gap-1">
                <span className="text-sm tabular-nums select-all">
                  {visitor.phone}
                </span>
                {normaliseMsisdn(visitor.phone) ? null : (
                  <Badge
                    variant="destructive"
                    className="rounded-md"
                    title="Not a valid mobile number"
                  >
                    Check
                  </Badge>
                )}
                <VisitorContactButtons
                  visitor={visitor}
                  canMessage={canMessage}
                />
              </div>

              <VisitorNoteCell
                visitor={visitor}
                planName={planName}
                visitedBefore={Boolean(hint?.visitedBefore)}
              />

              <div className="flex flex-wrap items-baseline gap-x-2 text-sm @4xl:flex-col @4xl:gap-0">
                <span className="tabular-nums" title="Visit date">
                  {formatDate(visitor.visited_on)}
                </span>
                <span
                  className={cn(
                    "text-xs",
                    when.urgent
                      ? "font-semibold text-foreground"
                      : "text-muted-foreground",
                  )}
                >
                  {when.main}
                  {when.sub ? ` · ${when.sub}` : ""}
                </span>
                {showBranch ? (
                  <span className="text-xs text-muted-foreground">
                    {branchNames[visitor.branch_id] ?? "Unknown branch"}
                  </span>
                ) : null}
              </div>

              <VisitorLogsCell
                visitor={visitor}
                log={messageLogs[visitor.id]}
                today={today}
                canOpenMessages={canOpenMessages}
              />

              <VisitorRowActions
                visitor={visitor}
                today={today}
                // The visitor's own plan stays on offer even once it is retired.
                plans={plans
                  .filter(
                    (plan) =>
                      plan.is_active || plan.id === visitor.interested_plan_id,
                  )
                  .map(({ id, name }) => ({ id, name }))}
                canDelete={canDelete}
                canMessage={canMessage}
                canMarkArrived={canMarkArrived}
                canOpenMember={canOpenMember}
                canRegister={canRegister}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

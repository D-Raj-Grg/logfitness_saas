import { createClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/types/database'

/** The API returns at most this many rows per request, whatever is asked for. */
const REPORT_PAGE = 1000

/** One row per branch in scope, plus a totals row where branch_id is null. */
export async function orgSnapshot(branchIds?: string[] | null) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('org_snapshot', {
    p_branch_ids: branchIds ?? undefined,
  })

  if (error) throw error
  return data ?? []
}

export type ReportPeriod = 'day' | 'week' | 'month'

/**
 * Gross, refunds, reversals and net, by period, branch and method.
 *
 * refunds_paisa and reversals_paisa are kept apart: a refund means cash left
 * the drawer, a reversal means a note that was rung up never arrived. Both
 * reduce net_paisa, but a branch with a problem has a different problem in
 * each case.
 */
export async function revenueReport(args: {
  branchIds?: string[] | null
  from?: string
  to?: string
  groupBy?: ReportPeriod
}) {
  const supabase = await createClient()
  const rows: Database['public']['Functions']['revenue_report']['Returns'] = []

  // Read in pages: by day, every branch and method is its own row, so a few
  // months of a busy chain passes the API's per-request cap and the oldest
  // days -- last in this order -- would silently drop off the totals.
  for (let start = 0; ; start += REPORT_PAGE) {
    const { data, error } = await supabase
      .rpc('revenue_report', {
        p_branch_ids: args.branchIds ?? undefined,
        p_from: args.from ?? undefined,
        p_to: args.to ?? undefined,
        p_group_by: args.groupBy ?? 'day',
      })
      // The function's own order (newest period first, then branch name and
      // method), plus branch_id so two branches with one name cannot swap
      // places between pages.
      .order('period', { ascending: false })
      .order('branch_name')
      .order('branch_id')
      .order('method')
      .range(start, start + REPORT_PAGE - 1)

    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < REPORT_PAGE) return rows
  }
}

/**
 * New, renewed, expired and churned members, by period and branch. Reads the
 * append-only membership history, which is what makes a first sale and a
 * renewal tellable apart.
 */
export async function membershipMovement(args: {
  branchIds?: string[] | null
  from?: string
  to?: string
  groupBy?: ReportPeriod
}) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('membership_movement', {
    p_branch_ids: args.branchIds ?? undefined,
    p_from: args.from ?? undefined,
    p_to: args.to ?? undefined,
    p_group_by: args.groupBy ?? 'month',
  })

  if (error) throw error
  return data ?? []
}

/**
 * Check-ins by period and branch. distinct_members is the honest number: one
 * member who trains six times is six check_ins but one person still using
 * the gym, and distinct_members is what tells you whether the branch is
 * growing.
 */
export async function attendanceTrend(args: {
  branchIds?: string[] | null
  from?: string
  to?: string
  groupBy?: ReportPeriod
}) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('attendance_trend', {
    p_branch_ids: args.branchIds ?? undefined,
    p_from: args.from ?? undefined,
    p_to: args.to ?? undefined,
    p_group_by: args.groupBy ?? 'day',
  })

  if (error) throw error
  return data ?? []
}

/**
 * Active memberships and billed revenue by plan and branch. share_pct is
 * each row's share of ALL active memberships in scope (every branch
 * branchIds allows, summed together), not a share confined to that row's
 * own branch -- pass a single branch id to get that branch's own mix.
 */
export async function planMix(branchIds?: string[] | null) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('plan_mix', {
    p_branch_ids: branchIds ?? undefined,
  })

  if (error) throw error
  return data ?? []
}

/**
 * Money given away over a date range, by branch and discount reason.
 *
 * Reads invoices rather than memberships, so a sale re-priced after the fact
 * through adjust_membership_discount is counted as it was finally billed. The
 * drawer sheet calls this with from = to = the day on screen.
 */
export async function discountReport(
  args: { branchIds?: string[] | null; from?: string; to?: string } = {}
) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('discount_report', {
    p_branch_ids: args.branchIds ?? undefined,
    p_from: args.from ?? undefined,
    p_to: args.to ?? undefined,
  })

  if (error) throw error
  return data ?? []
}

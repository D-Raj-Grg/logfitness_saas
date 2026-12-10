import { createClient } from '@/lib/supabase/server'

type Person = { id: string; full_name: string; phone: string | null }

export type ReportsOverview = {
  today: string
  expiring: {
    count: number
    value_paisa: number
    rows: (Person & { end_date: string; plan_name: string; value_paisa: number })[]
  }
  lapsed: ReportsOverview['expiring']
  quiet: {
    count: number
    rows: (Person & { last_seen_on: string | null; days_absent: number; has_card: boolean })[]
  }
  /** Walk-ins from the last 30 days still marked new, members' phones excluded. */
  enquiries: { count: number; rows: (Person & { visited_on: string })[] }
  /** Joined in the last 12 weeks and coming less than once a week. */
  joiners: {
    total: number
    count: number
    rows: (Person & { joined_on: string; visits: number; days_in: number; has_card: boolean })[]
  }
  dues: { count: number; value_paisa: number }
  active_members: number
  month: { collected_paisa: number; previous_paisa: number }
  /** Twelve Monday-start weeks, oldest first; the last one is still running. */
  weekly_collections: { week: string; paisa: number }[]
  /** Up to six months, oldest first. */
  movement: { month: string; new_members: number; renewals: number; lost: number }[]
  /** Last 60 days of check-ins. dow: 0 = Sunday; hour 0-23, gym time. */
  heatmap: { dow: number; hour: number; visits: number }[]
  /** Walk-ins of the last 90 days by status: new, converted, lost, ... */
  walkins: Record<string, number>
}

export async function reportsOverview(branchIds?: string[] | null) {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('reports_overview', {
    p_branch_ids: branchIds ?? undefined,
  })
  if (error) throw error
  return data as unknown as ReportsOverview
}

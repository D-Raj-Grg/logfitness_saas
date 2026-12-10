import { createClient } from '@/lib/supabase/server'

export type DashboardToday = {
  today: string
  check_ins: number
  /** Same weekday, average of the last eight weeks, up to this time of day. */
  usual_by_now: number | null
  /** The same for the whole day. */
  usual_day: number | null
  /** hour 0-23, gym time. */
  hours: { hour: number; today: number; usual: number | null }[]
  /** Running net collected by day of month; null where the day has not happened or does not exist. */
  month: { day: number; this_paisa: number | null; last_paisa: number | null }[]
}

export async function dashboardToday(branchIds?: string[] | null) {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('dashboard_today', {
    p_branch_ids: branchIds ?? undefined,
  })
  if (error) throw error
  return data as unknown as DashboardToday
}

import { createClient } from '@/lib/supabase/server'

/** The API returns at most this many rows per request, whatever is asked for. */
const PAGE = 1000

/**
 * Every visit in a date range, as bare as the attendance report needs it.
 * attendance_trend() only counts per day, which cannot answer "what time of day"
 * or "how many different people over the whole period".
 *
 * Reads the table directly, so RLS bounds it; branchIds is the screen's filter.
 */
export async function visitsInPeriod(args: {
  branchIds: string[] | null
  from: string
  to: string
}) {
  const supabase = await createClient()
  const visits: { member_id: string; checked_in_at: string; attended_on: string }[] = []

  for (let start = 0; ; start += PAGE) {
    let request = supabase
      .from('attendance')
      .select('member_id, checked_in_at, attended_on')
      .gte('attended_on', args.from)
      .lte('attended_on', args.to)
    if (args.branchIds) request = request.in('branch_id', args.branchIds)

    const { data, error } = await request
      .order('checked_in_at')
      // A unique last key, or rows can repeat or go missing between pages.
      .order('id')
      .range(start, start + PAGE - 1)

    if (error) throw error
    visits.push(...data)
    if (data.length < PAGE) return visits
  }
}

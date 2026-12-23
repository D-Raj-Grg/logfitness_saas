import { cache } from 'react'

import { createClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/types/database'

type RpcRow = Database['public']['Functions']['lapsed_members']['Returns'][number]

type Nullable =
  | 'last_plan_name'
  | 'last_end_date'
  | 'days_since_end'
  | 'last_price_paisa'
  | 'last_seen_on'
  | 'left_on'
  | 'left_reason'

/**
 * The generated type cannot say a function's column may be null. These can:
 * somebody who never bought a plan has none of the plan columns, and a session
 * pack may have no end date.
 */
export type LapsedMember = Omit<RpcRow, Nullable> & {
  [K in Nullable]: RpcRow[K] | null
}

/** The most rows the API returns for one request. */
const CHUNK = 1000

/**
 * Every expired or left member, most recent end first. Read whole, because the
 * tiles count all of it; the screen shows one page of the result. Cached per
 * request, so the tiles and the table share one read.
 */
export const lapsedMembers = cache(async function lapsedMembers(
  branchIds: string[] | null
): Promise<LapsedMember[]> {
  const supabase = await createClient()
  const rows: LapsedMember[] = []

  for (;;) {
    const { data, error } = await supabase
      .rpc('lapsed_members', { p_branch_ids: branchIds ?? undefined })
      .order('last_end_date', { ascending: false, nullsFirst: false })
      .order('full_name')
      .order('member_id')
      .range(rows.length, rows.length + CHUNK - 1)

    if (error) throw error
    rows.push(...((data ?? []) as LapsedMember[]))
    if ((data ?? []).length < CHUNK) return rows
  }
})

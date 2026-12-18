import type { StaffRole } from '@/lib/roles'
import { createClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/types/database'

export type StaffRow = Database['public']['Tables']['staff']['Row']

/**
 * A PostgREST `or` filter on staff for the trainer pickers: anyone at one of
 * these levels, plus everyone whose role carries "My sessions". Managers and
 * owners hold that key to see everyone's sessions, so their built-in roles do
 * not count as trainers for it.
 */
export async function trainerFilter(levels: StaffRole[]): Promise<string> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('staff_role_permissions')
    .select('role_id, staff_roles!inner(base_role, is_system)')
    .eq('permission_key', 'trainer_sessions.view')

  if (error) throw error
  const roleIds = data
    .filter(
      ({ staff_roles: role }) =>
        !role.is_system || role.base_role === 'trainer' || role.base_role === 'front_desk'
    )
    .map((row) => row.role_id)

  const byLevel = `role.in.(${levels.join(',')})`
  return roleIds.length > 0 ? `${byLevel},role_id.in.(${roleIds.join(',')})` : byLevel
}

export async function listStaff() {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('staff')
    .select('id, full_name, email, phone, role, branch_ids, status, accepted_at, deleted_at')
    .order('role')
    .order('full_name')

  if (error) throw error
  return data
}

/**
 * One staff member for their own screen. RLS lets every staff role read every
 * staff row in the org, so the caller must still decide who may look: the page
 * checks role and branch overlap. auth_user_id is deliberately not selected --
 * nothing on the screen needs the account id.
 */
export async function getStaff(id: string) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('staff')
    .select(
      'id, full_name, email, phone, role, branch_ids, status, invited_at, accepted_at, created_at, deleted_at'
    )
    .eq('id', id)
    .maybeSingle()

  if (error) throw error
  return data
}

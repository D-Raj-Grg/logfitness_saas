import type { Database } from '@/lib/types/database'

export type StaffRole = Database['public']['Enums']['staff_role']

export type CurrentStaff = {
  staffId: string
  orgId: string
  orgName: string
  /** orgs.legal_name -- the registered name, null when it matches the trading name. */
  orgLegalName: string | null
  fullName: string
  email: string
  role: StaffRole
  branchIds: string[]
}

export const ROLE_LABELS: Record<StaffRole, string> = {
  owner: 'Owner',
  manager: 'Branch manager',
  front_desk: 'Front desk',
  trainer: 'Trainer',
}

export const isOwner = (staff: CurrentStaff) => staff.role === 'owner'

export const canManageStaff = (staff: CurrentStaff) =>
  staff.role === 'owner' || staff.role === 'manager'

export const canManageBranches = (staff: CurrentStaff) => staff.role === 'owner'

export const canViewReports = (staff: CurrentStaff) =>
  staff.role === 'owner' || staff.role === 'manager'

/**
 * Who may open /members and a member's record. Trainers work from the floor
 * and the check-in screen, and the nav has never offered them the roll -- so
 * nothing else may hand them a link into it either.
 */
export const canViewMembers = (staff: CurrentStaff) => staff.role !== 'trainer'

/** The gym SIM's inbox and call log (/phone): owner and managers, never the desk. */
export const canUsePhone = (staff: CurrentStaff) =>
  staff.role === 'owner' || staff.role === 'manager'

/**
 * Roles a staff member may hand out. Owners appoint anyone; managers staff
 * their own floor but cannot create peers or superiors. The RLS insert policy
 * enforces the owner half of this; the manager-to-manager case is policy we
 * apply above the database, so both the form and the Server Action read it
 * from here rather than restating it.
 */
export function assignableRoles(actorRole: StaffRole): StaffRole[] {
  return actorRole === 'owner'
    ? ['owner', 'manager', 'front_desk', 'trainer']
    : actorRole === 'manager'
      ? ['front_desk', 'trainer']
      : []
}

/**
 * Whether `actor` reaches a staff row that works at `branchIds`. Owners reach
 * everyone; a manager only staff whose branches are ALL branches the manager
 * covers -- the same rule as the "staff update permitted rows" RLS policy
 * (`branch_ids <@ jwt_branch_ids()`). Used where an action runs with the service
 * role and so cannot lean on RLS: resetting a colleague's password.
 *
 * Mirrored in supabase/functions/staff-password-reset/handler.ts.
 */
export function coversBranches(
  actor: Pick<CurrentStaff, 'role' | 'branchIds'>,
  branchIds: string[]
): boolean {
  return actor.role === 'owner' || branchIds.every((id) => actor.branchIds.includes(id))
}

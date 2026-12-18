import type { Permissions } from '@/lib/permissions'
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

// The can* helpers read the signed-in staff member's resolved permissions
// (getMyPermissions), not the base role: a custom role can narrow any of them.

export const canManageStaff = (perms: Permissions) => perms.includes('staff.view')

export const canManageBranches = (perms: Permissions) => perms.includes('branches.manage')

export const canViewReports = (perms: Permissions) => perms.includes('reports.view')

/**
 * Who may open /members and a member's record. Trainers work from the floor
 * and the check-in screen, and members.view is outside their ceiling -- so
 * nothing else may hand them a link into the roll either.
 */
export const canViewMembers = (perms: Permissions) => perms.includes('members.view')

/** The gym SIM's inbox and call log (/phone): phone.view, owner and managers at most. */
export const canUsePhone = (perms: Permissions) => perms.includes('phone.view')

/** Custom roles have no base role to show, only the level their permissions add up to. */
export const LEVEL_LABELS: Record<StaffRole, string> = {
  owner: 'Owner',
  manager: 'Manager level',
  front_desk: 'Front desk level',
  trainer: 'Trainer level',
}

/**
 * Levels whose roles this person may edit: strictly below their own. Mirrors
 * public.can_manage_role(), which is what enforces it.
 */
export function manageableLevels(actorRole: StaffRole): StaffRole[] {
  return actorRole === 'owner'
    ? ['manager', 'front_desk', 'trainer']
    : actorRole === 'manager'
      ? ['front_desk', 'trainer']
      : []
}

/**
 * The lowest level that may carry every one of these permissions, or null when
 * one is for owners only. Mirrors public.staff_role_level(), which decides.
 */
export function levelFor(permissions: { allowed_roles: StaffRole[] }[]): StaffRole | null {
  return (
    (['trainer', 'front_desk', 'manager'] as const).find((level) =>
      permissions.every((p) => p.allowed_roles.includes(level))
    ) ?? null
  )
}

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

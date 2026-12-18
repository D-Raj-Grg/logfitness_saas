import type { StaffListRow } from '@/components/staff/staff-table'
import type { PermissionDef, TeamRole } from '@/components/staff/role-types'
import { TeamManager } from '@/components/staff/team-manager'
import { requirePermission } from '@/lib/auth'
import { listBranches } from '@/lib/db/branches'
import { listStaff } from '@/lib/db/staff'
import { getMyPermissions } from '@/lib/permissions'
import { createClient } from '@/lib/supabase/server'

export default async function StaffPage() {
  const actor = await requirePermission('staff.view')
  const supabase = await createClient()

  const [rows, branches, perms, rolesRes, catalogueRes, rolePermsRes, roleIdsRes] =
    await Promise.all([
      listStaff(),
      listBranches(),
      getMyPermissions(),
      supabase
        .from('staff_roles')
        .select('id, name, description, color, base_role, is_system')
        .eq('org_id', actor.orgId)
        .order('name'),
      supabase
        .from('permissions')
        .select('key, grp, label, sort, allowed_roles')
        .order('sort'),
      supabase.from('staff_role_permissions').select('role_id, permission_key'),
      // listStaff predates roles; role_id comes from here rather than widening
      // a shared query.
      supabase.from('staff').select('id, role_id, status').eq('org_id', actor.orgId),
    ])

  if (rolesRes.error) throw rolesRes.error
  if (catalogueRes.error) throw catalogueRes.error
  if (rolePermsRes.error) throw rolePermsRes.error
  if (roleIdsRes.error) throw roleIdsRes.error

  const permsByRole = new Map<string, string[]>()
  for (const rp of rolePermsRes.data) {
    const list = permsByRole.get(rp.role_id) ?? []
    list.push(rp.permission_key)
    permsByRole.set(rp.role_id, list)
  }

  // Built-in role per access level: where someone with no role_id actually sits.
  const systemByBase = new Map(
    rolesRes.data.filter((role) => role.is_system).map((role) => [role.base_role, role.id])
  )
  const roleIdByStaff = new Map(roleIdsRes.data.map((row) => [row.id, row.role_id]))

  const staffRows: StaffListRow[] = (rows as Omit<StaffListRow, 'role_id'>[]).map((row) => ({
    ...row,
    role_id: roleIdByStaff.get(row.id) ?? systemByBase.get(row.role) ?? null,
  }))
  // Invitations wait for someone to act on them, so they come first. The sort
  // is stable: listStaff's order holds within each half.
  staffRows.sort((a, b) => Number(b.status === 'invited') - Number(a.status === 'invited'))

  const countByRole = new Map<string, number>()
  for (const row of staffRows) {
    if (row.status !== 'active' || !row.role_id) continue
    countByRole.set(row.role_id, (countByRole.get(row.role_id) ?? 0) + 1)
  }

  // Everyone whose staff row points at the role -- active, invited or
  // inactive. Deleting the role moves all of them, so its warning counts all.
  const holdersByRole = new Map<string, number>()
  for (const row of roleIdsRes.data) {
    if (!row.role_id) continue
    holdersByRole.set(row.role_id, (holdersByRole.get(row.role_id) ?? 0) + 1)
  }

  // Built-in roles in rank order, then custom roles by name.
  const rank = { owner: 0, manager: 1, front_desk: 2, trainer: 3 } as const
  const roles: TeamRole[] = rolesRes.data
    .map((role) => ({
      ...role,
      permissions: permsByRole.get(role.id) ?? [],
      userCount: countByRole.get(role.id) ?? 0,
      holderCount: holdersByRole.get(role.id) ?? 0,
    }))
    .sort((a, b) =>
      a.is_system !== b.is_system
        ? a.is_system
          ? -1
          : 1
        : a.is_system
          ? rank[a.base_role] - rank[b.base_role]
          : a.name.localeCompare(b.name)
    )

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Users &amp; Roles</h1>
        <p className="text-sm text-muted-foreground">
          Manage staff, roles and permissions.
        </p>
      </div>

      <TeamManager
        roles={roles}
        permissions={catalogueRes.data as PermissionDef[]}
        rows={staffRows}
        branches={branches}
        currentStaffId={actor.staffId}
        orgName={actor.orgName}
        myPermissions={perms}
        actorRole={actor.role}
        actorBranchIds={actor.branchIds}
        canEditStaff={perms.includes('staff.edit')}
        canManageRoles={perms.includes('roles.manage')}
      />
    </div>
  )
}

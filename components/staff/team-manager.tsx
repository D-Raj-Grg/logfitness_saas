'use client'

import { PlusIcon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { deleteRole } from '@/app/(app)/staff/actions'
import { InviteStaffForm } from '@/components/staff/invite-staff-form'
import { RoleEditorSheet } from '@/components/staff/role-editor-sheet'
import type { PermissionDef, RoleChoice, TeamRole } from '@/components/staff/role-types'
import { RolesTab } from '@/components/staff/roles-tab'
import { StaffTable, type StaffListRow } from '@/components/staff/staff-table'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { assignableRoles, type StaffRole } from '@/lib/roles'

type Branch = { id: string; name: string }

/**
 * Users & Roles: the staff list and the roles it hands out, side by side.
 * Anyone with staff.view sees both; staff.edit unlocks the staff controls and
 * roles.manage (owners) the role editor. Without roles.manage the Roles tab is
 * read-only -- the editor still opens, to show what a role reaches.
 */
export function TeamManager({
  roles,
  permissions,
  rows,
  branches,
  currentStaffId,
  actorRole,
  actorBranchIds,
  canEditStaff,
  canManageRoles,
}: {
  roles: TeamRole[]
  permissions: PermissionDef[]
  rows: StaffListRow[]
  branches: Branch[]
  currentStaffId: string
  actorRole: StaffRole
  actorBranchIds: string[]
  canEditStaff: boolean
  canManageRoles: boolean
}) {
  const [tab, setTab] = useState<string>(canManageRoles ? 'roles' : 'staff')
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<TeamRole | null>(null)
  const [pending, startTransition] = useTransition()

  const systemRoles = roles.filter((role) => role.is_system)
  const customRoles = roles.filter((role) => !role.is_system)

  // What this actor may hand out: every role, built-in or custom, whose base
  // role sits inside their ceiling. The actions re-check it.
  const ceiling = assignableRoles(actorRole)
  const allRoles: RoleChoice[] = roles.map(({ id, name, color, base_role, is_system }) => ({
    id,
    name,
    color,
    base_role,
    is_system,
  }))
  const assignable = allRoles.filter((role) => ceiling.includes(role.base_role))

  function openEditor(role: TeamRole | null) {
    setEditing(role)
    setEditorOpen(true)
  }

  function remove(role: TeamRole) {
    startTransition(async () => {
      const result = await deleteRole(role.id)
      if ('error' in result) toast.error(result.error)
      else toast.success(`${role.name} deleted.`)
    })
  }

  return (
    <>
      <Tabs value={tab} onValueChange={(value) => setTab(String(value))}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList>
            <TabsTrigger value="roles">Roles</TabsTrigger>
            <TabsTrigger value="staff">Staff</TabsTrigger>
          </TabsList>
          {tab === 'roles' && canManageRoles ? (
            <Button size="sm" onClick={() => openEditor(null)}>
              <PlusIcon data-icon="inline-start" />
              Add role
            </Button>
          ) : null}
        </div>

        <TabsContent value="roles" className="pt-2">
          <RolesTab
            systemRoles={systemRoles}
            customRoles={customRoles}
            canManage={canManageRoles}
            pending={pending}
            onOpen={openEditor}
            onDelete={remove}
          />
        </TabsContent>

        <TabsContent value="staff" className="flex flex-col gap-6 pt-2">
          {canEditStaff ? (
            <InviteStaffForm roles={assignable} branches={branches} />
          ) : null}
          <StaffTable
            rows={rows}
            roles={allRoles}
            assignable={assignable}
            branchNames={Object.fromEntries(branches.map((b) => [b.id, b.name]))}
            branches={branches}
            currentStaffId={currentStaffId}
            actorRole={actorRole}
            actorBranchIds={actorBranchIds}
            canEdit={canEditStaff}
          />
        </TabsContent>
      </Tabs>

      <RoleEditorSheet
        open={editorOpen}
        onOpenChange={setEditorOpen}
        role={editing}
        permissions={permissions}
        readOnly={!canManageRoles}
      />
    </>
  )
}

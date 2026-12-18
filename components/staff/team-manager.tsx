'use client'

import { ArrowLeftIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useState, useTransition } from 'react'
import { toast } from 'sonner'

import { deleteRole } from '@/app/(app)/staff/actions'
import { AddStaffSheet } from '@/components/staff/add-staff-sheet'
import { RoleEditorSheet } from '@/components/staff/role-editor-sheet'
import type { PermissionDef, RoleChoice, TeamRole } from '@/components/staff/role-types'
import { RolesTab } from '@/components/staff/roles-tab'
import { StaffTable, type StaffListRow } from '@/components/staff/staff-table'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { assignableRoles, manageableLevels, type StaffRole } from '@/lib/roles'

type Branch = { id: string; name: string }

/**
 * Users & Roles: the staff list and the roles it hands out, side by side.
 * Anyone with staff.view sees both; staff.edit unlocks the staff controls and
 * roles.manage the role editor, for roles below your own. Any other role still
 * opens, read-only, to show what it reaches.
 */
export function TeamManager({
  roles,
  permissions,
  rows,
  branches,
  currentStaffId,
  orgName,
  myPermissions,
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
  orgName: string
  myPermissions: readonly string[]
  actorRole: StaffRole
  actorBranchIds: string[]
  canEditStaff: boolean
  canManageRoles: boolean
}) {
  const [tab, setTab] = useState<string>('staff')
  const [adding, setAdding] = useState(false)
  const [showTrash, setShowTrash] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<TeamRole | null>(null)
  const [pending, startTransition] = useTransition()

  const teamRows = rows.filter((row) => !row.deleted_at)
  const trashRows = rows.filter((row) => row.deleted_at)
  // Leave the trash view once it empties (the last one restored or deleted).
  const inTrash = showTrash && trashRows.length > 0

  const systemRoles = roles.filter((role) => role.is_system)
  const customRoles = roles.filter((role) => !role.is_system)

  // What this actor may hand out: every role, built-in or custom, whose
  // access level sits inside their ceiling. The actions re-check it.
  const ceiling = assignableRoles(actorRole)
  const allRoles: RoleChoice[] = roles.map(({ id, name, color, base_role, is_system }) => ({
    id,
    name,
    color,
    base_role,
    is_system,
  }))
  const assignable = allRoles.filter((role) => ceiling.includes(role.base_role))

  const levels = manageableLevels(actorRole)
  const canManage = (role: TeamRole) => canManageRoles && levels.includes(role.base_role)
  // A manager can only place people at branches they work at themselves.
  const myBranches =
    actorRole === 'owner' ? branches : branches.filter((b) => actorBranchIds.includes(b.id))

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
            <TabsTrigger value="staff">Staff</TabsTrigger>
            <TabsTrigger value="roles">Roles</TabsTrigger>
          </TabsList>
          {tab === 'staff' ? (
            <div className="flex items-center gap-2">
              {inTrash ? (
                <Button size="sm" variant="outline" onClick={() => setShowTrash(false)}>
                  <ArrowLeftIcon data-icon="inline-start" />
                  Back to team
                </Button>
              ) : trashRows.length > 0 ? (
                <Button size="sm" variant="ghost" onClick={() => setShowTrash(true)}>
                  <Trash2Icon data-icon="inline-start" />
                  Trash ({trashRows.length})
                </Button>
              ) : null}
              {canEditStaff && !inTrash ? (
                <Button size="sm" onClick={() => setAdding(true)}>
                  <PlusIcon data-icon="inline-start" />
                  Add staff
                </Button>
              ) : null}
            </div>
          ) : null}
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
            canManageAny={canManageRoles}
            canManage={canManage}
            pending={pending}
            onOpen={openEditor}
            onDelete={remove}
          />
        </TabsContent>

        <TabsContent value="staff" className="flex flex-col gap-6 pt-2">
          {inTrash ? (
            <p className="text-sm text-muted-foreground">
              People in the trash cannot sign in and do not show anywhere else. Their
              payments, check-ins and sessions are kept.
            </p>
          ) : null}
          <StaffTable
            key={inTrash ? 'trash' : 'team'}
            rows={inTrash ? trashRows : teamRows}
            trash={inTrash}
            roles={allRoles}
            assignable={assignable}
            branchNames={Object.fromEntries(branches.map((b) => [b.id, b.name]))}
            branches={branches}
            currentStaffId={currentStaffId}
            orgName={orgName}
            actorRole={actorRole}
            actorBranchIds={actorBranchIds}
            canEdit={canEditStaff}
          />
        </TabsContent>
      </Tabs>

      <AddStaffSheet
        open={adding}
        onOpenChange={setAdding}
        roles={assignable}
        branches={myBranches}
      />

      <RoleEditorSheet
        open={editorOpen}
        onOpenChange={setEditorOpen}
        role={editing}
        roles={roles}
        permissions={permissions}
        actorRole={actorRole}
        myPermissions={myPermissions}
        readOnly={editing ? !canManage(editing) : !canManageRoles}
      />
    </>
  )
}

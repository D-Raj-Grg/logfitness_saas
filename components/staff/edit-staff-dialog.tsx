'use client'

import { useActionState, useEffect, useState } from 'react'
import { toast } from 'sonner'

import { updateStaffAssignment, type StaffFormState } from '@/app/(app)/staff/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import type { RoleChoice } from '@/components/staff/role-types'
import { RoleSelect, branchHint } from '@/components/staff/role-select'
import type { StaffRole } from '@/lib/roles'
import type { StaffListRow } from '@/components/staff/staff-table'

type Branch = { id: string; name: string }

function EditStaffForm({
  row,
  roles,
  branches,
  onSaved,
}: {
  row: StaffListRow
  roles: RoleChoice[]
  branches: Branch[]
  onSaved: () => void
}) {
  const [state, formAction, pending] = useActionState<StaffFormState, FormData>(
    // Toasted here: an edit can take this row, and the form with it, off the list.
    async (prev, formData) => {
      const result = await updateStaffAssignment(prev, formData)
      if (result.success) toast.success(result.success)
      return result
    },
    {}
  )
  // Their current role; a row with no role_id sits on the built-in one.
  const [picked, setPicked] = useState<RoleChoice | null>(
    () =>
      roles.find((r) => r.id === row.role_id) ??
      roles.find((r) => r.is_system && r.base_role === row.role) ??
      null
  )
  const [selected, setSelected] = useState<string[]>(row.branch_ids)

  // Branch rules follow the base role, whichever role sits on it.
  const role: StaffRole = picked?.base_role ?? row.role
  const singleBranch = role === 'front_desk' || role === 'trainer'

  useEffect(() => {
    if (state.success) onSaved()
  }, [state, onSaved])

  function toggleBranch(branchId: string, checked: boolean) {
    setSelected((current) => {
      if (!checked) return current.filter((id) => id !== branchId)
      // Front desk and trainers hold exactly one branch, so a second choice
      // replaces the first instead of stacking. The database enforces this too.
      return singleBranch ? [branchId] : [...current, branchId]
    })
  }

  function changeRole(next: RoleChoice) {
    setPicked(next)
    const value = next.base_role
    // Owners are org-wide, and a role switch can invalidate the current picks.
    setSelected((current) =>
      value === 'owner' ? [] : current.slice(0, value === 'manager' ? current.length : 1)
    )
  }

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="staffId" value={row.id} />

      <AuthFormMessage error={state.error} />

      <div className="flex flex-col gap-2">
        <Label htmlFor={`role-${row.id}`}>Role</Label>
        <RoleSelect id={`role-${row.id}`} roles={roles} value={picked} onChange={changeRole} />
        <FieldError messages={state.fieldErrors?.roleId ?? state.fieldErrors?.role} />
      </div>

      {role !== 'owner' ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">Branches</legend>
          <p className="text-sm text-muted-foreground">{branchHint(role)}</p>
          <div className="flex flex-col gap-2">
            {branches.map((branch) => (
              <label key={branch.id} className="flex items-center gap-2 text-sm">
                <Checkbox
                  checked={selected.includes(branch.id)}
                  onCheckedChange={(checked) => toggleBranch(branch.id, checked)}
                />
                {branch.name}
              </label>
            ))}
          </div>
          {selected.map((id) => (
            <input key={id} type="hidden" name="branchIds" value={id} />
          ))}
          <FieldError messages={state.fieldErrors?.branchIds} />
        </fieldset>
      ) : null}

      <p className="text-sm text-muted-foreground">
        Permissions follow the role on their next page load. A change of base
        role takes full effect the next time they sign in.
      </p>

      <div>
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving...' : 'Save changes'}
        </Button>
      </div>
    </form>
  )
}

export function EditStaffDialog({
  row,
  roles,
  actorRole,
  actorBranchIds,
  branches,
}: {
  row: StaffListRow
  /** Roles this actor may hand out, already filtered by assignableRoles. */
  roles: RoleChoice[]
  actorRole: StaffRole
  actorBranchIds: string[]
  branches: Branch[]
}) {
  const [open, setOpen] = useState(false)

  // A manager can only ever hand out branches they work at themselves.
  const assignableBranches =
    actorRole === 'owner' ? branches : branches.filter((b) => actorBranchIds.includes(b.id))

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" size="sm" />}>Edit</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit {row.full_name}</DialogTitle>
          <DialogDescription>
            Change their role and which branches they work at.
          </DialogDescription>
        </DialogHeader>
        {/* Keyed so a reopened dialog starts from the row, not stale state. */}
        {open ? (
          <EditStaffForm
            key={row.id}
            row={row}
            roles={roles}
            branches={assignableBranches}
            onSaved={() => setOpen(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

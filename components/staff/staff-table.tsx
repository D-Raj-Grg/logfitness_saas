'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useActionState } from 'react'
import { toast } from 'sonner'

import { setStaffStatus, type StaffFormState } from '@/app/(app)/staff/actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { EditStaffDialog } from '@/components/staff/edit-staff-dialog'
import { ResetPasswordDialog } from '@/components/staff/reset-password-dialog'
import { MoveToTrashButton, TrashRowActions } from '@/components/staff/staff-trash-actions'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { RoleChip } from '@/components/staff/role-chip'
import type { RoleChoice } from '@/components/staff/role-types'
import { ROLE_LABELS, assignableRoles, type StaffRole } from '@/lib/roles'

export type StaffListRow = {
  id: string
  full_name: string
  email: string
  phone: string | null
  role: StaffRole
  /** The role they hold (built-in or custom); `role` is its access level. */
  role_id: string | null
  branch_ids: string[]
  status: 'invited' | 'active' | 'inactive'
  accepted_at: string | null
  /** Set when they are in the trash. */
  deleted_at: string | null
}

export const STATUS_LABELS: Record<StaffListRow['status'], string> = {
  invited: 'Invited',
  active: 'Active',
  inactive: 'Deactivated',
}

export function StatusToggle({ row }: { row: StaffListRow }) {
  const [state, formAction, pending] = useActionState<StaffFormState, FormData>(
    async (prev, formData) => {
      const result = await setStaffStatus(prev, formData)
      if (result.success) {
        const on = formData.get('status') === 'active'
        toast.success(`${row.full_name} ${on ? 'reactivated' : 'deactivated'}.`)
      }
      return result
    },
    {}
  )

  const nextStatus = row.status === 'inactive' ? 'active' : 'inactive'

  return (
    <form action={formAction} className="flex items-center justify-end gap-2">
      <input type="hidden" name="staffId" value={row.id} />
      <input type="hidden" name="status" value={nextStatus} />
      {state.error ? (
        <span className="text-xs text-destructive">{state.error}</span>
      ) : null}
      <Button type="submit" variant="ghost" size="sm" disabled={pending}>
        {row.status === 'inactive' ? 'Reactivate' : 'Deactivate'}
      </Button>
    </form>
  )
}

/**
 * The invitation as text, for WhatsApp or SMS: the gym may have no email set
 * up, and then nothing else tells the person where to sign up.
 */
function CopyInviteButton({ row, orgName }: { row: StaffListRow; orgName: string }) {
  async function copy() {
    const text = `Hi ${row.full_name}, you have been added to the ${orgName} team. Sign up at ${window.location.origin}/signup using this email: ${row.email}`
    try {
      await navigator.clipboard.writeText(text)
      toast.success('Invite copied. Paste it into a message to them.')
    } catch {
      toast.error('Could not copy the invite.')
    }
  }

  return (
    <Button type="button" variant="ghost" size="sm" onClick={copy}>
      Copy invite
    </Button>
  )
}

/** Clicks that belong to a button, link or open dialog must not also open the row. */
function isInteractiveTarget(target: EventTarget | null) {
  return target instanceof Element && target.closest('button, a, input, [role="dialog"]') !== null
}

export function StaffTable({
  rows,
  roles,
  assignable,
  branchNames,
  branches,
  currentStaffId,
  orgName,
  actorRole,
  actorBranchIds,
  canEdit,
  trash = false,
}: {
  rows: StaffListRow[]
  /** Every role in the gym, to name and colour each row's role. */
  roles: RoleChoice[]
  /** Roles this actor may hand out. */
  assignable: RoleChoice[]
  branchNames: Record<string, string>
  branches: { id: string; name: string }[]
  currentStaffId: string
  orgName: string
  actorRole: StaffRole
  actorBranchIds: string[]
  /** staff.edit: without it the table is a read-only roll. */
  canEdit: boolean
  /** The trash: restore, or delete for good (owners). */
  trash?: boolean
}) {
  const router = useRouter()
  const roleById = new Map(roles.map((role) => [role.id, role]))

  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
        {trash ? 'The trash is empty.' : 'No staff yet.'}
      </p>
    )
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead>Role</TableHead>
          <TableHead>Branches</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow
            key={row.id}
            className="cursor-pointer"
            onClick={(event) => {
              // Dialogs and select menus are portaled out of the row but their
              // events still bubble through it; only clicks physically inside
              // the row may open the page.
              if (!event.currentTarget.contains(event.target as Node)) return
              if (isInteractiveTarget(event.target)) return
              router.push(`/staff/${row.id}`)
            }}
          >
            <TableCell>
              <Link
                href={`/staff/${row.id}`}
                className="block font-medium underline-offset-4 hover:underline"
              >
                {row.full_name}
              </Link>
              <span className="block text-xs text-muted-foreground">{row.email}</span>
            </TableCell>
            <TableCell>
              {(() => {
                const held = row.role_id ? roleById.get(row.role_id) : undefined
                return held ? (
                  <RoleChip name={held.name} color={held.color} />
                ) : (
                  <span className="text-sm">{ROLE_LABELS[row.role]}</span>
                )
              })()}
            </TableCell>
            <TableCell className="text-sm text-muted-foreground">
              {row.role === 'owner'
                ? 'All branches'
                : row.branch_ids
                    .map((id) => branchNames[id] ?? 'Unknown')
                    .join(', ') || '--'}
            </TableCell>
            <TableCell>
              <Badge
                variant={
                  row.status === 'active'
                    ? 'default'
                    : row.status === 'invited'
                      ? 'outline'
                      : 'secondary'
                }
              >
                {row.deleted_at ? 'In trash' : STATUS_LABELS[row.status]}
              </Badge>
            </TableCell>
            <TableCell className="text-right">
              {trash ? (
                canEdit && assignableRoles(actorRole).includes(row.role) ? (
                  <TrashRowActions row={row} canDeleteForever={actorRole === 'owner'} />
                ) : null
              ) : row.id === currentStaffId ? (
                <span className="text-xs text-muted-foreground">You</span>
              ) : !canEdit ? null : (
                <div className="flex justify-end gap-2">
                  {/* Only offer editing rows this actor is actually allowed
                      to reassign -- assignableRoles is the same ceiling the
                      action enforces, so a disabled path is never shown. */}
                  {assignableRoles(actorRole).includes(row.role) ? (
                    <>
                      {row.status === 'invited' ? (
                        <CopyInviteButton row={row} orgName={orgName} />
                      ) : null}
                      <EditStaffDialog
                        row={row}
                        roles={assignable}
                        actorRole={actorRole}
                        actorBranchIds={actorBranchIds}
                        branches={branches}
                      />
                      <ResetPasswordDialog row={row} />
                    </>
                  ) : null}
                  <StatusToggle row={row} />
                  {assignableRoles(actorRole).includes(row.role) ? (
                    <MoveToTrashButton row={row} />
                  ) : null}
                </div>
              )}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  )
}

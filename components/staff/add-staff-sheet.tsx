'use client'

import { startTransition, useActionState, useState, type ChangeEvent } from 'react'
import { toast } from 'sonner'

import { inviteStaff, type StaffFormState } from '@/app/(app)/staff/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { RoleSelect, branchHint } from '@/components/staff/role-select'
import type { RoleChoice } from '@/components/staff/role-types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import type { StaffRole } from '@/lib/roles'

type Branch = { id: string; name: string }

type Props = {
  /** Roles this actor may hand out, already filtered by assignableRoles. */
  roles: RoleChoice[]
  /** Branches this actor may place people at. */
  branches: Branch[]
}

/** Add a colleague from a side panel, so the staff list stays the page. */
export function AddStaffSheet({
  open,
  onOpenChange,
  ...props
}: Props & { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto data-[side=right]:sm:max-w-md">
        <SheetHeader className="pr-14">
          <SheetTitle>Add staff</SheetTitle>
          <SheetDescription>Give them a login now, or invite them to sign up.</SheetDescription>
        </SheetHeader>
        {/* Mounted per opening, so a reopened panel starts clean. */}
        {open ? <AddStaffForm {...props} onDone={() => onOpenChange(false)} /> : null}
      </SheetContent>
    </Sheet>
  )
}

const EMPTY = { fullName: '', email: '', phone: '', password: '', confirm: '' }

function AddStaffForm({ roles, branches, onDone }: Props & { onDone: () => void }) {
  const [activate, setActivate] = useState(true)
  const [values, setValues] = useState(EMPTY)
  const [state, formAction, pending] = useActionState<StaffFormState, FormData>(
    async (prev, formData) => {
      const result = await inviteStaff(prev, formData)
      if (result.success && result.sticky) {
        // Something to read or act on: the panel stays, ready for the next person.
        setValues(EMPTY)
      } else if (result.success) {
        toast.success(result.success)
        onDone()
      }
      return result
    },
    {}
  )
  const field = (name: keyof typeof EMPTY) => ({
    id: name,
    name,
    value: values[name],
    onChange: (event: ChangeEvent<HTMLInputElement>) =>
      setValues((current) => ({ ...current, [name]: event.target.value })),
  })
  const [picked, setPicked] = useState<RoleChoice | null>(
    () =>
      roles.find((r) => r.is_system && r.base_role === 'front_desk') ?? roles[0] ?? null
  )
  // A gym with one branch has nothing to choose.
  const onlyBranch = branches.length === 1 ? [branches[0].id] : []
  const [selected, setSelected] = useState<string[]>(onlyBranch)

  // Branch rules follow the role's access level.
  const role: StaffRole = picked?.base_role ?? 'front_desk'
  const singleBranch = role === 'front_desk' || role === 'trainer'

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
      value === 'owner'
        ? []
        : current.length === 0
          ? onlyBranch
          : current.slice(0, value === 'manager' ? current.length : 1)
    )
  }

  return (
    // onSubmit, not action: a form action resets the inputs when it returns,
    // and a refused form should not have to be typed again.
    <form
      onSubmit={(event) => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        startTransition(() => formAction(data))
      }}
      className="flex flex-1 flex-col gap-5 px-6"
    >
      <AuthFormMessage notice={state.sticky ? state.success : undefined} error={state.error} />

      <div className="flex flex-col gap-2">
        <Label htmlFor="fullName">Name</Label>
        <Input {...field('fullName')} required />
        <FieldError messages={state.fieldErrors?.fullName} />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="email">Email</Label>
        <Input {...field('email')} type="email" required />
        <FieldError messages={state.fieldErrors?.email} />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="phone">Phone (optional)</Label>
        <Input {...field('phone')} inputMode="tel" />
        <FieldError messages={state.fieldErrors?.phone} />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="role">Role</Label>
        <RoleSelect id="role" roles={roles} value={picked} onChange={changeRole} />
        <FieldError messages={state.fieldErrors?.roleId ?? state.fieldErrors?.role} />
      </div>

      {role !== 'owner' ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="text-sm font-medium">Branches</legend>
          <p className="text-sm text-muted-foreground">{branchHint(role)}</p>
          {branches.map((branch) => (
            <label key={branch.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                checked={selected.includes(branch.id)}
                onCheckedChange={(checked) => toggleBranch(branch.id, checked)}
              />
              {branch.name}
            </label>
          ))}
          {selected.map((id) => (
            <input key={id} type="hidden" name="branchIds" value={id} />
          ))}
          <FieldError messages={state.fieldErrors?.branchIds} />
        </fieldset>
      ) : null}

      <div className="flex flex-col gap-4 rounded-2xl border p-4">
        <input type="hidden" name="mode" value={activate ? 'activate' : 'invite'} />
        <label className="flex cursor-pointer items-start gap-3 text-sm">
          <Checkbox checked={activate} onCheckedChange={setActivate} className="mt-0.5" />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">Activate now</span>
            <span className="text-muted-foreground">
              {activate
                ? 'Set a password and share it with them. They can sign in straight away.'
                : 'They stay Invited until they sign up with this email, or you activate them.'}
            </span>
          </span>
        </label>

        {activate ? (
          <>
            <div className="flex flex-col gap-2">
              <Label htmlFor="password">Password</Label>
              <Input
                {...field('password')}
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
              />
              <FieldError messages={state.fieldErrors?.password} />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="confirm">Confirm password</Label>
              <Input
                {...field('confirm')}
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
              />
              <FieldError messages={state.fieldErrors?.confirm} />
            </div>
          </>
        ) : null}
      </div>

      <SheetFooter className="sticky bottom-0 -mx-6 mt-auto flex-row gap-2 border-t bg-popover px-6 py-4">
        <Button type="submit" className="flex-1" disabled={pending}>
          {pending ? 'Adding...' : activate ? 'Add and activate' : 'Add and invite'}
        </Button>
        <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
          {state.sticky ? 'Close' : 'Cancel'}
        </Button>
      </SheetFooter>
    </form>
  )
}

'use client'

import { startTransition, useActionState, useState, type ChangeEvent } from 'react'
import { toast } from 'sonner'

import { inviteStaff, type StaffFormState } from '@/app/(app)/staff/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { RoleChoice } from '@/components/staff/role-types'
import { RoleSelect, branchHint } from '@/components/staff/role-select'
import type { StaffRole } from '@/lib/roles'

type Branch = { id: string; name: string }

const EMPTY = { fullName: '', email: '', phone: '', password: '', confirm: '' }

const MODES = [
  {
    value: 'activate',
    label: 'Activate now',
    hint: 'You set a password and tell them. They can sign in straight away.',
  },
  {
    value: 'invite',
    label: 'Send an invite',
    hint: 'They sign up themselves with this email. Listed as Invited until then.',
  },
] as const

export function InviteStaffForm({
  roles,
  branches,
}: {
  /** Roles this actor may hand out, already filtered by assignableRoles. */
  roles: RoleChoice[]
  branches: Branch[]
}) {
  const [mode, setMode] = useState<(typeof MODES)[number]['value']>('activate')
  const [values, setValues] = useState(EMPTY)
  const [state, formAction, pending] = useActionState<StaffFormState, FormData>(
    async (prev, formData) => {
      const result = await inviteStaff(prev, formData)
      if (result.success) {
        setValues(EMPTY)
        if (!result.sticky) toast.success(result.success)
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
    <Card>
      <CardHeader>
        <CardTitle>Add a colleague</CardTitle>
        <CardDescription>
          Give them a login now, or let them sign up with their email.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {/* onSubmit, not action: a form action resets the inputs when it returns,
            and a refused invite should not have to be typed again. */}
        <form
          onSubmit={(event) => {
            event.preventDefault()
            const data = new FormData(event.currentTarget)
            startTransition(() => formAction(data))
          }}
          className="flex flex-col gap-4"
        >
          <AuthFormMessage
            notice={state.sticky ? state.success : undefined}
            error={state.error}
          />

          <fieldset className="grid gap-2 sm:grid-cols-2">
            <legend className="sr-only">How they get in</legend>
            {MODES.map((option) => (
              <label
                key={option.value}
                className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
              >
                <input
                  type="radio"
                  name="mode"
                  value={option.value}
                  checked={mode === option.value}
                  onChange={() => setMode(option.value)}
                  className="mt-0.5 size-4 shrink-0 accent-primary outline-none"
                />
                <span className="flex flex-col gap-0.5 text-sm">
                  <span className="font-medium">{option.label}</span>
                  <span className="text-muted-foreground">{option.hint}</span>
                </span>
              </label>
            ))}
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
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

            {mode === 'activate' ? (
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

          <div>
            <Button type="submit" disabled={pending}>
              {mode === 'activate'
                ? pending
                  ? 'Adding...'
                  : 'Add and activate'
                : pending
                  ? 'Inviting...'
                  : 'Send invite'}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

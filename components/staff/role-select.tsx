'use client'

import type { RoleChoice } from '@/components/staff/role-types'
import { RoleChip } from '@/components/staff/role-chip'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { LEVEL_LABELS, type StaffRole } from '@/lib/roles'

/** Branch-assignment copy, keyed on the access level the branch rules follow. */
export function branchHint(role: StaffRole) {
  if (role === 'owner') return 'Owners see every branch, so there is nothing to assign.'
  if (role === 'manager') return 'Pick every branch this manager runs.'
  return 'Pick the one branch they work at.'
}

/**
 * Pick a role (built-in or custom). Submits `roleId` and the role's access
 * level as `role`; the action re-reads the role and refuses a mismatch.
 */
export function RoleSelect({
  id,
  roles,
  value,
  onChange,
}: {
  id: string
  roles: RoleChoice[]
  value: RoleChoice | null
  onChange: (role: RoleChoice) => void
}) {
  const builtIn = roles.filter((role) => role.is_system)
  const custom = roles.filter((role) => !role.is_system)

  return (
    <>
      <Select
        value={value?.id ?? null}
        onValueChange={(next) => {
          const role = roles.find((r) => r.id === next)
          if (role) onChange(role)
        }}
      >
        <SelectTrigger id={id} className="w-full">
          <SelectValue>
            {value ? <RoleChip name={value.name} color={value.color} /> : 'Pick a role'}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectLabel>Default roles</SelectLabel>
            {builtIn.map((role) => (
              <SelectItem key={role.id} value={role.id}>
                <RoleChip name={role.name} color={role.color} />
              </SelectItem>
            ))}
          </SelectGroup>
          {custom.length > 0 ? (
            <SelectGroup>
              <SelectLabel>Custom roles</SelectLabel>
              {custom.map((role) => (
                <SelectItem key={role.id} value={role.id}>
                  <RoleChip name={role.name} color={role.color} />
                  <span className="text-xs text-muted-foreground">
                    {LEVEL_LABELS[role.base_role]}
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          ) : null}
        </SelectContent>
      </Select>
      {value ? (
        <>
          <input type="hidden" name="roleId" value={value.id} />
          <input type="hidden" name="role" value={value.base_role} />
        </>
      ) : null}
    </>
  )
}

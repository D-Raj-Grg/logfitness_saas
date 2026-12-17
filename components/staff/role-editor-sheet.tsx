'use client'

import { CheckIcon, LockIcon, PlusIcon } from 'lucide-react'
import { useMemo, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { createRole, updateRole } from '@/app/(app)/staff/actions'
import {
  ROLE_COLOR_LIST,
  ROLE_COLORS,
  type PermissionDef,
  type RoleColorName,
  type TeamRole,
} from '@/components/staff/role-types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { LEVEL_LABELS, levelFor, manageableLevels, type StaffRole } from '@/lib/roles'
import { cn } from '@/lib/utils'

/**
 * Create, edit or (for a role that is not below your own) inspect a role. A
 * Sheet, so focus trap, Escape and scroll lock come for free.
 */
export function RoleEditorSheet({
  open,
  onOpenChange,
  role,
  roles,
  permissions,
  actorRole,
  myPermissions,
  readOnly,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** null = create. */
  role: TeamRole | null
  /** Every role, to copy ticks from. */
  roles: TeamRole[]
  permissions: PermissionDef[]
  actorRole: StaffRole
  myPermissions: readonly string[]
  readOnly: boolean
}) {
  const title = readOnly ? role?.name ?? 'Role' : role ? `Edit ${role.name}` : 'Add a role'
  const description = readOnly
    ? role?.base_role === 'owner'
      ? 'Owners always have everything, so this role cannot be changed.'
      : 'What this role can reach. You can only change roles below your own.'
    : role?.is_system
      ? 'A default role. The name stays; tick what its people can do.'
      : 'Tick anything this role should do. Mix as you like.'

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 overflow-y-auto data-[side=right]:sm:max-w-lg">
        <SheetHeader className="pr-14">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        {/* Remount per role so the form never shows the previous role's values. */}
        {open ? (
          <RoleForm
            key={role?.id ?? 'new'}
            role={role}
            roles={roles}
            permissions={permissions}
            actorRole={actorRole}
            myPermissions={myPermissions}
            readOnly={readOnly}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

function RoleForm({
  role,
  roles,
  permissions,
  actorRole,
  myPermissions,
  readOnly,
  onDone,
}: {
  role: TeamRole | null
  roles: TeamRole[]
  permissions: PermissionDef[]
  actorRole: StaffRole
  myPermissions: readonly string[]
  readOnly: boolean
  onDone: () => void
}) {
  const [name, setName] = useState(role?.name ?? '')
  const [description, setDescription] = useState(role?.description ?? '')
  const [color, setColor] = useState<RoleColorName>(
    role && role.color in ROLE_COLORS ? (role.color as RoleColorName) : 'teal'
  )
  const [selected, setSelected] = useState<Set<string>>(() => new Set(role?.permissions ?? []))
  const [pending, startTransition] = useTransition()

  const nameLocked = readOnly || Boolean(role?.is_system)
  const levels = manageableLevels(actorRole)

  /** Why this box cannot be ticked, or null. save_staff_role refuses the same. */
  function blocked(p: PermissionDef): string | null {
    if (!p.allowed_roles.some((level) => level !== 'owner')) return 'Owners only'
    if (role?.is_system && !p.allowed_roles.includes(role.base_role)) {
      return 'Not for this default role. Add a custom role for this.'
    }
    if (!p.allowed_roles.some((level) => levels.includes(level))) {
      return 'Only an owner can give this'
    }
    // One already on the role may stay; it just cannot be added by someone without it.
    if (
      actorRole !== 'owner' &&
      !myPermissions.includes(p.key) &&
      !role?.permissions.includes(p.key)
    ) {
      return 'You do not have this yourself'
    }
    return null
  }
  const isLocked = (p: PermissionDef) => readOnly || blocked(p) !== null

  const ticked = permissions.filter((p) => selected.has(p.key))
  const available = readOnly ? permissions : permissions.filter((p) => !isLocked(p))
  // A built-in role keeps its level; a custom one gets it from its ticks.
  const level = role?.is_system ? role.base_role : levelFor(ticked)
  const levelMoves = role !== null && !role.is_system && level !== role.base_role

  const groups = useMemo(() => {
    const out: { grp: string; items: PermissionDef[] }[] = []
    for (const p of [...permissions].sort((a, b) => a.sort - b.sort)) {
      let group = out.find((g) => g.grp === p.grp)
      if (!group) {
        group = { grp: p.grp, items: [] }
        out.push(group)
      }
      group.items.push(p)
    }
    return out
  }, [permissions])

  function toggle(key: string, on: boolean) {
    setSelected((current) => {
      const next = new Set(current)
      if (on) next.add(key)
      else next.delete(key)
      return next
    })
  }

  function setGroup(items: PermissionDef[], on: boolean) {
    setSelected((current) => {
      const next = new Set(current)
      for (const p of items) {
        if (isLocked(p)) continue
        if (on) next.add(p.key)
        else next.delete(p.key)
      }
      return next
    })
  }

  /** Adds another role's ticks to these, so "trainer + front desk" is two presses. */
  function addFrom(source: TeamRole) {
    setGroup(
      permissions.filter((p) => source.permissions.includes(p.key)),
      true
    )
  }

  function save() {
    const input = {
      name,
      description,
      color,
      permissionKeys: ticked.map((p) => p.key),
    }
    startTransition(async () => {
      const result = role ? await updateRole(role.id, input) : await createRole(input)
      if ('error' in result) {
        toast.error(result.error)
        return
      }
      toast.success(role ? `${name.trim() || role.name} saved.` : `${name.trim()} created.`)
      onDone()
    })
  }

  return (
    <div className="flex flex-1 flex-col gap-6 px-6 pb-0">
      <div className="flex flex-col gap-4">
        <Field>
          <FieldLabel htmlFor="role-name">Name</FieldLabel>
          <Input
            id="role-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={nameLocked}
            maxLength={60}
            placeholder="e.g. Trainer and front desk"
          />
        </Field>

        <Field>
          <FieldLabel htmlFor="role-description">Description</FieldLabel>
          <Textarea
            id="role-description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            disabled={readOnly}
            maxLength={200}
            rows={2}
            placeholder="What this role is for"
          />
        </Field>

        <Field>
          <FieldLabel id="role-color-label">Colour</FieldLabel>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="role-color-label">
            {ROLE_COLOR_LIST.map((value) => {
              const swatch = ROLE_COLORS[value]
              const active = color === value
              return (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={swatch.label}
                  title={swatch.label}
                  disabled={readOnly}
                  onClick={() => setColor(value)}
                  className={cn(
                    'flex size-8 items-center justify-center rounded-full outline-none transition-transform',
                    'focus-visible:ring-3 focus-visible:ring-ring/50',
                    'disabled:cursor-not-allowed disabled:opacity-60 not-disabled:hover:scale-110',
                    active && 'ring-2 ring-foreground/70 ring-offset-2 ring-offset-background',
                    swatch.dot
                  )}
                >
                  {active ? <CheckIcon className="size-4 text-white" /> : null}
                </button>
              )
            })}
          </div>
        </Field>
      </div>

      <div className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-sm font-semibold">Permissions</h3>
          <span className="text-xs text-muted-foreground tabular-nums">
            {ticked.length} of {Math.max(available.length, ticked.length)} selected
          </span>
        </div>

        {readOnly ? null : (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-muted-foreground">Add all from</span>
            {roles
              .filter((r) => r.is_system && r.id !== role?.id && levels.includes(r.base_role))
              .map((r) => (
                <Button
                  key={r.id}
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => addFrom(r)}
                >
                  <PlusIcon data-icon="inline-start" />
                  {r.name}
                </Button>
              ))}
            <Button
              type="button"
              size="xs"
              variant="ghost"
              disabled={ticked.length === 0}
              onClick={() => setGroup(permissions, false)}
            >
              Clear all
            </Button>
          </div>
        )}

        {role?.is_system || !level ? null : (
          <p className="text-xs text-muted-foreground">
            {LEVEL_LABELS[level]}, worked out from the ticks.{' '}
            {level === 'manager'
              ? 'People on it can work at several branches, and only an owner can manage them.'
              : 'People on it work at one branch.'}
            {levelMoves && role.holderCount > 0
              ? ` This moves ${role.holderCount} ${role.holderCount === 1 ? 'person' : 'people'} from ${LEVEL_LABELS[role.base_role].toLowerCase()}; they should sign in again.`
              : ''}
          </p>
        )}

        {groups.map((group) => {
          const editable = group.items.filter((p) => !isLocked(p))
          const allOn = editable.length > 0 && editable.every((p) => selected.has(p.key))
          return (
            <div key={group.grp} className="overflow-hidden rounded-2xl border">
              <div className="flex items-center justify-between gap-2 border-b bg-muted/40 px-3 py-1.5">
                <span className="text-xs font-semibold text-muted-foreground uppercase">
                  {group.grp}
                </span>
                {editable.length > 0 ? (
                  <Button
                    type="button"
                    variant="link"
                    size="xs"
                    className="h-auto px-0"
                    onClick={() => setGroup(group.items, !allOn)}
                  >
                    {allOn ? 'Clear' : 'Select all'}
                    <span className="sr-only"> in {group.grp}</span>
                  </Button>
                ) : null}
              </div>
              <ul className="divide-y">
                {group.items.map((p) => {
                  const reason = readOnly ? null : blocked(p)
                  const locked = isLocked(p)
                  return (
                    <li key={p.key}>
                      {/* The whole row is the hit target, not just the box. */}
                      <label
                        htmlFor={`perm-${p.key}`}
                        className={cn(
                          'flex items-center justify-between gap-3 px-3 py-2 text-sm',
                          reason && 'text-muted-foreground/70',
                          !locked && 'cursor-pointer hover:bg-muted/40'
                        )}
                      >
                        <span className="flex min-w-0 flex-col">
                          <span>{p.label}</span>
                          {reason ? (
                            <span className="flex items-center gap-1 text-xs text-muted-foreground">
                              <LockIcon className="size-3 shrink-0" aria-hidden />
                              {reason}
                            </span>
                          ) : null}
                        </span>
                        <Checkbox
                          id={`perm-${p.key}`}
                          checked={selected.has(p.key)}
                          disabled={locked}
                          onCheckedChange={(checked) => toggle(p.key, checked)}
                        />
                      </label>
                    </li>
                  )
                })}
              </ul>
            </div>
          )
        })}
      </div>

      <SheetFooter className="sticky bottom-0 -mx-6 flex-row gap-2 border-t bg-popover px-6 py-4">
        {readOnly ? (
          <Button type="button" variant="outline" className="flex-1" onClick={onDone}>
            Close
          </Button>
        ) : (
          <>
            <Button
              type="button"
              className="flex-1"
              disabled={pending || !name.trim() || ticked.length === 0}
              onClick={save}
            >
              {pending ? 'Saving...' : role ? 'Save changes' : 'Create role'}
            </Button>
            <Button type="button" variant="outline" onClick={onDone} disabled={pending}>
              Cancel
            </Button>
          </>
        )}
      </SheetFooter>
    </div>
  )
}

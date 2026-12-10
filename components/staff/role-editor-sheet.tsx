'use client'

import { CheckIcon, LockIcon } from 'lucide-react'
import { useMemo, useState, useTransition } from 'react'
import { toast } from 'sonner'

import { createRole, updateRole } from '@/app/(app)/staff/actions'
import {
  OWNER_PINNED_KEYS,
  ROLE_COLOR_LIST,
  ROLE_COLORS,
  type PermissionDef,
  type RoleColorName,
  type TeamRole,
} from '@/components/staff/role-types'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { ROLE_LABELS, type StaffRole } from '@/lib/roles'
import { cn } from '@/lib/utils'

const BASE_ROLES: StaffRole[] = ['owner', 'manager', 'front_desk', 'trainer']
/** Only the built-in Owner role is based on Owner; a new role cannot be. */
const NEW_ROLE_BASES: StaffRole[] = BASE_ROLES.filter((value) => value !== 'owner')

/**
 * Create, edit or (without roles.manage) inspect a role. A Sheet, so focus
 * trap, Escape and scroll lock come for free.
 */
export function RoleEditorSheet({
  open,
  onOpenChange,
  role,
  permissions,
  readOnly,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** null = create. */
  role: TeamRole | null
  permissions: PermissionDef[]
  readOnly: boolean
}) {
  const title = readOnly ? role?.name ?? 'Role' : role ? `Edit ${role.name}` : 'Add a role'
  const description = readOnly
    ? 'What this role can reach. Only the owner can change roles.'
    : role?.is_system
      ? 'A default role. Its name and base role are fixed, but you can change what it reaches.'
      : role
        ? 'A role keeps its base role for good; everything else can change.'
        : 'Start from a base role, then untick what this role should not do.'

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
            permissions={permissions}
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
  permissions,
  readOnly,
  onDone,
}: {
  role: TeamRole | null
  permissions: PermissionDef[]
  readOnly: boolean
  onDone: () => void
}) {
  const [name, setName] = useState(role?.name ?? '')
  const [description, setDescription] = useState(role?.description ?? '')
  const [color, setColor] = useState<RoleColorName>(
    role && role.color in ROLE_COLORS ? (role.color as RoleColorName) : 'teal'
  )
  const [baseRole, setBaseRole] = useState<StaffRole>(role?.base_role ?? 'front_desk')
  // A new role starts as a copy of its base role's full reach.
  const [selected, setSelected] = useState<Set<string>>(
    () =>
      new Set(
        role
          ? role.permissions
          : permissions.filter((p) => p.allowed_roles.includes('front_desk')).map((p) => p.key)
      )
  )
  const [pending, startTransition] = useTransition()

  const nameLocked = readOnly || Boolean(role?.is_system)
  // The base role never changes once a role exists: people on it would
  // silently change rank. The database refuses it too.
  const baseLocked = readOnly || role !== null

  const isAllowed = (p: PermissionDef) => p.allowed_roles.includes(baseRole)
  const isPinned = (key: string) =>
    baseRole === 'owner' && (OWNER_PINNED_KEYS as readonly string[]).includes(key)
  const isOn = (p: PermissionDef) => isAllowed(p) && (isPinned(p.key) || selected.has(p.key))
  const isLocked = (p: PermissionDef) => readOnly || !isAllowed(p) || isPinned(p.key)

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

  const available = permissions.filter(isAllowed)
  const onCount = available.filter(isOn).length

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
        if (!isAllowed(p) || isPinned(p.key)) continue
        if (on) next.add(p.key)
        else next.delete(p.key)
      }
      return next
    })
  }

  function changeBase(value: StaffRole) {
    setBaseRole(value)
    // Start over from the new base role's full reach, as a fresh role does,
    // rather than keeping the overlap with the old one.
    setSelected(
      new Set(permissions.filter((p) => p.allowed_roles.includes(value)).map((p) => p.key))
    )
  }

  function save() {
    const input = {
      name,
      description,
      color,
      baseRole,
      permissionKeys: available.filter(isOn).map((p) => p.key),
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
            placeholder="e.g. Senior front desk"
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
          <FieldLabel htmlFor="role-base">Base role</FieldLabel>
          <Select
            value={baseRole}
            onValueChange={(value) => value && changeBase(value as StaffRole)}
            disabled={baseLocked}
          >
            <SelectTrigger id="role-base" className="w-full">
              <SelectValue>{ROLE_LABELS[baseRole]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {(role ? BASE_ROLES : NEW_ROLE_BASES).map((value) => (
                <SelectItem key={value} value={value}>
                  {ROLE_LABELS[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            {role
              ? 'Fixed once the role exists. It sets the most this role can ever reach, and which branches its people need.'
              : 'Sets the most this role can ever reach, and which branches its people need. Permissions below can only narrow it. It cannot change later.'}
          </FieldDescription>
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
            {onCount} of {available.length} selected
          </span>
        </div>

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
                  const allowed = isAllowed(p)
                  const pinned = allowed && isPinned(p.key)
                  const locked = isLocked(p)
                  return (
                    <li key={p.key}>
                      {/* The whole row is the hit target, not just the box. */}
                      <label
                        htmlFor={`perm-${p.key}`}
                        className={cn(
                          'flex items-center justify-between gap-3 px-3 py-2 text-sm',
                          !allowed && 'text-muted-foreground/70',
                          !locked && 'cursor-pointer hover:bg-muted/40'
                        )}
                      >
                        <span className="flex min-w-0 flex-col">
                          <span>{p.label}</span>
                          {!allowed ? (
                            <span className="text-xs text-muted-foreground">
                              Not available to {ROLE_LABELS[baseRole]}
                            </span>
                          ) : pinned ? (
                            <span className="flex items-center gap-1 text-xs text-muted-foreground">
                              <LockIcon className="size-3" aria-hidden />
                              Owners always keep this
                            </span>
                          ) : null}
                        </span>
                        <Checkbox
                          id={`perm-${p.key}`}
                          checked={isOn(p)}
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
              disabled={pending || !name.trim()}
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

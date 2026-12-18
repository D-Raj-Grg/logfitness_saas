'use client'

import { Trash2Icon } from 'lucide-react'
import { useState } from 'react'

import { cn } from '@/lib/utils'

import { roleColor, type TeamRole } from '@/components/staff/role-types'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { LEVEL_LABELS, ROLE_LABELS } from '@/lib/roles'

export function RolesTab({
  systemRoles,
  customRoles,
  canManageAny,
  canManage,
  pending,
  onOpen,
  onDelete,
}: {
  systemRoles: TeamRole[]
  customRoles: TeamRole[]
  canManageAny: boolean
  /** Whether this person may edit this role: only ones below their own. */
  canManage: (role: TeamRole) => boolean
  pending: boolean
  onOpen: (role: TeamRole) => void
  onDelete: (role: TeamRole) => void
}) {
  return (
    <div className="flex flex-col gap-8">
      <RoleGrid
        title="Default roles"
        description="Built in. The name stays, but you can change what each one reaches."
        roles={systemRoles}
        pending={pending}
        onOpen={onOpen}
      />
      <RoleGrid
        title="Custom roles"
        description="Any mix of permissions you like."
        roles={customRoles}
        emptyText={
          canManageAny
            ? 'No custom roles yet. Add one when a default does not fit, such as someone who is both trainer and front desk.'
            : 'No custom roles yet.'
        }
        pending={pending}
        onOpen={onOpen}
        canDelete={canManage}
        onDelete={onDelete}
      />
    </div>
  )
}

function RoleGrid({
  title,
  description,
  roles,
  emptyText,
  pending,
  onOpen,
  canDelete,
  onDelete,
}: {
  title: string
  description: string
  roles: TeamRole[]
  emptyText?: string
  pending: boolean
  onOpen: (role: TeamRole) => void
  canDelete?: (role: TeamRole) => boolean
  onDelete?: (role: TeamRole) => void
}) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>

      {roles.length === 0 ? (
        <div className="rounded-2xl border border-dashed px-4 py-8 text-center">
          <p className="mx-auto max-w-xl text-sm text-muted-foreground">
            {emptyText ?? 'None.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {roles.map((role) => (
            <Card
              key={role.id}
              size="sm"
              className="relative transition-shadow hover:ring-foreground/20"
            >
              <CardContent className="flex flex-col gap-1">
                <button
                  type="button"
                  onClick={() => onOpen(role)}
                  className={cn(
                    'block w-full rounded-lg text-left outline-none',
                    'focus-visible:ring-3 focus-visible:ring-ring/30',
                    // The whole card is the hit target.
                    'after:absolute after:inset-0 after:content-[""]'
                  )}
                >
                  <span className="flex items-center gap-2 pr-1">
                    <span
                      className={cn('size-3 shrink-0 rounded-full', roleColor(role.color).dot)}
                      aria-hidden
                    />
                    <span className="truncate font-semibold">{role.name}</span>
                    {role.is_system ? (
                      <Badge variant="outline" className="ml-auto">
                        Default
                      </Badge>
                    ) : null}
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {role.is_system ? null : `${LEVEL_LABELS[role.base_role]} · `}
                    {role.permissions.length}{' '}
                    {role.permissions.length === 1 ? 'permission' : 'permissions'}
                  </span>
                  {role.description ? (
                    <span className="mt-1 line-clamp-2 block text-xs text-muted-foreground">
                      {role.description}
                    </span>
                  ) : null}
                </button>

                <div className="mt-1 flex min-h-8 items-center justify-between gap-2">
                  <span className="text-sm text-muted-foreground">
                    {role.userCount} {role.userCount === 1 ? 'person' : 'people'}
                  </span>
                  {onDelete && canDelete?.(role) ? (
                    <DeleteRoleButton role={role} pending={pending} onDelete={onDelete} />
                  ) : null}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </section>
  )
}

/**
 * Deleting a role moves everyone on it, so the confirmation says how many
 * people that is and where they land.
 */
function DeleteRoleButton({
  role,
  pending,
  onDelete,
}: {
  role: TeamRole
  pending: boolean
  onDelete: (role: TeamRole) => void
}) {
  const [open, setOpen] = useState(false)
  const fallback = ROLE_LABELS[role.base_role]

  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger
        render={
          // Above the card-wide button's ::after overlay.
          <Button size="icon-sm" variant="ghost" className="relative z-10" disabled={pending} />
        }
      >
        <Trash2Icon />
        <span className="sr-only">Delete role {role.name}</span>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete the {role.name} role?</AlertDialogTitle>
          <AlertDialogDescription>
            {role.holderCount > 0
              ? `${role.holderCount} ${role.holderCount === 1 ? 'person is' : 'people are'} on this role, counting invited and inactive staff. They keep their account and branches, and move to the built-in ${fallback} role with its permissions. This cannot be undone.`
              : `Nobody is on this role, so no one's access changes. This cannot be undone.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              setOpen(false)
              onDelete(role)
            }}
          >
            Delete role
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

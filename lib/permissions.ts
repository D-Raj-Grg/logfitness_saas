import { cache } from 'react'

import { createClient } from '@/lib/supabase/server'

/**
 * Permission keys, mirrored from public.permissions (migration
 * 20261210100000_staff_permissions.sql). The database is the source of truth:
 * a custom role is any mix of keys, and its access level (staff_roles.base_role)
 * is the lowest one whose allowed_roles hold them all. RLS still checks that
 * level; these keys gate the app (sidebar, pages, Server Actions) and
 * the RPCs that call public.has_permission().
 *
 * Adding a permission: insert the row in a migration (with allowed_roles),
 * add the key here, then guard with requirePermission(). Keep this list in
 * sync with public.permissions by hand; diff it with
 * `select key from permissions order by key`.
 */
export const PERMISSION_KEYS = [
  'checkin.view',
  'checkin.use',
  'visitors.view',
  'visitors.manage',
  'members.view',
  'members.edit',
  'members.delete',
  'members.message',
  'members.pin',
  'members.app_invite',
  'members.app_invite_bulk',
  'payments.view',
  'payments.collect',
  'payments.refund',
  'payments.reverse',
  'memberships.freeze',
  'memberships.cancel',
  'memberships.adjust',
  'cards.view',
  'cards.numbering',
  'cards.designer',
  'classes.view',
  'classes.book',
  'classes.manage',
  'pt.view',
  'trainer_sessions.view',
  'plans.create',
  'plans.manage',
  'coupons.manage',
  'reports.view',
  'announcements.send',
  'notifications.view',
  'phone.view',
  'phone.reply',
  'phone.send',
  'staff.view',
  'staff.edit',
  'roles.manage',
  'branches.manage',
  'settings.general',
  'settings.fees',
  'settings.notifications',
  'settings.schedule',
  'settings.devices',
] as const

export type PermissionKey = (typeof PERMISSION_KEYS)[number]

/** A staff member's resolved permissions. Plain array so it can cross into Client Components. */
export type Permissions = readonly PermissionKey[]

export function hasPermission(perms: Permissions, key: PermissionKey): boolean {
  return perms.includes(key)
}

/**
 * The signed-in staff member's permission keys, resolved by the database
 * (role_id's set, inside their access level). One RPC per request.
 * Empty for anyone without an active staff row.
 */
export const getMyPermissions = cache(async function getMyPermissions(): Promise<PermissionKey[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('get_my_permissions')
  if (error) throw new Error(`get_my_permissions failed: ${error.message}`)
  if (!data || data.length === 0) return []
  const known = new Set<string>(PERMISSION_KEYS)
  return data.filter((k): k is PermissionKey => known.has(k))
})

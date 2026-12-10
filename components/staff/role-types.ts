import type { StaffRole } from '@/lib/roles'
import { ROLE_COLOR_NAMES } from '@/lib/validation/staff'

/** A row of public.permissions, as the role editor needs it. */
export type PermissionDef = {
  key: string
  grp: string
  label: string
  sort: number
  /** The base roles allowed to carry this key: the ceiling. */
  allowed_roles: StaffRole[]
}

/** A role (built-in or custom) as the Users & Roles screen shows it. */
export type TeamRole = {
  id: string
  name: string
  description: string | null
  color: string
  base_role: StaffRole
  is_system: boolean
  permissions: string[]
  /** Active staff on this role. */
  userCount: number
  /** Everyone holding this role_id, whatever their status: what a delete moves. */
  holderCount: number
}

/** What a role picker needs to show and submit a role. */
export type RoleChoice = Pick<TeamRole, 'id' | 'name' | 'color' | 'base_role' | 'is_system'>

/**
 * Keys an owner-based role always carries: without them nobody could get back
 * into this screen. get_my_permissions() and save_staff_role() pin them too.
 */
export const OWNER_PINNED_KEYS = ['staff.view', 'staff.edit', 'roles.manage'] as const

export type RoleColorName = (typeof ROLE_COLOR_NAMES)[number]

/**
 * The palette a role can wear. Class strings are written out in full so
 * Tailwind can see them; the database stores only the short name.
 */
export const ROLE_COLORS: Record<
  RoleColorName,
  { label: string; dot: string; chip: string }
> = {
  red: {
    label: 'Red',
    dot: 'bg-red-500',
    chip: 'bg-red-500/10 text-red-700 dark:text-red-300',
  },
  orange: {
    label: 'Orange',
    dot: 'bg-orange-500',
    chip: 'bg-orange-500/10 text-orange-700 dark:text-orange-300',
  },
  amber: {
    label: 'Amber',
    dot: 'bg-amber-500',
    chip: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  green: {
    label: 'Green',
    dot: 'bg-green-600',
    chip: 'bg-green-600/10 text-green-700 dark:text-green-300',
  },
  teal: {
    label: 'Teal',
    dot: 'bg-teal-500',
    chip: 'bg-teal-500/10 text-teal-700 dark:text-teal-300',
  },
  blue: {
    label: 'Blue',
    dot: 'bg-blue-500',
    chip: 'bg-blue-500/10 text-blue-700 dark:text-blue-300',
  },
  violet: {
    label: 'Violet',
    dot: 'bg-violet-500',
    chip: 'bg-violet-500/10 text-violet-700 dark:text-violet-300',
  },
  pink: {
    label: 'Pink',
    dot: 'bg-pink-500',
    chip: 'bg-pink-500/10 text-pink-700 dark:text-pink-300',
  },
  slate: {
    label: 'Slate',
    dot: 'bg-slate-500',
    chip: 'bg-slate-500/10 text-slate-700 dark:text-slate-300',
  },
}

export const ROLE_COLOR_LIST = ROLE_COLOR_NAMES

/** A stored colour name we no longer recognise renders as slate rather than nothing. */
export function roleColor(name: string | null | undefined) {
  return ROLE_COLORS[(name ?? 'slate') as RoleColorName] ?? ROLE_COLORS.slate
}

import {
  BarChart3,
  Bell,
  Megaphone,
  Building2,
  CalendarDays,
  CalendarOff,
  CreditCard,
  Dumbbell,
  DoorOpen,
  IdCard,
  LayoutDashboard,
  MessageSquare,
  ScanLine,
  Settings,
  Tags,
  TicketPercent,
  UserCheck,
  Users,
  UsersRound,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import type { PermissionKey, Permissions } from '@/lib/permissions'

export type NavItem = {
  title: string
  href: string
  icon: LucideIcon
  /** The key that shows this link; absent means every staff member sees it. */
  permission?: PermissionKey
  /** Hide the link when the viewer also holds this key (it is reachable another way). */
  hiddenWith?: PermissionKey
  /** Which live count (if any) hangs on this link; the layout supplies the numbers. */
  badgeKey?: 'renewalRequests' | 'phone' | 'visitRequests'
}

/**
 * Navigation is filtered by permission for clarity, not for security. Access
 * is enforced by requirePermission on every page and action, and by RLS in the
 * database -- hiding a link protects nothing on its own.
 */
export const NAV_ITEMS: NavItem[] = [
  { title: 'Dashboard', href: '/', icon: LayoutDashboard },
  { title: 'Check-in', href: '/check-in', icon: ScanLine, permission: 'checkin.view' },
  {
    title: 'Visitors',
    href: '/visitors',
    icon: DoorOpen,
    permission: 'visitors.view',
    // Visits booked in the members' app that nobody has acted on yet.
    badgeKey: 'visitRequests',
  },
  {
    title: 'Members',
    href: '/members',
    icon: Users,
    permission: 'members.view',
    badgeKey: 'renewalRequests',
  },
  { title: 'Payments', href: '/payments', icon: CreditCard, permission: 'payments.view' },
  { title: 'Cards', href: '/cards', icon: IdCard, permission: 'cards.view' },
  { title: 'Classes', href: '/classes', icon: CalendarDays, permission: 'classes.view' },
  { title: 'PT sessions', href: '/pt', icon: Dumbbell, permission: 'pt.view' },
  {
    title: 'My sessions',
    href: '/trainer-sessions',
    icon: UserCheck,
    permission: 'trainer_sessions.view',
  },
  { title: 'Plans', href: '/plans', icon: Tags, permission: 'plans.manage' },
  {
    title: 'Coupons',
    href: '/coupons',
    icon: TicketPercent,
    permission: 'coupons.manage',
  },
  { title: 'Branches', href: '/branches', icon: Building2, permission: 'branches.manage' },
  { title: 'Team', href: '/staff', icon: UsersRound, permission: 'staff.view' },
  { title: 'Reports', href: '/reports', icon: BarChart3, permission: 'reports.view' },
  {
    title: 'Notifications',
    href: '/notifications',
    icon: Bell,
    permission: 'notifications.view',
  },
  // The gym SIM's inbox and call log. The desk never sees it: replies speak for
  // the gym, and forwarding is the owner's call.
  {
    title: 'Phone',
    href: '/phone',
    icon: MessageSquare,
    permission: 'phone.view',
    badgeKey: 'phone',
  },
  {
    title: 'Announcements',
    href: '/announcements',
    icon: Megaphone,
    permission: 'announcements.send',
  },
  { title: 'Settings', href: '/settings', icon: Settings, permission: 'settings.general' },
  // Whoever may set the gym's days off but cannot open Settings (a manager, by
  // default) gets the schedule as its own link; Settings already has the tab.
  {
    title: 'Gym schedule',
    href: '/settings/schedule',
    icon: CalendarOff,
    permission: 'settings.schedule',
    hiddenWith: 'settings.general',
  },
]

export function navItemsForPermissions(perms: Permissions) {
  return NAV_ITEMS.filter(
    (item) =>
      (!item.permission || perms.includes(item.permission)) &&
      !(item.hiddenWith && perms.includes(item.hiddenWith))
  )
}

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
  UserCheck,
  Users,
  UsersRound,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

import type { StaffRole } from '@/lib/roles'

export type NavItem = {
  title: string
  href: string
  icon: LucideIcon
  roles: StaffRole[]
  /** Which live count (if any) hangs on this link; the layout supplies the numbers. */
  badgeKey?: 'renewalRequests' | 'phone' | 'visitRequests'
}

const ALL_ROLES: StaffRole[] = ['owner', 'manager', 'front_desk', 'trainer']

/**
 * Navigation is filtered by role for clarity, not for security. Access is
 * enforced by RLS in the database -- hiding a link protects nothing on its own.
 */
export const NAV_ITEMS: NavItem[] = [
  { title: 'Dashboard', href: '/', icon: LayoutDashboard, roles: ALL_ROLES },
  { title: 'Check-in', href: '/check-in', icon: ScanLine, roles: ALL_ROLES },
  {
    title: 'Visitors',
    href: '/visitors',
    icon: DoorOpen,
    roles: ALL_ROLES,
    // Visits booked in the members' app that nobody has acted on yet.
    badgeKey: 'visitRequests',
  },
  {
    title: 'Members',
    href: '/members',
    icon: Users,
    roles: ['owner', 'manager', 'front_desk'],
    badgeKey: 'renewalRequests',
  },
  {
    title: 'Payments',
    href: '/payments',
    icon: CreditCard,
    roles: ['owner', 'manager', 'front_desk'],
  },
  {
    title: 'Cards',
    href: '/cards',
    icon: IdCard,
    roles: ['owner', 'manager', 'front_desk'],
  },
  { title: 'Classes', href: '/classes', icon: CalendarDays, roles: ALL_ROLES },
  {
    title: 'PT sessions',
    href: '/pt',
    icon: Dumbbell,
    roles: ['owner', 'manager', 'front_desk', 'trainer'],
  },
  {
    title: 'My sessions',
    href: '/trainer-sessions',
    icon: UserCheck,
    roles: ['trainer', 'manager', 'owner'],
  },
  { title: 'Plans', href: '/plans', icon: Tags, roles: ['owner', 'manager'] },
  {
    title: 'Branches',
    href: '/branches',
    icon: Building2,
    roles: ['owner'],
  },
  {
    title: 'Staff',
    href: '/staff',
    icon: UsersRound,
    roles: ['owner', 'manager'],
  },
  {
    title: 'Reports',
    href: '/reports',
    icon: BarChart3,
    roles: ['owner', 'manager'],
  },
  {
    title: 'Notifications',
    href: '/notifications',
    icon: Bell,
    roles: ['owner', 'manager'],
  },
  // The gym SIM's inbox and call log. The desk never sees it: replies speak for
  // the gym, and forwarding is the owner's call.
  {
    title: 'Phone',
    href: '/phone',
    icon: MessageSquare,
    roles: ['owner', 'manager'],
    badgeKey: 'phone',
  },
  {
    title: 'Announcements',
    href: '/announcements',
    icon: Megaphone,
    roles: ['owner', 'manager', 'front_desk'],
  },
  { title: 'Settings', href: '/settings', icon: Settings, roles: ['owner'] },
  // Managers cannot open Settings, but they may set the gym's days off.
  {
    title: 'Gym schedule',
    href: '/settings/schedule',
    icon: CalendarOff,
    roles: ['manager'],
  },
]

export function navItemsForRole(role: StaffRole) {
  return NAV_ITEMS.filter((item) => item.roles.includes(role))
}

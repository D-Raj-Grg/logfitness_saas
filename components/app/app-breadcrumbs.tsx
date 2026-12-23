'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Fragment } from 'react'

import { useBreadcrumbLabels } from '@/components/app/breadcrumb-label'
import { NAV_ITEMS } from '@/components/app/nav-items'
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@/components/ui/breadcrumb'
import type { PermissionKey, Permissions } from '@/lib/permissions'
import { cn } from '@/lib/utils'

type RouteCrumb = {
  /** For a `*` route, the word shown until the page supplies the real name. */
  label: string
  /** The key the page's own requirePermission checks. */
  permission?: PermissionKey
}

/**
 * Every page under app/(app), by path, with `*` for a dynamic segment. Sections
 * take their sidebar title. Only paths with a page.tsx belong here: a path that
 * is missing still gets a crumb, but never a link.
 */
const ROUTES = new Map<string, RouteCrumb>([
  ...NAV_ITEMS.map((item): [string, RouteCrumb] => [
    item.href,
    { label: item.title, permission: item.permission },
  ]),
  ['/announcements/new', { label: 'New announcement', permission: 'announcements.send' }],
  ['/cards/designer', { label: 'Card designer', permission: 'cards.designer' }],
  ['/check-in/history', { label: 'History', permission: 'checkin.view' }],
  ['/classes/timetable', { label: 'Timetable', permission: 'classes.view' }],
  ['/classes/*', { label: 'Class', permission: 'classes.view' }],
  ['/coupons/new', { label: 'New coupon', permission: 'coupons.manage' }],
  ['/coupons/*', { label: 'Coupon', permission: 'coupons.manage' }],
  ['/coupons/*/edit', { label: 'Edit', permission: 'coupons.manage' }],
  ['/members/new', { label: 'Register a member', permission: 'members.edit' }],
  ['/members/requests', { label: 'Requests', permission: 'members.view' }],
  ['/members/*', { label: 'Member', permission: 'members.view' }],
  ['/members/*/edit', { label: 'Edit', permission: 'members.edit' }],
  ['/reports/absent', { label: 'Absent members', permission: 'reports.view' }],
  ['/reports/attendance', { label: 'Attendance', permission: 'reports.view' }],
  ['/reports/expired', { label: 'Expired members', permission: 'reports.view' }],
  ['/reports/movement', { label: 'Membership movement', permission: 'reports.view' }],
  ['/reports/plans', { label: 'Plan mix', permission: 'reports.view' }],
  ['/reports/revenue', { label: 'Revenue', permission: 'reports.view' }],
  ['/reports/trainers', { label: 'Trainer utilization', permission: 'reports.view' }],
  ['/settings/devices', { label: 'Devices', permission: 'settings.devices' }],
  ['/settings/fees', { label: 'Fees', permission: 'settings.fees' }],
  ['/settings/notifications', { label: 'Notifications', permission: 'settings.notifications' }],
  ['/staff/*', { label: 'Staff member', permission: 'staff.view' }],
])

type Crumb = { href: string; label: string; linked: boolean; dynamic: boolean }

/** A route nobody added to the map: readable words, or a neutral one for an id. */
function fallbackLabel(segment: string) {
  if (!/^[a-z]+(-[a-z]+)*$/.test(segment)) return 'Details'
  const words = segment.replaceAll('-', ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function crumbsFor(
  pathname: string,
  names: Readonly<Record<string, string>>,
  perms: Permissions
): Crumb[] {
  const segments = pathname.split('/').filter(Boolean)
  if (segments.length === 0) {
    const label = ROUTES.get('/')?.label ?? 'Dashboard'
    return [{ href: '/', label, linked: true, dynamic: false }]
  }

  let href = ''
  let pattern = ''
  return segments.map((segment) => {
    href += `/${segment}`
    // A named route wins over a dynamic one beside it, as it does in the router.
    const dynamic = !ROUTES.has(`${pattern}/${segment}`) && ROUTES.has(`${pattern}/*`)
    pattern += dynamic ? '/*' : `/${segment}`
    const route = ROUTES.get(pattern)
    return {
      href,
      label: (dynamic ? names[segment] : undefined) ?? route?.label ?? fallbackLabel(segment),
      linked: Boolean(route && (!route.permission || perms.includes(route.permission))),
      dynamic,
    }
  })
}

/**
 * Where the reader is, in the top bar. One line at any width: a long name is cut
 * with an ellipsis, and a phone shows only the parent and the current page.
 */
export function AppBreadcrumbs({ perms }: { perms: Permissions }) {
  const pathname = usePathname()
  const crumbs = crumbsFor(pathname, useBreadcrumbLabels(), perms)
  const last = crumbs.length - 1
  // A person's name gives way before a fixed word does ("Sita Sh… > Edit").
  const hasName = crumbs.some((crumb) => crumb.dynamic)

  return (
    <Breadcrumb className="min-w-0 flex-1">
      <BreadcrumbList className="flex-nowrap sm:gap-1.5">
        {crumbs.map((crumb, index) => {
          const phoneHidden = index < last - 1 && 'max-sm:hidden'
          const shrinks = crumb.dynamic || (index === last && !hasName)
          return (
            <Fragment key={crumb.href}>
              <BreadcrumbItem
                className={cn(shrinks ? 'min-w-0' : 'shrink-0 max-sm:max-w-20', phoneHidden)}
              >
                {index === last ? (
                  <BreadcrumbPage className="truncate font-medium" title={crumb.label}>
                    {crumb.label}
                  </BreadcrumbPage>
                ) : crumb.linked ? (
                  <BreadcrumbLink
                    className="truncate rounded-sm py-1.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                    title={crumb.label}
                    render={<Link href={crumb.href} />}
                  >
                    {crumb.label}
                  </BreadcrumbLink>
                ) : (
                  <span className="truncate" title={crumb.label}>
                    {crumb.label}
                  </span>
                )}
              </BreadcrumbItem>
              {index < last ? (
                <BreadcrumbSeparator className={cn('shrink-0', phoneHidden)} />
              ) : null}
            </Fragment>
          )
        })}
      </BreadcrumbList>
    </Breadcrumb>
  )
}

'use client'

import { Dumbbell } from 'lucide-react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Suspense, use } from 'react'

import { navItemsForPermissions, type NavItem } from '@/components/app/nav-items'
import { UserMenu } from '@/components/app/user-menu'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import type { Permissions } from '@/lib/permissions'
import type { CurrentStaff } from '@/lib/roles'

/** Live counts the layout fetches; a missing or zero key shows no badge. */
export type SidebarBadges = Partial<Record<NonNullable<NavItem['badgeKey']>, number>>

const BADGE_NOUNS = {
  renewalRequests: 'pending member request',
  phone: 'unread SMS or missed call',
  visitRequests: 'new app visit booking',
} as const

/** The generic mark, for a gym that has not uploaded a letterhead logo. */
function DefaultMark() {
  return (
    <span className="flex aspect-square size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
      <Dumbbell className="size-4" />
    </span>
  )
}

/**
 * The letterhead logo, on a white tile in both themes: logos are usually drawn
 * dark-on-white, and a dark wordmark on the dark sidebar would vanish. Wider
 * than square while the sidebar is open (most logos are wordmarks), square
 * when it collapses to icons.
 */
function OrgMark({ logoUrl }: { logoUrl: Promise<string | null> }) {
  const url = use(logoUrl)
  if (!url) return <DefaultMark />
  return (
    <span className="flex h-8 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white p-0.5 ring-1 ring-sidebar-border group-data-[collapsible=icon]:w-8">
      {/* eslint-disable-next-line @next/next/no-img-element -- public storage URL; next/image has no remotePatterns for this host */}
      <img src={url} alt="" className="size-full object-contain" />
    </span>
  )
}

export function AppSidebar({
  staff,
  perms,
  badges,
  logoUrl,
}: {
  staff: CurrentStaff
  /** The viewer's resolved permission keys (getMyPermissions); they pick the links. */
  perms: Permissions
  badges?: SidebarBadges
  /**
   * Public URL of the letterhead logo, null when none is set. A promise so the
   * layout never waits on it: the tile stays blank for the moment it takes.
   */
  logoUrl?: Promise<string | null>
}) {
  const pathname = usePathname()
  const items = navItemsForPermissions(perms)
  const { isMobile, setOpenMobile } = useSidebar()

  /**
   * On a phone the sidebar is a sheet over the page, so following a link
   * leaves it covering the screen someone just asked for. Closing on tap is
   * what makes it behave like navigation rather than a stuck overlay. On
   * desktop the sidebar is permanent and must stay put.
   */
  const closeOnMobile = () => {
    if (isMobile) setOpenMobile(false)
  }

  const legalName = staff.orgLegalName?.trim()
  const subtitle = legalName && legalName !== staff.orgName ? legalName : null

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              onClick={closeOnMobile}
              render={<Link href="/" />}
            >
              {logoUrl ? (
                // A neutral tile while the logo resolves, so a gym with a logo
                // does not see the dumbbell flash first. Logo-sized, so the
                // name beside it does not jump when the logo lands; a gym with
                // no logo sees it narrow to the square mark instead.
                <Suspense
                  fallback={
                    <span className="h-8 w-14 shrink-0 rounded-lg bg-sidebar-accent group-data-[collapsible=icon]:w-8" />
                  }
                >
                  <OrgMark logoUrl={logoUrl} />
                </Suspense>
              ) : (
                <DefaultMark />
              )}
              <span className="grid flex-1 text-left leading-tight">
                <span className="truncate font-semibold">{staff.orgName}</span>
                {/* The registered name, and only when it says something the
                    line above does not. A gym that never filled it in gets one
                    line rather than the same name twice. */}
                {subtitle ? (
                  <span className="truncate text-xs text-muted-foreground">
                    {subtitle}
                  </span>
                ) : null}
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {items.map((item) => {
                const active =
                  item.href === '/'
                    ? pathname === '/'
                    : pathname.startsWith(item.href)

                const count = item.badgeKey ? (badges?.[item.badgeKey] ?? 0) : 0

                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      isActive={active}
                      tooltip={item.title}
                      onClick={closeOnMobile}
                      render={<Link href={item.href} />}
                    >
                      <item.icon />
                      <span>{item.title}</span>
                    </SidebarMenuButton>
                    {count > 0 && item.badgeKey ? (
                      <SidebarMenuBadge
                        className="bg-primary text-primary-foreground"
                        aria-label={`${count} ${BADGE_NOUNS[item.badgeKey]}${count === 1 ? '' : 's'}`}
                      >
                        {count > 9 ? '9+' : count}
                      </SidebarMenuBadge>
                    ) : null}
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter>
        <UserMenu staff={staff} />
      </SidebarFooter>
    </Sidebar>
  )
}

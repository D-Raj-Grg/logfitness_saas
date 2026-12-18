import { Suspense } from 'react'

import { AppSidebar } from '@/components/app/app-sidebar'
import { FlashToast } from '@/components/app/flash-toast'
import { BranchSwitcher } from '@/components/app/branch-switcher'
import { Separator } from '@/components/ui/separator'
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar'
import { PhoneLiveAlerts } from '@/components/phone/phone-live-alerts'
import { PinResetLiveAlerts } from '@/components/pin-reset/pin-reset-live-alerts'
import { RenewalLiveAlerts } from '@/components/renewals/renewal-live-alerts'
import { Skeleton } from '@/components/ui/skeleton'
import { requireStaff, type CurrentStaff } from '@/lib/auth'
import { phoneUnreadCounts } from '@/lib/db/phone'
import { countPendingPinResetRequests } from '@/lib/db/pin-reset-requests'
import { countPendingRenewalRequests } from '@/lib/db/renewal-requests'
import { countNewAppBookings } from '@/lib/db/visitors'
import { orgLogoUrl } from '@/lib/org-logo'
import { getMyPermissions, type Permissions } from '@/lib/permissions'
import { canUsePhone, canViewMembers } from '@/lib/roles'
import { resolveBranchScope } from '@/lib/scope'
import { createClient } from '@/lib/supabase/server'

/**
 * The letterhead logo for the sidebar's top-left mark. Returned as a promise
 * and never awaited here: the sidebar shows a blank tile until it lands, so
 * this one-row read never holds up the shell. A failure falls back to the
 * generic mark.
 */
function sidebarLogoUrl(orgId: string): Promise<string | null> {
  return createClient()
    .then((supabase) => supabase.from('orgs').select('logo_path').eq('id', orgId).maybeSingle())
    .then(({ data }) => orgLogoUrl(data?.logo_path ?? null))
    .catch(() => null)
}

/**
 * The switcher's options cost a branches query, and the shell has nothing to do
 * with the answer. Resolving it here instead of in the layout body keeps the
 * sidebar, header and page boundary in the static shell -- they flush while
 * this is still in flight.
 */
async function BranchSwitcherSlot({ staff }: { staff: CurrentStaff }) {
  // The layout has no searchParams of its own -- the switcher's current
  // value comes from the client's own useSearchParams. This only supplies
  // the options.
  const scope = await resolveBranchScope({}, staff)
  return <BranchSwitcher scope={scope} />
}

/**
 * The sidebar paints at once with no badge; this swaps in the same sidebar with
 * the pending member-request (renewal + PIN reset) and new app-booking counts once they land. The counts
 * follow the branch the header switcher remembers (its cookie), like every
 * other list. A failed count shows no badge rather than taking the navigation
 * down.
 */
async function AppSidebarSlot({
  staff,
  perms,
  logoUrl,
}: {
  staff: CurrentStaff
  perms: Permissions
  logoUrl: Promise<string | null>
}) {
  const scope = await resolveBranchScope({}, staff)
  // Phone needs phone.view (owner and managers at most); the RPC refuses everyone else.
  const [renewals, pinResets, visitRequests, phone] = await Promise.all([
    countPendingRenewalRequests(scope.branchIds).catch(() => 0),
    countPendingPinResetRequests(scope.branchIds).catch(() => 0),
    countNewAppBookings(scope.branchIds).catch(() => 0),
    canUsePhone(perms)
      ? phoneUnreadCounts()
          .then((counts) => counts.sms + counts.calls)
          .catch(() => 0)
      : Promise.resolve(0),
  ])
  // Both kinds of member request live on /members/requests; one badge sums them.
  const renewalRequests = renewals + pinResets
  return (
    <AppSidebar
      staff={staff}
      perms={perms}
      logoUrl={logoUrl}
      badges={{ renewalRequests, visitRequests, phone }}
    />
  )
}

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode
}) {
  // Stays awaited: this is the auth gate, and it may redirect. Once streaming
  // has begun the response is already 200 and a clean redirect is no longer
  // available, so the decision has to happen before the first flush.
  // getCurrentStaff is React.cache'd, so the pages below reuse this result.
  const [staff, perms] = await Promise.all([requireStaff(), getMyPermissions()])
  const logoUrl = sidebarLogoUrl(staff.orgId)

  return (
    <SidebarProvider>
      {/* The console is a screen, not a document: on paper the navigation and
          the org header are furniture around whatever was actually being
          printed. The drawer sheet at /payments gets printed at the end of
          every shift, and until now it came out with the sidebar down the
          left. */}
      <div className="print:hidden">
        {canViewMembers(perms) ? (
          <Suspense fallback={<AppSidebar staff={staff} perms={perms} logoUrl={logoUrl} />}>
            <AppSidebarSlot staff={staff} perms={perms} logoUrl={logoUrl} />
          </Suspense>
        ) : (
          <AppSidebar staff={staff} perms={perms} logoUrl={logoUrl} />
        )}
      </div>
      {canViewMembers(perms) ? <RenewalLiveAlerts /> : null}
      {canViewMembers(perms) ? <PinResetLiveAlerts /> : null}
      {canUsePhone(perms) ? <PhoneLiveAlerts /> : null}
      <SidebarInset>
        <header className="flex h-14 min-w-0 shrink-0 items-center gap-2 border-b px-4 print:hidden">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 h-4" />
          <span className="text-sm font-medium">{staff.orgName}</span>
          <Suspense fallback={<Skeleton className="h-8 w-40 rounded-lg" />}>
            <BranchSwitcherSlot staff={staff} />
          </Suspense>
        </header>
        {/* min-w-0 all the way down: the inset is a flex child, and without
            it any wide child -- a table that scrolls inside its own box, a
            long unbroken string -- sets the minimum width of the whole page
            and scrolls the layout sideways on a phone. */}
        <main className="flex min-w-0 flex-1 flex-col gap-4 p-4 print:p-0">{children}</main>
        <Suspense fallback={null}>
          <FlashToast />
        </Suspense>
      </SidebarInset>
    </SidebarProvider>
  )
}

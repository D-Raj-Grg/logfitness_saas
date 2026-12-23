import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Printer } from 'lucide-react'

import { BreadcrumbLabel } from '@/components/app/breadcrumb-label'
import { MemberAppAccess } from '@/components/members/member-app-access'
import { MemberAppLog } from '@/components/members/member-app-log'
import { MemberCardAccess } from '@/components/members/member-card-access'
import { historyTabFor } from '@/components/members/history-tab'
import { MemberHistoryTabs } from '@/components/members/member-history-tabs'
import { loadMemberActivity, MemberActivity } from '@/components/members/profile/activity'
import { MemberHeader } from '@/components/members/profile/header'
import { MemberVitals } from '@/components/members/profile/vitals'
import { VisitStrip } from '@/components/members/profile/visit-strip'
import { MemberRenewalRequests } from '@/components/members/member-renewal-requests'
import { MemberPinControls } from '@/components/members/member-pin-controls'
import { MemberActionPanel } from '@/components/memberships/member-action-panel'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { resolveBranchScope } from '@/lib/scope'
import { requirePermission } from '@/lib/auth'
import { latestVisitOn, listAttendance, listAttendanceForMember } from '@/lib/db/attendance'
import { listBranches } from '@/lib/db/branches'
import { listVisitDays } from '@/lib/db/member-activity'
import { countAttendanceForMember } from '@/lib/db/member-attendance'
import { listMemberCards, listUnassignedCardScans } from '@/lib/db/member-cards'
import { getMember, getMemberOverview } from '@/lib/db/members'
import { getMemberPinStatus } from '@/lib/db/member-pin'
import {
  listFreezesForMember,
  listInvoicesForMember,
  listMembershipsForMember,
} from '@/lib/db/memberships'
import { listNotificationsForMember } from '@/lib/db/notifications'
import { listPaymentsForMember } from '@/lib/db/payments'
import { listRenewalRequestsForMember } from '@/lib/db/renewal-requests'
import { memberPhotoUrl } from '@/lib/db/photos'
import { getFreezeEnabled, getTrackCheckOut } from '@/lib/db/orgs'
import { addDays, formatDate, formatMoney, isRealIsoDate, todayInTimezone } from '@/lib/format'
import { GENDER_LABELS } from '@/lib/members'
import { getMyPermissions } from '@/lib/permissions'

const ATTENDANCE_PAGE_SIZE = 25

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      {/* An email or a pasted address has no spaces to wrap at, and one of
          those is enough to widen the card past the screen. */}
      <dd className="text-sm break-words">
        {value ?? <span className="text-muted-foreground">--</span>}
      </dd>
    </div>
  )
}

export default async function MemberProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{
    invoice?: string
    action?: string
    tab?: string
    att_from?: string
    att_to?: string
    att_page?: string
  }>
}) {
  const [staff, { id }] = await Promise.all([requirePermission('members.view'), params])
  const perms = await getMyPermissions()
  const {
    invoice: soldInvoiceId,
    action,
    tab,
    att_from: rawFrom,
    att_to: rawTo,
    att_page: rawPage,
  } = await searchParams

  // The Attendance tab's own window and page. They live under their own names
  // so they cannot collide with ?action= or ?invoice=, and anything that is not
  // a real date or a positive page is ignored rather than trusted.
  let attFrom = isRealIsoDate(rawFrom) ? rawFrom : undefined
  let attTo = isRealIsoDate(rawTo) ? rawTo : undefined
  if (attFrom && !attTo) attTo = attFrom
  if (attTo && !attFrom) attFrom = attTo
  // A backwards range is a typo, not a question.
  if (attFrom && attTo && attFrom > attTo) [attFrom, attTo] = [attTo, attFrom]
  const attPage = Math.max(1, Math.floor(Number(rawPage)) || 1)
  const attendanceFiltered = Boolean(attFrom)

  // Opens on the tab a link asked for. Any date or page in the URL means the
  // reader is in the middle of looking at attendance, so stay there.
  const defaultTab = historyTabFor(tab, attendanceFiltered || Boolean(rawPage))

  // The member list's row menu links here for the membership forms. Anything
  // else in the parameter is ignored, and the panel re-checks the one that is
  // left against the member's actual state.
  const initialAction =
    action === 'renew' || action === 'pay' || action === 'freeze' || action === 'unfreeze'
      ? action
      : null

  // Each control shows with the key its Server Action checks.
  const canManage = perms.includes('members.edit')
  const canCards = perms.includes('cards.view')
  const canPin = perms.includes('members.pin')
  const canInvite = perms.includes('members.app_invite')
  const canSeeAccess = canCards || canPin || canInvite
  const today = todayInTimezone()

  // Everything that needs only the id starts at once. What needs the member row
  // (the photo, the phone the walk-in log matches on) chains off that one read,
  // so it starts the moment the row lands instead of after the slowest query.
  const memberPromise = getMember(id)
  const memberExtrasPromise = memberPromise.then((row) =>
    row
      ? Promise.all([memberPhotoUrl(row.photo_path), loadMemberActivity(id, row.phone)])
      : null
  )

  const [
    trackCheckOut,
    freezeEnabled,
    overview,
    member,
    memberships,
    invoices,
    payments,
    recentVisits,
    attendancePage,
    attendanceTotal,
    branches,
    messages,
    cards,
    cardScans,
    renewalRequests,
    pinStatus,
    freezes,
    visitDays,
    todayVisit,
    scope,
    memberExtras,
  ] = await Promise.all([
    getTrackCheckOut(staff.orgId),
    getFreezeEnabled(staff.orgId),
    getMemberOverview(id),
    memberPromise,
    listMembershipsForMember(id),
    listInvoicesForMember(id),
    listPaymentsForMember(id),
    // Only used to tell the action panel which memberships have been checked
    // in on -- the tab below reads its own, uncapped, filtered page.
    listAttendanceForMember(id),
    listAttendance({
      memberId: id,
      on: attFrom,
      to: attTo,
      page: attPage,
      pageSize: ATTENDANCE_PAGE_SIZE,
    }),
    // The true lifetime count. With no filter the page query's total already is
    // that, so only pay for a second count when a window narrows it.
    attendanceFiltered ? countAttendanceForMember(id) : Promise.resolve(null),
    listBranches(),
    listNotificationsForMember(id),
    // A failed card read must not take the whole profile down: null renders
    // the Access card row in an error state, and a failed inbox read is just
    // an empty picker (typing the UID still works).
    canCards ? listMemberCards(id).catch(() => null) : Promise.resolve([]),
    // The enrollment inbox only matters to someone who can assign a card. An
    // owner sees taps from every branch; anyone else, their own branches'.
    canCards
      ? listUnassignedCardScans(staff.role === 'owner' ? null : staff.branchIds).catch(() => [])
      : Promise.resolve([]),
    // Asks from the balance page. A failed read is an empty panel, not a 500.
    listRenewalRequestsForMember(id).catch(() => []),
    // A trainer cannot set PINs, so they are not shown the card. A failed read
    // is a card that says so, not a 500.
    canPin ? getMemberPinStatus(id).catch(() => null) : Promise.resolve(null),
    // Freeze history is a read-only tab; a failed read is an empty one.
    listFreezesForMember(id).catch(() => []),
    // Twelve weeks, for the visit calendar and the weekly habit.
    listVisitDays(id, addDays(today, -83)).catch(() => []),
    latestVisitOn(id, today).catch(() => null),
    resolveBranchScope({}, staff),
    memberExtrasPromise,
  ])

  if (!overview || !member || !memberExtras) notFound()
  const [photoUrl, activityExtras] = memberExtras

  // Days the current membership may still freeze for (0 = no Freeze button),
  // from membership_freeze_allowance via the overview: the setting, the
  // allowance copied at sale and "frozen once" all live in the database.
  const freezeDays = overview.freeze_available ?? 0
  // The freeze this membership already used, for the panel's Freeze line. An
  // open row is the freeze running now (shown as Frozen); a 0-day row was a
  // same-day mistake and does not count. Freezes before 2026-12-02 left no
  // row, only frozen_days.
  const currentMembership =
    memberships.find((row) => row.id === overview.current_membership_id) ?? null
  const usedFreezeRow = freezes.find(
    (row) => row.membership_id === currentMembership?.id && (row.days ?? 0) > 0
  )
  const freezeUsed = usedFreezeRow
    ? { days: usedFreezeRow.days ?? 0, frozenOn: usedFreezeRow.frozen_on as string | null }
    : currentMembership && currentMembership.frozen_days > 0
      ? { days: currentMembership.frozen_days, frozenOn: null }
      : null

  // Rendered from the row, never from the URL: ?invoice= only picks which of
  // this member's own invoices to acknowledge after a register-and-sell, so a
  // hand-edited link cannot put words on the page.
  const soldInvoice = soldInvoiceId
    ? (invoices.find((row) => row.id === soldInvoiceId) ?? null)
    : null

  const branchNames = Object.fromEntries(branches.map((branch) => [branch.id, branch.name]))
  const left = overview.status === 'left'
  const archived = Boolean(member.archived_at)
  // The SIM's inbox and call log stay behind the Phone permission.
  const seesPhone = perms.includes('phone.view')
  // Payments are branch-scoped below owner, so another branch's member would
  // show a partial total.
  const seesAllPayments =
    staff.role === 'owner' || staff.branchIds.includes(overview.home_branch_id)

  const activity = (
    <div className="flex flex-col gap-4 pt-2">
      <VisitStrip
        today={today}
        visitDays={visitDays}
        lastVisitOn={overview.last_visit_on}
        active={overview.status === 'active' && !archived}
        joinedOn={overview.joined_on}
      />
      <MemberActivity
        {...activityExtras}
        inbound={seesPhone ? activityExtras.inbound : []}
        calls={seesPhone ? activityExtras.calls : []}
        walkins={perms.includes('visitors.view') ? activityExtras.walkins : []}
        memberId={id}
        canEdit={canManage}
        today={today}
        payments={payments}
        memberships={memberships}
        freezes={freezes}
        messages={messages}
      />
    </div>
  )

  // Who they are and how they get in. It lives in the first tab rather than
  // above the history: it is reference, read when something needs checking, and
  // it was pushing the plan history below the fold on every visit.
  const profile = (
    <div className="flex flex-col gap-6 pt-2">
      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Detail label="Email" value={member.email} />
            <Detail
              label="Date of birth"
              value={member.date_of_birth ? formatDate(member.date_of_birth) : null}
            />
            <Detail label="Gender" value={member.gender ? GENDER_LABELS[member.gender] : null} />
            <Detail label="Address" value={member.address} />
            <Detail label="Profession" value={member.profession} />
            <Detail label="Blood group" value={member.blood_group} />
            <Detail
              label="Emergency contact"
              value={
                member.emergency_contact_name || member.emergency_contact_phone
                  ? [member.emergency_contact_name, member.emergency_contact_phone]
                      .filter(Boolean)
                      .join(' · ')
                  : null
              }
            />
            {member.notes ? (
              <div className="sm:col-span-2 lg:col-span-3">
                <Detail
                  label="Notes"
                  value={<span className="whitespace-pre-wrap">{member.notes}</span>}
                />
              </div>
            ) : null}
            {left && member.left_reason ? (
              <div className="sm:col-span-2 lg:col-span-3">
                <Detail label="Reason for leaving" value={member.left_reason} />
              </div>
            ) : null}
          </dl>
        </CardContent>
      </Card>

      {canSeeAccess ? (
        // App sign-in, its PIN and the door card are all "how does this
        // person get in", so they share one card and one rhythm instead of
        // three loose boxes.
        <Card>
          <CardHeader>
            <CardTitle>App &amp; door access</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col divide-y">
            {canInvite ? (
              <MemberAppAccess
                memberId={id}
                appInvitedAt={member.app_invited_at}
                appInvitedVia={member.app_invited_via}
                appFirstLoginAt={member.app_first_login_at}
                acceptedAt={member.accepted_at}
                hasAuthUser={Boolean(member.auth_user_id)}
              />
            ) : null}
            <MemberAppLog
              messages={messages}
              appInvitedAt={member.app_invited_at}
              appInvitedVia={member.app_invited_via}
              appFirstLoginAt={member.app_first_login_at}
              appLastLoginAt={member.app_last_login_at}
            />
            {canPin ? (
              <MemberPinControls
                memberId={id}
                fullName={overview.full_name}
                initialStatus={pinStatus}
                phone={overview.phone}
              />
            ) : null}
            {canCards ? (
              <MemberCardAccess
                memberId={id}
                cards={cards}
                scans={cardScans}
                cardNo={overview.card_no ?? null}
              />
            ) : null}
          </CardContent>
        </Card>
      ) : null}
    </div>
  )

  return (
    <div className="flex flex-col gap-6">
      <BreadcrumbLabel segment={id} label={overview.full_name} />
      <MemberHeader
        overview={overview}
        member={member}
        photoUrl={photoUrl}
        staff={staff}
        selectedBranchId={scope.options.length === 1 ? scope.options[0].id : scope.selectedId}
        perms={perms}
        todayVisit={todayVisit}
        initialSmsOpen={action === 'sms'}
      />

      <MemberVitals
        memberId={id}
        today={today}
        lastVisitOn={overview.last_visit_on}
        visitDays={visitDays}
        joinedOn={overview.joined_on}
        duePaisa={overview.due_paisa}
        oldestDueOn={overview.oldest_due_on}
        payments={perms.includes('payments.view') && seesAllPayments ? payments : undefined}
        membershipCount={memberships.filter((row) => !row.cancelled_at).length}
      />

      {archived ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/60 px-4 py-3 text-sm"
        >
          <span className="font-medium">Archived</span>
          <span className="text-muted-foreground">
            {member.archived_reason
              ? `${member.archived_reason} · hidden from the member list and search.`
              : 'Hidden from the member list and search. Nothing else has changed.'}
          </span>
        </div>
      ) : null}

      {soldInvoice ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/40 px-4 py-3 text-sm"
        >
          <span>
            {'Registered. Invoice '}
            <span className="font-mono">{soldInvoice.invoice_no}</span>
            {' raised for '}
            <span className="tabular-nums">{formatMoney(soldInvoice.total_paisa)}</span>
            {'. '}
            {(soldInvoice.due_paisa ?? 0) > 0
              ? `${formatMoney(soldInvoice.due_paisa ?? 0)} still due.`
              : 'Paid in full.'}
          </span>

          <Button
            size="sm"
            className="h-9 w-full sm:h-8 sm:w-auto"
            render={<Link href={`/invoices/${soldInvoice.id}/print`} target="_blank" />}
          >
            <Printer />
            Print invoice
          </Button>
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Stacked, the action panel comes first: renewing a plan or taking a
            payment is why the desk opened this record, and burying it under
            five tabs of history makes it a scroll away. On a wide screen it
            goes back to the right-hand column. */}
        <div className="order-2 flex min-w-0 flex-col gap-6 lg:order-1 lg:col-span-2">
          <MemberHistoryTabs
            memberships={memberships}
            invoices={invoices}
            payments={payments}
            freezes={freezes}
            attendance={attendancePage.rows}
            attendanceTotal={attendanceTotal ?? attendancePage.total}
            attendanceMatches={attendancePage.total}
            attendancePage={attendancePage.page}
            attendancePageSize={ATTENDANCE_PAGE_SIZE}
            attendanceFrom={attFrom ?? null}
            attendanceTo={attTo ?? null}
            today={today}
            memberId={id}
            trackCheckOut={trackCheckOut}
            // The tab state lives inside the component, so a link that changes
            // ?tab= or the window must remount it or the old tab stays open.
            key={`${defaultTab}:${attFrom ?? ''}:${attTo ?? ''}:${attendancePage.page}`}
            defaultTab={defaultTab}
            activity={activity}
            profile={profile}
            messages={messages}
            branchNames={branchNames}
          />
        </div>

        {/* The history beside it can run to dozens of rows; the panel follows
            the scroll on a wide screen so Renew and Record payment stay in
            reach. It is the top of the page on a phone, so nothing to pin. */}
        <div className="order-1 flex min-w-0 flex-col gap-4 lg:order-2 lg:col-span-1 lg:sticky lg:top-6 lg:self-start">
          {/* An ask from the balance page sits right above the Renew button
              that answers it. Past asks fold into one quiet line. */}
          <MemberRenewalRequests
            requests={renewalRequests}
            fullName={overview.full_name}
            canManage={canManage}
          />
          <MemberActionPanel
            member={overview}
            memberships={memberships}
            invoices={invoices}
            payments={payments}
            staff={staff}
            perms={perms}
            branches={branches}
            initialAction={initialAction}
            today={today}
            freezeDays={freezeDays}
            freezeEnabled={freezeEnabled}
            freezeUsed={freezeUsed}
            checkedInMembershipIds={[
              ...new Set(
                recentVisits
                  .map((visit) => visit.membership_id)
                  .filter((id): id is string => Boolean(id))
              ),
            ]}
          />
        </div>
      </div>
    </div>
  )
}

import Link from 'next/link'

import { MemberPhoto } from '@/components/members/member-photo'
import { MemberStatusBadge } from '@/components/members/member-status-badge'
import { MemberHeaderActions } from '@/components/members/profile/header-actions'
import { MemberPhotoButton } from '@/components/members/profile/photo-button'
import type { latestVisitOn } from '@/lib/db/attendance'
import type { MemberOverviewRow, MemberRow } from '@/lib/db/members'
import { formatDate, formatTime } from '@/lib/format'
import type { Permissions } from '@/lib/permissions'
import { normaliseMsisdn, telHref } from '@/lib/phone/format'
import type { CurrentStaff } from '@/lib/roles'

export type MemberHeaderProps = {
  overview: Pick<
    MemberOverviewRow,
    | 'id'
    | 'member_code'
    | 'full_name'
    | 'phone'
    | 'status'
    | 'home_branch_id'
    | 'home_branch_name'
    | 'joined_on'
    | 'left_on'
    | 'days_to_expiry'
    | 'membership_status'
    | 'has_membership_history'
  >
  member: Pick<
    MemberRow,
    | 'archived_at'
    | 'created_at'
    | 'photo_path'
    | 'date_of_birth'
    | 'address'
    | 'emergency_contact_name'
    | 'emergency_contact_phone'
  >
  photoUrl: string | null
  staff: Pick<CurrentStaff, 'staffId' | 'role' | 'branchIds'>
  /** Their latest visit today (latestVisitOn), or null. */
  todayVisit: Awaited<ReturnType<typeof latestVisitOn>>
  /** The branch picked with `?branch=`; null in the all-branches view. */
  selectedBranchId?: string | null
  perms: Permissions
  /** The members list links here with ?action=sms. */
  initialSmsOpen?: boolean
}

/** The picked branch, as at /check-in; else the home branch if the staff member covers it. */
function deskBranch(
  staff: MemberHeaderProps['staff'],
  homeBranchId: string,
  selectedBranchId: string | null | undefined
) {
  if (selectedBranchId) return selectedBranchId
  if (staff.role === 'owner' || staff.branchIds.includes(homeBranchId)) return homeBranchId
  return staff.branchIds[0] ?? null
}

/** Why this visit cannot be undone, or null. undo_check_in decides for real. */
function undoBlock(
  visit: NonNullable<MemberHeaderProps['todayVisit']>,
  staff: MemberHeaderProps['staff']
) {
  if (visit.method !== 'manual' || visit.device_id) return 'Came in by card or QR'
  if (visit.checked_out_at) return 'Already checked out'
  const senior = staff.role === 'owner' || staff.role === 'manager'
  if (!senior && visit.checked_in_by !== staff.staffId) return 'Checked in by someone else'
  return null
}

function contactLinks(phone: string) {
  const mobile = normaliseMsisdn(phone)
  if (mobile) return { tel: telHref(mobile), whatsapp: `https://wa.me/977${mobile}` }

  // Not a Nepali mobile: dial it as typed, and offer WhatsApp only when it
  // looks long enough to carry its own country code.
  const digits = phone.replace(/\D/g, '').replace(/^00/, '')
  return {
    tel: digits ? `tel:${phone.replace(/[^\d+]/g, '')}` : null,
    whatsapp: digits.length > 10 ? `https://wa.me/${digits}` : null,
  }
}

export function MemberHeader({
  overview,
  member,
  photoUrl,
  staff,
  selectedBranchId,
  perms,
  todayVisit,
  initialSmsOpen = false,
}: MemberHeaderProps) {
  const left = overview.status === 'left'
  const archived = Boolean(member.archived_at)
  const canEdit = perms.includes('members.edit')
  const links = contactLinks(overview.phone)
  const checkInBranchId =
    perms.includes('checkin.use') && !left && !archived
      ? deskBranch(staff, overview.home_branch_id, selectedBranchId)
      : null

  // Only the joining day is stored. The time is when the desk registered them,
  // which says nothing about a joining date typed in for another day.
  const joinedAt =
    formatDate(member.created_at) === formatDate(overview.joined_on)
      ? formatTime(member.created_at)
      : null

  const missing = [
    member.photo_path ? null : 'photo',
    member.emergency_contact_name || member.emergency_contact_phone
      ? null
      : 'emergency contact',
    member.date_of_birth ? null : 'date of birth',
    member.address ? null : 'address',
  ].filter(Boolean)

  return (
    <header className="flex flex-col gap-3">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex w-full min-w-0 items-start gap-3 sm:w-auto sm:flex-1 sm:basis-80">
          {canEdit ? (
            <MemberPhotoButton memberId={overview.id} name={overview.full_name} url={photoUrl} />
          ) : (
            <MemberPhoto url={photoUrl} name={overview.full_name} className="size-16 text-base" />
          )}
          <div className="flex min-w-0 flex-col gap-1 pt-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h1 className="text-xl font-semibold break-words sm:text-2xl">
                {overview.full_name}
              </h1>
              <MemberStatusBadge
                status={overview.status}
                daysToExpiry={overview.days_to_expiry}
                membershipStatus={overview.membership_status}
                hasMembershipHistory={overview.has_membership_history ?? true}
              />
            </div>
            <p className="text-sm text-muted-foreground">
              <span className="font-mono">{overview.member_code}</span>
              {' · '}
              <span className="tabular-nums select-all">{overview.phone}</span>
              {' · '}
              {overview.home_branch_name}
              {' · '}
              Joined {formatDate(overview.joined_on)}
              {joinedAt ? `, ${joinedAt}` : null}
              {left && overview.left_on ? ` · Left ${formatDate(overview.left_on)}` : null}
            </p>
            {canEdit && missing.length > 0 ? (
              <Link
                href={`/members/${overview.id}/edit`}
                className="w-fit text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline print:hidden"
              >
                Missing: {missing.join(' · ')}
              </Link>
            ) : null}
          </div>
        </div>

        <MemberHeaderActions
          memberId={overview.id}
          fullName={overview.full_name}
          checkInBranchId={checkInBranchId}
          todayVisit={
            todayVisit
              ? {
                  id: todayVisit.id,
                  time: formatTime(todayVisit.checked_in_at),
                  undoBlocked: undoBlock(todayVisit, staff),
                }
              : null
          }
          telHref={links.tel}
          whatsappHref={links.whatsapp}
          left={left}
          archived={archived}
          canMessage={perms.includes('members.message')}
          canEdit={canEdit}
          canDelete={perms.includes('members.delete')}
          initialSmsOpen={initialSmsOpen}
        />
      </div>
    </header>
  )
}

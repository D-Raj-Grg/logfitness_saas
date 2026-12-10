'use client'

import Link from 'next/link'
import { useState } from 'react'
import { MoreHorizontal } from 'lucide-react'

import {
  MemberRecordDialogs,
  MemberRecordMenuItems,
  type MemberRecordDialog,
} from '@/components/members/member-record-actions'
import { MemberMessageDialog } from '@/components/members/member-message-dialog'
import {
  MemberQuickEdit,
  type QuickEditBranch,
} from '@/components/members/member-quick-edit'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import type { MemberOverviewRow } from '@/lib/db/members'
import type { Permissions } from '@/lib/permissions'

/**
 * Everything the desk does to a member without opening their profile.
 *
 * The membership forms are links rather than dialogs on purpose: renewing,
 * taking a payment or freezing needs that member's memberships, invoices,
 * payments and the branch's plans, which is four queries per row and twenty
 * five rows a page. The profile already loads them, so the menu sends the
 * request there with `?action=` and the panel opens the same dialog on
 * arrival.
 */
export function MemberRowActions({
  row,
  branches,
  isOwner,
  perms,
}: {
  row: MemberOverviewRow
  /** Branches this staff member may move someone into, plus the member's own. */
  branches: QuickEditBranch[]
  isOwner: boolean
  /** The viewer's permission keys: each item shows only when its action would be allowed. */
  perms: Permissions
}) {
  const [quickEdit, setQuickEdit] = useState(false)
  const [message, setMessage] = useState(false)
  const [recordDialog, setRecordDialog] = useState<MemberRecordDialog>(null)

  const archived = Boolean(row.archived_at)
  const hasLeft = row.status === 'left'
  const profile = `/members/${row.id}`
  const canEdit = perms.includes('members.edit')
  const canMessage = perms.includes('members.message')
  const canCollect = perms.includes('payments.collect')
  const canFreeze = perms.includes('memberships.freeze')

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button variant="ghost" size="sm" aria-label={`Actions for ${row.full_name}`} />
          }
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem render={<Link href={profile} />}>View profile</DropdownMenuItem>
          {canEdit ? (
            <>
              <DropdownMenuItem onClick={() => setQuickEdit(true)}>Quick edit</DropdownMenuItem>
              <DropdownMenuItem render={<Link href={`${profile}/edit`} />}>
                Full edit
              </DropdownMenuItem>
            </>
          ) : null}

          {/* An archived member is off the floor: nothing to sell, take or
              freeze until someone restores them. */}
          {archived ? null : (
            <>
              <DropdownMenuSeparator />
              {hasLeft || !canCollect ? null : (
                <DropdownMenuItem render={<Link href={`${profile}?action=renew`} />}>
                  {row.current_plan_name || row.has_membership_history ? 'Renew plan' : 'Sell plan'}
                </DropdownMenuItem>
              )}
              {canCollect && row.due_paisa > 0 ? (
                <DropdownMenuItem render={<Link href={`${profile}?action=pay`} />}>
                  Record payment
                </DropdownMenuItem>
              ) : null}
              {/* member_overview.freeze_available: setting on, plan includes it,
                  not frozen before. */}
              {canFreeze &&
              (row.freeze_available ?? 0) > 0 &&
              row.membership_status === 'active' ? (
                <DropdownMenuItem render={<Link href={`${profile}?action=freeze`} />}>
                  Freeze membership
                </DropdownMenuItem>
              ) : null}
              {canFreeze && row.membership_status === 'frozen' ? (
                <DropdownMenuItem render={<Link href={`${profile}?action=unfreeze`} />}>
                  Unfreeze membership
                </DropdownMenuItem>
              ) : null}
              {/* A dialog rather than a link, unlike the membership forms
                  above: the wording costs one query when it opens, not four
                  per row while the list is being drawn. */}
              {canMessage ? (
                <DropdownMenuItem onClick={() => setMessage(true)}>Send SMS</DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                render={
                  <Link href={`/check-in?q=${encodeURIComponent(row.member_code)}`} />
                }
              >
                Check in
              </DropdownMenuItem>
            </>
          )}

          {canEdit || isOwner ? (
            <>
              <DropdownMenuSeparator />
              <MemberRecordMenuItems
                archived={archived}
                canArchive={canEdit}
                isOwner={isOwner}
                onSelect={setRecordDialog}
              />
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      {canEdit ? (
        <MemberQuickEdit
          member={{
            id: row.id,
            member_code: row.member_code,
            full_name: row.full_name,
            phone: row.phone,
            email: row.email,
            home_branch_id: row.home_branch_id,
          }}
          branches={branches}
          open={quickEdit}
          onOpenChange={setQuickEdit}
        />
      ) : null}

      {canMessage ? (
        <MemberMessageDialog
          memberId={row.id}
          fullName={row.full_name}
          open={message}
          onOpenChange={setMessage}
        />
      ) : null}

      <MemberRecordDialogs
        memberId={row.id}
        fullName={row.full_name}
        dialog={recordDialog}
        onDialogChange={setRecordDialog}
      />
    </>
  )
}

import Link from 'next/link'

import { PinResetRequestActions } from '@/components/members/pin-reset-request-actions'
import { RenewalRequestActions } from '@/components/members/renewal-request-actions'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { requirePermission } from '@/lib/auth'
import { cardLabel } from '@/lib/cards/card-no'
import {
  listPendingPinResetRequests,
  type PendingPinResetRequest,
} from '@/lib/db/pin-reset-requests'
import { getPinResetAutoSms } from '@/lib/db/orgs'
import { listPendingRenewalRequests, type PendingRenewalRequest } from '@/lib/db/renewal-requests'
import { formatDate, formatDateTime } from '@/lib/format'
import { getMyPermissions } from '@/lib/permissions'
import { relativeTimeLabel } from '@/lib/relative-time'
import { resolveBranchScope } from '@/lib/scope'

type SearchParams = Promise<{ [key: string]: string | string[] | undefined }>

/** "expired 3 days ago" / "expires today" / "12 days left", from the view. */
function expiryLabel(days: number | null) {
  if (days === null) return null
  if (days < 0) return days === -1 ? 'expired yesterday' : `expired ${-days} days ago`
  if (days === 0) return 'expires today'
  return days === 1 ? '1 day left' : `${days} days left`
}

function RequestRow({
  row,
  canRenew,
  canHandle,
}: {
  row: PendingRenewalRequest
  /** payments.collect: the Renew button opens the sale form. */
  canRenew: boolean
  /** members.edit: mark done / dismiss. */
  canHandle: boolean
}) {
  const member = row.member
  const name = member?.full_name ?? 'Member not readable'
  const expiry = expiryLabel(member?.days_to_expiry ?? null)
  // The phone typed on the page only earns a line when it is not the one on
  // the record: digits only on both sides, so "+977 98..." equals "98...".
  const typedPhone = row.phone?.replace(/[^0-9]/g, '') ?? ''
  const recordPhone = member?.phone.replace(/[^0-9]/g, '') ?? ''
  const showTyped = Boolean(row.phone) && !(recordPhone && recordPhone.endsWith(typedPhone))

  return (
    <TableRow>
      <TableCell>
        <div className="flex flex-col gap-0.5">
          <Link
            href={`/members/${row.member_id}`}
            className="font-medium underline-offset-4 hover:underline"
          >
            {name}
          </Link>
          <span className="flex flex-wrap gap-x-2 font-mono text-xs text-muted-foreground">
            {member ? <span>{member.member_code}</span> : null}
            {member?.card_no ? <span>{cardLabel(member.card_no)}</span> : null}
          </span>
        </div>
      </TableCell>
      <TableCell>
        <div className="flex flex-col gap-0.5 text-sm">
          {member ? <span className="tabular-nums">{member.phone}</span> : null}
          {showTyped ? (
            <span className="text-xs text-muted-foreground">
              Typed on the page: <span className="tabular-nums text-foreground">{row.phone}</span>
            </span>
          ) : null}
        </div>
      </TableCell>
      <TableCell className="max-w-56 text-sm break-words whitespace-normal">
        {row.note ?? <span className="text-muted-foreground">--</span>}
      </TableCell>
      <TableCell className="text-sm whitespace-nowrap">
        <span className="block">asked {row.request_count}×</span>
        <span
          className="block text-xs text-muted-foreground"
          title={formatDateTime(row.last_requested_at)}
        >
          last {relativeTimeLabel(row.last_requested_at) ?? formatDate(row.last_requested_at)}
        </span>
      </TableCell>
      <TableCell className="text-sm">
        {member?.current_plan_name ? (
          <>
            <span className="block">{member.current_plan_name}</span>
            {expiry ? (
              <span
                className={
                  (member.days_to_expiry ?? 0) < 0
                    ? 'block text-xs text-destructive'
                    : 'block text-xs text-muted-foreground'
                }
              >
                {expiry}
              </span>
            ) : null}
          </>
        ) : (
          <span className="text-muted-foreground">No plan</span>
        )}
      </TableCell>
      <TableCell className="text-right">
        <div className="flex flex-wrap items-center justify-end gap-2">
          {canRenew ? (
            <Button size="sm" render={<Link href={`/members/${row.member_id}?action=renew`} />}>
              Renew
            </Button>
          ) : null}
          {canHandle ? <RenewalRequestActions requestId={row.id} fullName={name} /> : null}
        </div>
      </TableCell>
    </TableRow>
  )
}

/** One member who asked the app for a new PIN. */
function PinResetRow({
  row,
  canReset,
}: {
  row: PendingPinResetRequest
  /** members.pin: send or dismiss a PIN reset. */
  canReset: boolean
}) {
  const member = row.member
  const name = member?.full_name ?? 'Member not readable'

  return (
    <TableRow>
      <TableCell>
        <div className="flex flex-col gap-0.5">
          <Link
            href={`/members/${row.member_id}`}
            className="font-medium underline-offset-4 hover:underline"
          >
            {name}
          </Link>
          {member ? (
            <span className="font-mono text-xs text-muted-foreground">{member.member_code}</span>
          ) : null}
        </div>
      </TableCell>
      <TableCell className="font-mono text-sm">
        {member?.card_no ? (
          cardLabel(member.card_no)
        ) : (
          <span className="text-muted-foreground">--</span>
        )}
      </TableCell>
      <TableCell className="text-sm tabular-nums">
        {member?.phone || <span className="text-muted-foreground">No phone</span>}
      </TableCell>
      <TableCell className="text-sm whitespace-nowrap">
        <span className="block">asked {row.request_count}×</span>
        <span
          className="block text-xs text-muted-foreground"
          title={formatDateTime(row.last_requested_at)}
        >
          last {relativeTimeLabel(row.last_requested_at) ?? formatDate(row.last_requested_at)}
        </span>
      </TableCell>
      <TableCell className="text-right">
        <div className="flex flex-wrap items-center justify-end gap-2">
          {canReset ? (
            <PinResetRequestActions
              requestId={row.id}
              memberId={row.member_id}
              fullName={name}
              phone={member?.phone || null}
            />
          ) : null}
        </div>
      </TableCell>
    </TableRow>
  )
}

export default async function RenewalRequestsPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const staff = await requirePermission('members.view')
  const raw = await searchParams
  // The header's branch switcher narrows this list the way it narrows the
  // member list; RLS already keeps it to branches the caller covers.
  const scope = await resolveBranchScope(raw, staff)
  const [rows, pinRows, autoSms, perms] = await Promise.all([
    listPendingRenewalRequests(scope.branchIds),
    listPendingPinResetRequests(scope.branchIds),
    getPinResetAutoSms(staff.orgId).catch(() => false),
    getMyPermissions(),
  ])
  const canRenew = perms.includes('payments.collect')
  const canHandle = perms.includes('members.edit')
  const canReset = perms.includes('members.pin')

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Member requests</h1>
          <p className="text-sm text-muted-foreground">
            Renewals asked for on the card balance page and new PINs asked for in the app.
          </p>
        </div>
        <Button variant="outline" size="sm" render={<Link href="/members" />}>
          Back to members
        </Button>
      </div>

      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-lg font-semibold">Renewals</h2>
          <p className="text-sm text-muted-foreground">
            Members who tapped &ldquo;Request renewal&rdquo; on the card balance page. Renewing
            them at the desk closes the request by itself.
          </p>
        </div>

        {rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
            <p className="text-sm font-medium">No one is waiting.</p>
            <p className="text-sm text-muted-foreground">
              New requests from the balance page show up here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Member</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Note</TableHead>
                  <TableHead>Asked</TableHead>
                  <TableHead>Membership</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <RequestRow
                    key={row.id}
                    row={row}
                    canRenew={canRenew}
                    canHandle={canHandle}
                  />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <div>
          <h2 className="text-lg font-semibold">App PIN resets</h2>
          <p className="text-sm text-muted-foreground">
            Members who tapped &ldquo;Forgot your PIN?&rdquo; in the app. Sending or handing over
            a new PIN closes the request by itself.
            {autoSms
              ? ' Auto-send is on, so the ones listed here were not texted: no mobile, no SMS route, already texted today, a daily or hourly limit was reached, the text failed, or they asked before auto-send was on.'
              : null}
          </p>
        </div>

        {pinRows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-10 text-center">
            <p className="text-sm font-medium">No PIN requests.</p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Member</TableHead>
                  <TableHead>Card</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Asked</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pinRows.map((row) => (
                  <PinResetRow key={row.id} row={row} canReset={canReset} />
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </section>
    </div>
  )
}

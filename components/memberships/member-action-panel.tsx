'use client'

import Link from 'next/link'
import { useCallback, useState } from 'react'
import { Printer } from 'lucide-react'
import { toast } from 'sonner'

import { AuthFormMessage } from '@/components/auth/auth-form-message'
import {
  AdjustDatesForm,
  AdjustDiscountForm,
  CancelForm,
  FreezeForm,
  UnfreezeForm,
} from '@/components/memberships/membership-status-forms'
import { RecordPaymentForm } from '@/components/memberships/record-payment-form'
import { RefundForm } from '@/components/memberships/refund-form'
import { ReversePaymentForm } from '@/components/memberships/reverse-payment-form'
import { RenewForm } from '@/components/memberships/renew-form'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Separator } from '@/components/ui/separator'
import type { CurrentStaff } from '@/lib/auth'
import type { listBranches } from '@/lib/db/branches'
import type { MemberOverviewRow } from '@/lib/db/members'
import type {
  listInvoicesForMember,
  listMembershipsForMember,
} from '@/lib/db/memberships'
import type { listPaymentsForMember } from '@/lib/db/payments'
import { addDays, daysBetween, daysUntil, formatDate, formatDateTime, formatMoney } from '@/lib/format'
import {
  MEMBERSHIP_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  membershipStatusTone,
} from '@/lib/members'
import type { Permissions } from '@/lib/permissions'

type OpenDialog =
  | { kind: 'renew' }
  | { kind: 'pay' }
  | { kind: 'freeze' }
  | { kind: 'unfreeze' }
  | { kind: 'cancel' }
  | { kind: 'dates' }
  | { kind: 'discount' }
  | { kind: 'refund'; paymentId: string }
  | { kind: 'reverse'; paymentId: string }
  | null

/** What the panel says about the membership's freeze, in one short line. */
function freezeLine({
  status,
  allowance,
  available,
  enabled,
  used,
}: {
  status: string
  allowance: number
  available: number
  enabled: boolean
  used: { days: number; frozenOn: string | null } | null
}) {
  if (!enabled) return 'Turned off'
  if (allowance === 0) return 'Not on this plan'
  if (used) {
    const days = `${used.days} day${used.days === 1 ? '' : 's'}`
    return used.frozenOn ? `Used: ${days}, ${formatDate(used.frozenOn)}` : `Used: ${days}`
  }
  const length = Math.min(7, allowance)
  if (status === 'upcoming') return `${length} days, once it starts`
  return available > 0 ? `${available} day${available === 1 ? '' : 's'} available` : 'Used'
}

export function MemberActionPanel({
  member,
  memberships,
  invoices,
  payments,
  staff,
  perms,
  branches,
  checkedInMembershipIds,
  initialAction,
  today,
  freezeDays,
  freezeEnabled,
  freezeUsed,
}: {
  /** The owner's Settings switch, for the Freeze line's wording. */
  freezeEnabled: boolean
  /** The freeze this membership already used, if any (frozenOn null = before 2026-12-02). */
  freezeUsed: { days: number; frozenOn: string | null } | null
  /**
   * Days the current membership may freeze for; 0 hides Freeze. 0 when the
   * owner switched freezing off, the plan has no freeze days, or this
   * membership was frozen before. The RPC refuses all of those anyway.
   */
  freezeDays: number
  /** YYYY-MM-DD in the gym's time zone. */
  today: string
  member: MemberOverviewRow
  memberships: Awaited<ReturnType<typeof listMembershipsForMember>>
  invoices: Awaited<ReturnType<typeof listInvoicesForMember>>
  payments: Awaited<ReturnType<typeof listPaymentsForMember>>
  staff: CurrentStaff
  /** The viewer's resolved permission keys; each button shows only with its key. */
  perms: Permissions
  branches: Awaited<ReturnType<typeof listBranches>>
  /**
   * Memberships someone has already trained on. A start date that has visits
   * behind it is a fact about attendance, not a plan, so it stops moving.
   */
  checkedInMembershipIds: string[]
  /**
   * A dialog the member list asked for by link (`?action=renew`). The list row
   * cannot hold these forms itself -- they need this member's memberships,
   * invoices, payments and plans, which is four queries a row -- so the row
   * menu sends the request here, where the data already is.
   */
  initialAction?: 'renew' | 'pay' | 'freeze' | 'unfreeze' | null
}) {
  const [message, setMessage] = useState<
    { text: string; document: { href: string; label: string } } | null
  >(null)

  // One key per desk action, mirroring the Server Actions' requirePermission.
  const canCollect = perms.includes('payments.collect')
  const canRefund = perms.includes('payments.refund')
  const canReverse = perms.includes('payments.reverse')
  const canFreeze = perms.includes('memberships.freeze')
  const canCancel = perms.includes('memberships.cancel')
  // Free days and money off are the same decision wearing different clothes:
  // both give away something already sold, so both sit with the people who
  // answer for the branch's takings (memberships.adjust: owner and managers at
  // most). The RPCs refuse anyone else even if this slips.
  const canAdjustSale = perms.includes('memberships.adjust')
  const canAct = canCollect || canRefund || canReverse || canFreeze || canCancel || canAdjustSale
  const hasLeft = member.status === 'left'

  const current =
    memberships.find((row) => row.id === member.current_membership_id) ?? null
  // A lapsed member is a renewal, not a first sale: the plan has expired but
  // the history is still theirs.
  const isRenewal = current !== null || memberships.length > 0
  // The newest plan by end date, for prefilling a renewal. Cancelled ones do
  // not count: nobody continues from a plan that was voided.
  const lastMembership =
    memberships
      .filter((row) => row.status !== 'cancelled')
      .sort((x, y) => (y.end_date ?? '9999-12-31').localeCompare(x.end_date ?? '9999-12-31'))[0] ??
    null

  // The membership's own invoice, for the re-pricing dialog. No extra query:
  // invoices.membership_id is uniquely constrained, so there is at most one.
  const currentInvoice =
    invoices.find((invoice) => invoice.membership_id === current?.id) ?? null

  const canAdjustPrice =
    canAdjustSale &&
    current !== null &&
    current.status !== 'cancelled' &&
    currentInvoice !== null &&
    currentInvoice.status !== 'void' &&
    currentInvoice.discount_paisa < currentInvoice.subtotal_paisa

  const openInvoices = invoices
    .filter((invoice) => invoice.status !== 'void' && (invoice.due_paisa ?? 0) > 0)
    .map((invoice) => ({
      id: invoice.id,
      invoice_no: invoice.invoice_no,
      issued_on: invoice.issued_on,
      due_paisa: invoice.due_paisa ?? 0,
    }))

  const recentPayments = payments.slice(0, 5)

  // Owners sell anywhere; everyone else only where they work. Either way the
  // dialog opens on the most likely branch so a cash sale is not slowed down.
  const sellableBranches =
    staff.role === 'owner'
      ? branches
      : branches.filter((branch) => staff.branchIds.includes(branch.id))
  const defaultBranchId =
    staff.role === 'owner'
      ? member.home_branch_id
      : (sellableBranches[0]?.id ?? member.home_branch_id)

  // Opened on the first render rather than by an effect, so the dialog the
  // link asked for is there in the first paint. Only ever what the panel would
  // have offered anyway: a hand-edited ?action= cannot freeze a membership
  // that is not there, and a trainer cannot open a form their role has no
  // button for.
  const [open, setOpen] = useState<OpenDialog>(() => {
    if (!initialAction || !canAct) return null
    const allowed =
      initialAction === 'renew'
        ? canCollect && !hasLeft
        : initialAction === 'pay'
          ? canCollect && openInvoices.length > 0
          : initialAction === 'freeze'
            ? canFreeze && freezeDays > 0 && current?.status === 'active'
            : canFreeze && current?.status === 'frozen'
    return allowed ? { kind: initialAction } : null
  })

  const closeWith = useCallback(
    (text: string, document?: { href: string; label: string }) => {
      // Longer results (new dates, freeze terms) get time to be read.
      toast.success(text, { duration: text.length > 60 ? 10000 : undefined })
      // Only an outcome with something to print stays on the page.
      setMessage(document ? { text, document } : null)
      setOpen(null)
    },
    []
  )

  const pausedDays = current?.frozen_on ? Math.max(-daysUntil(current.frozen_on), 0) : 0
  // A booked freeze knows its length; an old open-ended one only knows how
  // long it has run so far.
  const plannedDays =
    current?.frozen_on && current.frozen_until
      ? daysBetween(current.frozen_on, current.frozen_until)
      : null
  const daysToResume = current?.frozen_until ? Math.max(daysBetween(today, current.frozen_until), 0) : null

  const refundTarget =
    open?.kind === 'refund'
      ? (payments.find((payment) => payment.id === open.paymentId) ?? null)
      : null

  const reverseTarget =
    open?.kind === 'reverse'
      ? (payments.find((payment) => payment.id === open.paymentId) ?? null)
      : null

  function dialogChange(isOpen: boolean) {
    if (!isOpen) setOpen(null)
  }


  return (
    <div className="flex flex-col gap-4">
      {message ? (
        <div className="flex flex-col gap-2">
          <AuthFormMessage notice={message.text} />
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            render={<Link href={message.document.href} target="_blank" />}
          >
            <Printer />
            {message.document.label}
          </Button>
        </div>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Current plan</CardTitle>
          {hasLeft || !current ? (
            <CardDescription>
              {hasLeft
                ? 'This member has left.'
                : isRenewal
                  ? 'No active plan'
                  : 'No plan on the books yet'}
            </CardDescription>
          ) : null}
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm">
          {current ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{current.plan_name}</span>
                <Badge variant={membershipStatusTone(current.status)}>
                  {MEMBERSHIP_STATUS_LABELS[current.status]}
                </Badge>
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 [&>dd]:text-right [&>dd]:tabular-nums">
                <dt className="text-muted-foreground">Branch</dt>
                <dd>{branches.find((b) => b.id === current.branch_id)?.name ?? 'Unknown'}</dd>
                <dt className="text-muted-foreground">Starts</dt>
                <dd>{formatDate(current.start_date)}</dd>
                <dt className="text-muted-foreground">Ends</dt>
                <dd>{current.end_date ? formatDate(current.end_date) : 'Until sessions run out'}</dd>
                {current.plan_type === 'session_pack' ? (
                  <>
                    <dt className="text-muted-foreground">Sessions left</dt>
                    <dd>
                      {current.sessions_remaining ?? 0} of {current.sessions_total ?? 0}
                    </dd>
                  </>
                ) : (
                  <>
                    <dt className="text-muted-foreground">Days left</dt>
                    <dd>
                      {current.status === 'frozen'
                        ? current.frozen_until && plannedDays !== null
                          ? `Frozen ${plannedDays} day${plannedDays === 1 ? '' : 's'}, ${daysToResume} left`
                          : `Frozen ${pausedDays} day${pausedDays === 1 ? '' : 's'}`
                        : member.days_to_expiry === null
                          ? '--'
                          : member.days_to_expiry < 0
                            ? `Expired ${-member.days_to_expiry} day${member.days_to_expiry === -1 ? '' : 's'} ago`
                            : member.days_to_expiry}
                    </dd>
                  </>
                )}
                {current.status === 'frozen' && current.frozen_until ? (
                  <>
                    <dt className="text-muted-foreground">Resumes</dt>
                    <dd>{formatDate(current.frozen_until)}</dd>
                  </>
                ) : null}
                {current.plan_type === 'time' && current.status !== 'frozen' ? (
                  <>
                    <dt className="text-muted-foreground">Freeze</dt>
                    <dd className={freezeDays > 0 ? '' : 'text-muted-foreground'}>
                      {freezeLine({
                        status: current.status,
                        allowance: current.freeze_days,
                        available: freezeDays,
                        enabled: freezeEnabled,
                        used: freezeUsed,
                      })}
                    </dd>
                  </>
                ) : null}
                <dt className="text-muted-foreground">Dues</dt>
                <dd className={member.due_paisa > 0 ? 'font-semibold text-destructive' : ''}>
                  {formatMoney(member.due_paisa)}
                </dd>
              </dl>
            </>
          ) : (
            <div className="flex flex-col gap-1">
              {lastMembership ? (
                <p>
                  <span className="font-medium">{lastMembership.plan_name}</span>
                  <span className="text-muted-foreground">
                    {lastMembership.end_date
                      ? ` ended ${formatDate(lastMembership.end_date)}`
                      : ' ended'}
                  </span>
                </p>
              ) : null}
              <p className="text-muted-foreground">
                {hasLeft
                  ? 'Reactivate the member before selling a membership.'
                  : isRenewal
                    ? 'Renew to put them back on a plan.'
                    : 'Sell a plan to get them started.'}
              </p>
            </div>
          )}

          {canAct ? (
            // Touch first: the same row of small desk buttons gets a taller
            // hit area on a phone, where this panel is the top of the page.
            <div className="flex flex-wrap gap-2 pt-1 [&_button]:h-9 sm:[&_button]:h-8">
              {canCollect && !hasLeft ? (
                <Button size="sm" onClick={() => setOpen({ kind: 'renew' })}>
                  {isRenewal ? 'Renew' : 'Sell plan'}
                </Button>
              ) : null}
              {canCollect && openInvoices.length > 0 ? (
                <Button size="sm" variant="outline" onClick={() => setOpen({ kind: 'pay' })}>
                  Record payment
                </Button>
              ) : null}
              {canFreeze && freezeDays > 0 && current?.status === 'active' ? (
                <Button size="sm" variant="outline" onClick={() => setOpen({ kind: 'freeze' })}>
                  Freeze
                </Button>
              ) : null}
              {canFreeze && current?.status === 'frozen' ? (
                <Button size="sm" variant="outline" onClick={() => setOpen({ kind: 'unfreeze' })}>
                  Unfreeze
                </Button>
              ) : null}
              {canAdjustSale && current && current.status !== 'cancelled' ? (
                <Button size="sm" variant="outline" onClick={() => setOpen({ kind: 'dates' })}>
                  Adjust dates
                </Button>
              ) : null}
              {canAdjustPrice ? (
                <Button size="sm" variant="outline" onClick={() => setOpen({ kind: 'discount' })}>
                  Adjust price
                </Button>
              ) : null}
              {canCancel && current && (current.status === 'active' || current.status === 'frozen') ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-destructive"
                  onClick={() => setOpen({ kind: 'cancel' })}
                >
                  Cancel
                </Button>
              ) : null}
            </div>
          ) : null}
        </CardContent>
      </Card>

      {openInvoices.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Open invoices</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2 text-sm">
            {openInvoices.map((invoice) => (
              <div key={invoice.id} className="flex items-center justify-between gap-2">
                <span>
                  <span className="font-medium">{invoice.invoice_no}</span>
                  <span className="block text-xs text-muted-foreground">
                    {formatDate(invoice.issued_on)}
                  </span>
                </span>
                <span className="font-semibold text-destructive">
                  {formatMoney(invoice.due_paisa)}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Recent payments</CardTitle>
          <CardDescription>Last {recentPayments.length} of {payments.length}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col text-sm">
          {recentPayments.length === 0 ? (
            <p className="text-muted-foreground">Nothing collected yet.</p>
          ) : (
            recentPayments.map((payment, index) => (
              <div key={payment.id}>
                {index > 0 ? <Separator className="my-2" /> : null}
                <div className="flex flex-col gap-0.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span
                      className={
                        payment.kind === 'payment'
                          ? 'font-medium tabular-nums'
                          : 'font-medium tabular-nums text-destructive'
                      }
                    >
                      {formatMoney(payment.amount_paisa)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {PAYMENT_METHOD_LABELS[payment.method]}
                      {payment.reference_no ? ` · ${payment.reference_no}` : ''}
                    </span>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {formatDateTime(payment.paid_at)}
                    {payment.collector?.full_name ? ` · ${payment.collector.full_name}` : ''}
                  </span>
                  {payment.kind !== 'payment' && payment.reason ? (
                    <span className="text-xs text-muted-foreground">
                      {payment.kind === 'refund' ? 'Refund' : 'Never received'}: {payment.reason}
                    </span>
                  ) : null}
                  {(canRefund || canReverse) && payment.kind === 'payment' && payment.amount_paisa > 0 ? (
                    // Under the line, not beside it: next to the amount two
                    // buttons squeeze the method and the date into a sliver.
                    <span className="-ml-2.5 flex items-center">
                      {canRefund ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          className="h-8 text-muted-foreground sm:h-6"
                          onClick={() => setOpen({ kind: 'refund', paymentId: payment.id })}
                        >
                          Refund
                        </Button>
                      ) : null}
                      {/* Money that never arrived is not money given back, so
                          the two are different buttons and different rows on
                          the drawer sheet. */}
                      {canReverse ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          className="h-8 text-muted-foreground sm:h-6"
                          onClick={() => setOpen({ kind: 'reverse', paymentId: payment.id })}
                        >
                          Not paid
                        </Button>
                      ) : null}
                    </span>
                  ) : null}
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {canAct ? (
        <>
          <Dialog open={open?.kind === 'renew'} onOpenChange={dialogChange}>
            <DialogContent className="sm:max-w-lg">
              <DialogHeader>
                <DialogTitle>{isRenewal ? 'Renew membership' : 'Sell a membership'}</DialogTitle>
                <DialogDescription>
                  {member.full_name} · {member.member_code}
                </DialogDescription>
              </DialogHeader>
              {open?.kind === 'renew' ? (
                <RenewForm
                  memberId={member.id}
                  branches={sellableBranches}
                  defaultBranchId={defaultBranchId}
                  isFirstMembership={memberships.length === 0}
                  lastMembership={lastMembership}
                  currentEndDate={
                    current && current.status !== 'cancelled' && current.status !== 'expired'
                      ? current.end_date
                      : null
                  }
                  onSuccess={closeWith}
                />
              ) : null}
            </DialogContent>
          </Dialog>

          <Dialog open={open?.kind === 'pay'} onOpenChange={dialogChange}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Record a payment</DialogTitle>
                <DialogDescription>
                  Against an open invoice for {member.full_name}.
                </DialogDescription>
              </DialogHeader>
              {open?.kind === 'pay' ? (
                <RecordPaymentForm
                  memberId={member.id}
                  invoices={openInvoices}
                  onSuccess={closeWith}
                />
              ) : null}
            </DialogContent>
          </Dialog>

          <Dialog open={open?.kind === 'freeze'} onOpenChange={dialogChange}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Freeze membership</DialogTitle>
                <DialogDescription>
                  Pauses the membership for {freezeDays} day{freezeDays === 1 ? '' : 's'}, once
                  per membership. It unfreezes on its own and the days are added to the end
                  date.
                </DialogDescription>
              </DialogHeader>
              {open?.kind === 'freeze' && current ? (
                <FreezeForm
                  memberId={member.id}
                  membershipId={current.id}
                  today={today}
                  days={freezeDays}
                  currentEndDate={current.end_date}
                  onSuccess={closeWith}
                />
              ) : null}
            </DialogContent>
          </Dialog>

          <AlertDialog open={open?.kind === 'unfreeze'} onOpenChange={dialogChange}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Unfreeze membership?</AlertDialogTitle>
                <AlertDialogDescription>
                  {current?.frozen_until
                    ? `It is booked to unfreeze on its own on ${formatDate(current.frozen_until)}. `
                    : ''}
                  {current?.end_date
                    ? `It has been frozen ${pausedDays} day${pausedDays === 1 ? '' : 's'}, so the end date will move from ${formatDate(current.end_date)} to ${formatDate(addDays(current.end_date, pausedDays))}.`
                    : 'The membership becomes active again immediately.'}
                </AlertDialogDescription>
              </AlertDialogHeader>
              {open?.kind === 'unfreeze' && current ? (
                <UnfreezeForm
                  memberId={member.id}
                  membershipId={current.id}
                  onSuccess={closeWith}
                  cancelButton={<AlertDialogCancel>Keep frozen</AlertDialogCancel>}
                />
              ) : null}
            </AlertDialogContent>
          </AlertDialog>

          <Dialog open={open?.kind === 'cancel'} onOpenChange={dialogChange}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Cancel membership</DialogTitle>
                <DialogDescription>
                  This closes the current plan. Money already taken stays on the
                  invoice; record a refund separately if any goes back.
                </DialogDescription>
              </DialogHeader>
              {open?.kind === 'cancel' && current ? (
                <CancelForm
                  memberId={member.id}
                  membershipId={current.id}
                  onSuccess={closeWith}
                />
              ) : null}
            </DialogContent>
          </Dialog>

          <Dialog open={open?.kind === 'dates'} onOpenChange={dialogChange}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Adjust membership dates</DialogTitle>
                <DialogDescription>
                  Start it later, or extend the end. The change is recorded on
                  the membership with the reason given.
                </DialogDescription>
              </DialogHeader>
              {open?.kind === 'dates' && current ? (
                <AdjustDatesForm
                  memberId={member.id}
                  membershipId={current.id}
                  currentStartDate={current.start_date}
                  currentEndDate={current.end_date}
                  canMoveStart={!checkedInMembershipIds.includes(current.id)}
                  onSuccess={closeWith}
                />
              ) : null}
            </DialogContent>
          </Dialog>

          <Dialog open={open?.kind === 'discount'} onOpenChange={dialogChange}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Adjust price</DialogTitle>
                <DialogDescription>
                  For a price agreed after the sale. The plan and what it was
                  billed at do not change; the discount and the invoice total
                  do, and the reason is recorded on the membership.
                </DialogDescription>
              </DialogHeader>
              {open?.kind === 'discount' && current && currentInvoice ? (
                <AdjustDiscountForm
                  memberId={member.id}
                  membershipId={current.id}
                  subtotalPaisa={currentInvoice.subtotal_paisa}
                  currentDiscountPaisa={currentInvoice.discount_paisa}
                  paidPaisa={currentInvoice.paid_paisa}
                  onSuccess={closeWith}
                />
              ) : null}
            </DialogContent>
          </Dialog>

          <Dialog open={open?.kind === 'reverse'} onOpenChange={dialogChange}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Payment never received</DialogTitle>
                <DialogDescription>
                  For an entry recorded in error -- the member said they would pay
                  and did not, or handed over less than was rung up. Nothing left
                  the drawer, so this is not a refund.
                </DialogDescription>
              </DialogHeader>
              {reverseTarget ? (
                <ReversePaymentForm
                  memberId={member.id}
                  payment={{
                    id: reverseTarget.id,
                    amount_paisa: reverseTarget.amount_paisa,
                    method: reverseTarget.method,
                    paid_at: reverseTarget.paid_at,
                  }}
                  onSuccess={closeWith}
                />
              ) : null}
            </DialogContent>
          </Dialog>

          <Dialog open={open?.kind === 'refund'} onOpenChange={dialogChange}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Refund payment</DialogTitle>
                <DialogDescription>
                  Never more than is still held against the invoice.
                </DialogDescription>
              </DialogHeader>
              {refundTarget ? (
                <RefundForm
                  memberId={member.id}
                  payment={{
                    id: refundTarget.id,
                    amount_paisa: refundTarget.amount_paisa,
                    method: refundTarget.method,
                    paid_at: refundTarget.paid_at,
                  }}
                  onSuccess={closeWith}
                />
              ) : null}
            </DialogContent>
          </Dialog>
        </>
      ) : null}
    </div>
  )
}

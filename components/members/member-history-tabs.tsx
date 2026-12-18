import Link from 'next/link'
import { Suspense } from 'react'
import { Printer } from 'lucide-react'

import { PendingContent, PendingLink, PendingNavScope } from '@/components/app/pending-nav'
import { DayRangePicker } from '@/components/attendance/day-range-picker'
import type { HistoryTab } from '@/components/members/history-tab'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ATTENDANCE_METHOD_LABELS, attendanceActorLabel, formatMinutesIn } from '@/lib/attendance'
import type { AttendanceDetailRow } from '@/lib/db/attendance'
import type {
  listFreezesForMember,
  listInvoicesForMember,
  listMembershipsForMember,
} from '@/lib/db/memberships'
import type { listNotificationsForMember, NotificationStatus } from '@/lib/db/notifications'
import type { listPaymentsForMember } from '@/lib/db/payments'
import { addDays, daysBetween, formatDate, formatDateTime, formatMoney, formatTime } from '@/lib/format'
import {
  INVOICE_STATUS_LABELS,
  MEMBERSHIP_STATUS_LABELS,
  PAYMENT_KIND_LABELS,
  PAYMENT_METHOD_LABELS,
  type InvoiceStatus,
  type MembershipStatus,
  type PaymentKind,
} from '@/lib/members'
import { NOTIFICATION_EVENTS, NOTIFICATION_STATUS_SHORT } from '@/lib/notifications/labels'
import { plainSendError } from '@/lib/notifications/plain-error'
import { cn } from '@/lib/utils'

type Memberships = Awaited<ReturnType<typeof listMembershipsForMember>>
type Invoices = Awaited<ReturnType<typeof listInvoicesForMember>>
type Payments = Awaited<ReturnType<typeof listPaymentsForMember>>
type Messages = Awaited<ReturnType<typeof listNotificationsForMember>>
type Freezes = Awaited<ReturnType<typeof listFreezesForMember>>

const MEMBERSHIP_TONE: Record<MembershipStatus, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  active: 'default',
  upcoming: 'outline',
  frozen: 'secondary',
  expired: 'destructive',
  cancelled: 'destructive',
}

const INVOICE_TONE: Record<InvoiceStatus, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  paid: 'default',
  partial: 'outline',
  unpaid: 'destructive',
  void: 'secondary',
}

/**
 * A payment is unremarkable, so it stays quiet. Money handed back is the
 * exception a reader scans for, and a reversal is a correction rather than a
 * loss -- outline, not red.
 */
const PAYMENT_KIND_TONE: Record<PaymentKind, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  payment: 'secondary',
  refund: 'destructive',
  reversal: 'outline',
}

/**
 * `skipped` is the gym deciding not to send, or a number nobody can deliver to.
 * It must not read as a failure, so it stays grey with `cancelled` -- the same
 * rule the notification log follows.
 */
const MESSAGE_TONE: Record<NotificationStatus, 'default' | 'secondary' | 'destructive' | 'outline'> = {
  sent: 'default',
  queued: 'outline',
  sending: 'outline',
  failed: 'destructive',
  cancelled: 'secondary',
  skipped: 'secondary',
}

/** Minutes between check-in and check-out; null while the visit is still open. */
function minutesIn(row: AttendanceDetailRow) {
  if (!row.checked_out_at) return null

  const ms = new Date(row.checked_out_at).getTime() - new Date(row.checked_in_at).getTime()
  if (!Number.isFinite(ms)) return null

  return ms / 60_000
}

function EmptyTab({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
      {children}
    </p>
  )
}

function AttendancePager({
  memberId,
  page,
  pages,
  from,
  to,
}: {
  memberId: string
  page: number
  pages: number
  from: string | null
  to: string | null
}) {
  function href(target: number) {
    const query = new URLSearchParams({ tab: 'attendance' })
    if (from) query.set('att_from', from)
    if (to) query.set('att_to', to)
    if (target > 1) query.set('att_page', String(target))
    return `/members/${memberId}?${query.toString()}`
  }

  return (
    <div className="flex items-center justify-between text-sm">
      {page > 1 ? (
        <PendingLink href={href(page - 1)} scroll className="underline-offset-4 hover:underline">
          ← Newer
        </PendingLink>
      ) : (
        <span />
      )}
      <span className="text-muted-foreground">
        Page {page} of {pages}
      </span>
      {page < pages ? (
        <PendingLink href={href(page + 1)} scroll className="underline-offset-4 hover:underline">
          Older →
        </PendingLink>
      ) : (
        <span />
      )}
    </div>
  )
}

export function MemberHistoryTabs({
  memberships,
  invoices,
  payments,
  attendance,
  attendanceTotal,
  attendanceMatches,
  trackCheckOut,
  attendancePage,
  attendancePageSize,
  attendanceFrom,
  attendanceTo,
  today,
  memberId,
  defaultTab = 'activity',
  activity,
  profile,
  messages,
  branchNames,
  freezes,
}: {
  memberships: Memberships
  invoices: Invoices
  payments: Payments
  /** Every freeze on record, newest first (history starts 2026-12-02). */
  freezes: Freezes
  /** One page of the member's check-ins, newest first. */
  attendance: AttendanceDetailRow[]
  /** Every check-in they have ever had, whatever the date filter says. */
  attendanceTotal: number
  /** How many match the date filter (equals the total with no filter). */
  attendanceMatches: number
  /** Off unless the gym records check-out: hides the Out and Duration columns. */
  trackCheckOut: boolean
  attendancePage: number
  attendancePageSize: number
  /** The filter window, or null for "all time". */
  attendanceFrom: string | null
  attendanceTo: string | null
  /** The gym's today, for the quick ranges and the picker's upper limit. */
  today: string
  memberId: string
  defaultTab?: HistoryTab
  /** What has happened with this member, rendered by the page. */
  activity: React.ReactNode
  /** The Details and app/door access cards, rendered by the page. */
  profile: React.ReactNode
  /** What this member has been told, by a sweep or by the desk. */
  messages: Messages
  branchNames: Record<string, string>
}) {
  // Refunds and reversals are stored negative, so the signed sum is what the
  // drawer actually kept.
  const netPaid = payments.reduce((sum, row) => sum + row.amount_paisa, 0)

  // Days already credited live on the memberships (frozen_days), which also
  // covers freezes from before the history table. A running freeze adds the
  // days it has paused so far.
  const creditedDays = memberships.reduce((sum, row) => sum + (row.frozen_days ?? 0), 0)
  const runningDays = memberships.reduce(
    (sum, row) =>
      row.status === 'frozen' && row.frozen_on
        ? sum + Math.max(daysBetween(row.frozen_on, today), 0)
        : sum,
    0
  )
  const totalFrozenDays = creditedDays + runningDays

  return (
    <Tabs defaultValue={defaultTab}>
      {/* Two rows of three on a phone, one row from `sm` up: every tab stays
          on screen without sideways scrolling. */}
      <TabsList className="grid w-full grid-cols-3 gap-1 rounded-3xl group-data-horizontal/tabs:h-auto sm:inline-flex sm:w-fit sm:gap-0 sm:rounded-full sm:group-data-horizontal/tabs:h-9 [&>button]:h-8 sm:[&>button]:h-[calc(100%-1px)]">
        <TabsTrigger value="activity">Activity</TabsTrigger>
        <TabsTrigger value="profile">Profile</TabsTrigger>
        <TabsTrigger value="plans">Plans</TabsTrigger>
        <TabsTrigger value="money">Money</TabsTrigger>
        <TabsTrigger value="attendance">Attendance ({attendanceTotal})</TabsTrigger>
        <TabsTrigger value="messages">Messages</TabsTrigger>
      </TabsList>

      <TabsContent value="activity">{activity}</TabsContent>

      <TabsContent value="profile">{profile}</TabsContent>

      <TabsContent value="plans">
        <div className="flex flex-col gap-6">
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Memberships</h3>
            {memberships.length === 0 ? (
              <EmptyTab>No memberships yet. Assign a plan from the Current plan panel.</EmptyTab>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Plan</TableHead>
                      <TableHead>Period</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="text-right">Sessions</TableHead>
                      <TableHead className="text-right">Price</TableHead>
                      <TableHead>Sold at</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {memberships.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="font-medium">{row.plan_name}</TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {formatDate(row.start_date)}
                          {' – '}
                          {row.end_date ? formatDate(row.end_date) : 'open'}
                        </TableCell>
                        <TableCell>
                          <Badge variant={MEMBERSHIP_TONE[row.status]}>
                            {MEMBERSHIP_STATUS_LABELS[row.status]}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {row.plan_type === 'session_pack'
                            ? `${row.sessions_remaining ?? 0} / ${row.sessions_total ?? 0}`
                            : '--'}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {formatMoney(row.price_paisa)}
                          {row.discount_paisa > 0 ? (
                            <span className="block text-xs text-muted-foreground">
                              -{formatMoney(row.discount_paisa)} off
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {branchNames[row.branch_id] ?? '--'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Freezes</h3>
            <FreezesTab freezes={freezes} totalFrozenDays={totalFrozenDays} today={today} />
          </section>
        </div>
      </TabsContent>

      <TabsContent value="money">
        <div className="flex flex-col gap-6">
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Payments</h3>
            {payments.length === 0 ? (
              <EmptyTab>No payments recorded.</EmptyTab>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                {/* Note text needs room to wrap, so the table states a width it
                    cannot shrink below and the container scrolls on a phone. */}
                <Table className="min-w-[820px]">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="whitespace-nowrap">When</TableHead>
                      <TableHead className="whitespace-nowrap">Type</TableHead>
                      <TableHead className="text-right whitespace-nowrap">Amount</TableHead>
                      <TableHead className="whitespace-nowrap">Method</TableHead>
                      <TableHead className="w-[280px]">Reason / note</TableHead>
                      <TableHead className="whitespace-nowrap">Collected by</TableHead>
                      <TableHead className="w-0" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {payments.map((row) => {
                      // Refunds and reversals are both negative; the label says
                      // which, because "given back" and "never arrived" are not the
                      // same event to anyone counting the drawer.
                      const refund = row.kind !== 'payment'
                      // A refund carries its reason, a payment carries the desk's
                      // note. One column, because a reader wants the same thing
                      // from both: why this row is here.
                      const note = row.reason ?? row.notes
                      return (
                        <TableRow key={row.id}>
                          <TableCell className="align-top whitespace-nowrap tabular-nums">
                            {formatDateTime(row.paid_at)}
                          </TableCell>
                          <TableCell className="align-top">
                            <Badge variant={PAYMENT_KIND_TONE[row.kind]}>
                              {PAYMENT_KIND_LABELS[row.kind]}
                            </Badge>
                          </TableCell>
                          <TableCell
                            className={cn(
                              'align-top text-right whitespace-nowrap tabular-nums',
                              refund ? 'font-medium text-destructive' : ''
                            )}
                          >
                            {/* A real minus sign, not a hyphen: it lines up with
                                the digits in tabular figures. */}
                            {refund ? '−' : ''}
                            {formatMoney(Math.abs(row.amount_paisa))}
                          </TableCell>
                          <TableCell className="align-top whitespace-nowrap">
                            {PAYMENT_METHOD_LABELS[row.method]}
                            {row.reference_no ? (
                              <span className="block font-mono text-xs text-muted-foreground">
                                {row.reference_no}
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell className="w-[280px] align-top text-sm break-words whitespace-normal text-muted-foreground">
                            {note ?? '--'}
                          </TableCell>
                          <TableCell className="align-top whitespace-nowrap text-muted-foreground">
                            {row.collector?.full_name ?? '--'}
                          </TableCell>
                          <TableCell className="align-top text-right">
                            <PrintLink
                              href={`/receipts/${row.id}/print`}
                              label={
                                row.kind === 'refund'
                                  ? 'Print refund receipt'
                                  : row.kind === 'reversal'
                                    ? 'Print reversal note'
                                    : 'Print receipt'
                              }
                            />
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                  {/* Rows that cancel each other out are the normal case here, so
                      the reader should not have to add five signed numbers to find
                      what the member actually paid. */}
                  <TableFooter>
                    <TableRow>
                      <TableCell colSpan={2} className="font-medium">
                        Net collected
                      </TableCell>
                      <TableCell className="text-right font-medium whitespace-nowrap tabular-nums">
                        {netPaid < 0 ? '−' : ''}
                        {formatMoney(Math.abs(netPaid))}
                      </TableCell>
                      <TableCell colSpan={4} className="text-xs text-muted-foreground">
                        {payments.length} {payments.length === 1 ? 'entry' : 'entries'}
                      </TableCell>
                    </TableRow>
                  </TableFooter>
                </Table>
              </div>
            )}
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-medium">Invoices</h3>
            {invoices.length === 0 ? (
              <EmptyTab>No invoices. One is raised when a plan is assigned.</EmptyTab>
            ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Invoice</TableHead>
                      <TableHead>Issued</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Paid</TableHead>
                      <TableHead className="text-right">Due</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="w-0" />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {invoices.map((row) => {
                      const due = row.due_paisa ?? Math.max(0, row.total_paisa - row.paid_paisa)
                      return (
                        <TableRow key={row.id}>
                          <TableCell className="font-mono text-xs">{row.invoice_no}</TableCell>
                          <TableCell className="whitespace-nowrap text-muted-foreground">
                            {formatDate(row.issued_on)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatMoney(row.total_paisa)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {formatMoney(row.paid_paisa)}
                          </TableCell>
                          <TableCell
                            className={cn(
                              'text-right tabular-nums',
                              due > 0 ? 'font-medium text-destructive' : 'text-muted-foreground'
                            )}
                          >
                            {due > 0 ? formatMoney(due) : '--'}
                          </TableCell>
                          <TableCell>
                            <Badge variant={INVOICE_TONE[row.status]}>
                              {INVOICE_STATUS_LABELS[row.status]}
                            </Badge>
                          </TableCell>
                          <TableCell className="text-right">
                            {row.status === 'void' ? null : (
                              <PrintLink
                                href={`/invoices/${row.id}/print`}
                                label="Print invoice"
                              />
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </section>
        </div>
      </TabsContent>

      <TabsContent value="attendance">
        {/* Its own scope: a new date range or page dims the visits in place
            from the click instead of the old list sitting there unchanged. */}
        <PendingNavScope>
          <div className="flex flex-col gap-4">
            <Suspense>
              <DayRangePicker
                on={attendanceFrom ?? today}
                to={attendanceTo ?? today}
                today={today}
                params={{
                  on: 'att_from',
                  to: 'att_to',
                  page: 'att_page',
                  fixed: { tab: 'attendance' },
                }}
              />
            </Suspense>

            <PendingContent className="flex flex-col gap-4">
              <p className="text-sm text-muted-foreground">
                {attendanceFrom && attendanceTo ? (
                  <>
                    <span className="font-medium text-foreground tabular-nums">
                      {attendanceMatches}
                    </span>{' '}
                    {attendanceMatches === 1 ? 'visit' : 'visits'}{' '}
                    {attendanceFrom === attendanceTo
                      ? `on ${formatDate(attendanceFrom)}`
                      : `between ${formatDate(attendanceFrom)} and ${formatDate(attendanceTo)}`}
                    . {attendanceTotal} in total.{' '}
                    <PendingLink
                      href={`/members/${memberId}?tab=attendance`}
                      className="underline-offset-4 hover:underline"
                    >
                      Show all
                    </PendingLink>
                  </>
                ) : (
                  <>
                    <span className="font-medium text-foreground tabular-nums">
                      {attendanceTotal}
                    </span>{' '}
                    {attendanceTotal === 1 ? 'visit' : 'visits'} in total. Pick dates to narrow it
                    down.
                  </>
                )}
              </p>

              {attendance.length === 0 ? (
                <EmptyTab>
                  {attendanceFrom
                    ? 'No check-ins in these dates. Try a wider range.'
                    : 'No check-ins recorded yet.'}
                </EmptyTab>
              ) : (
              <div className="overflow-x-auto rounded-lg border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>In</TableHead>
                      {trackCheckOut ? <TableHead>Out</TableHead> : null}
                      {trackCheckOut ? <TableHead>Duration</TableHead> : null}
                      <TableHead>Branch</TableHead>
                      <TableHead>Method</TableHead>
                      <TableHead>Checked in by</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {attendance.map((row) => {
                      const minutes = minutesIn(row)
                      return (
                        <TableRow key={row.id}>
                          <TableCell className="whitespace-nowrap">
                            {formatDate(row.attended_on)}
                            {row.is_override ? (
                              <span className="mt-1 block">
                                <Badge variant="secondary">Override</Badge>
                                {row.override_reason ? (
                                  <span className="block text-xs text-muted-foreground">
                                    {row.override_reason}
                                  </span>
                                ) : null}
                              </span>
                            ) : null}
                          </TableCell>
                          <TableCell className="whitespace-nowrap tabular-nums">
                            {formatTime(row.checked_in_at)}
                          </TableCell>
                          {trackCheckOut ? (
                            <TableCell className="whitespace-nowrap tabular-nums text-muted-foreground">
                              {row.checked_out_at ? formatTime(row.checked_out_at) : '--'}
                            </TableCell>
                          ) : null}
                          {trackCheckOut ? (
                            <TableCell className="whitespace-nowrap tabular-nums">
                              {minutes === null ? (
                                <span className="text-muted-foreground">In the gym</span>
                              ) : (
                                formatMinutesIn(minutes)
                              )}
                            </TableCell>
                          ) : null}
                          <TableCell className="text-muted-foreground">{row.branch_name}</TableCell>
                          <TableCell>{ATTENDANCE_METHOD_LABELS[row.method]}</TableCell>
                          <TableCell className="text-muted-foreground">
                            {attendanceActorLabel(row)}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
              )}

              {attendanceMatches > attendancePageSize ? (
                <AttendancePager
                  memberId={memberId}
                  page={attendancePage}
                  pages={Math.ceil(attendanceMatches / attendancePageSize)}
                  from={attendanceFrom}
                  to={attendanceTo}
                />
              ) : null}
            </PendingContent>
          </div>
        </PendingNavScope>
      </TabsContent>

      <TabsContent value="messages">
        {messages.length === 0 ? (
          <EmptyTab>
            Nothing has been sent to this member yet. Reminders go out on their
            own once a gateway is set up; Send SMS texts them now.
          </EmptyTab>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            {/*
              * A real min-width rather than a max-width on the message cell.
              * The table is `w-full`, and a max-width on a `td` in an
              * auto-layout table is ignored -- which is why 160 characters of
              * SMS ran straight through the To column and pushed Status off the
              * card. Stating a width the table cannot go below makes the
              * container scroll instead, and the message wraps inside its own
              * column.
              */}
            <Table className="min-w-[860px]">
              <TableHeader>
                <TableRow>
                  <TableHead className="whitespace-nowrap">When</TableHead>
                  <TableHead className="whitespace-nowrap">Reason</TableHead>
                  <TableHead className="w-[420px]">Message</TableHead>
                  <TableHead className="whitespace-nowrap">To</TableHead>
                  <TableHead className="whitespace-nowrap">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {messages.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="align-top text-sm whitespace-nowrap text-muted-foreground">
                      {formatDateTime(row.created_at)}
                    </TableCell>
                    <TableCell className="align-top text-sm whitespace-nowrap">
                      {NOTIFICATION_EVENTS[row.event]}
                    </TableCell>
                    <TableCell className="w-[420px] align-top text-sm break-words whitespace-normal text-muted-foreground">
                      {row.body}
                    </TableCell>
                    <TableCell className="align-top text-sm whitespace-nowrap tabular-nums">
                      {row.to_address}
                    </TableCell>
                    <TableCell className="align-top whitespace-nowrap">
                      <Badge variant={MESSAGE_TONE[row.status]}>
                        {NOTIFICATION_STATUS_SHORT[row.status]}
                      </Badge>
                      {/* Why it failed, in plain words; the gateway's own
                          text is in the tooltip. */}
                      {row.last_error ? (
                        <div
                          title={row.last_error}
                          className="mt-1 max-w-56 text-xs break-words whitespace-normal text-muted-foreground"
                        >
                          {plainSendError(row.last_error)}
                        </div>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </TabsContent>
    </Tabs>
  )
}

/**
 * Opens in a new tab so the profile stays where it was behind the print view.
 */
const FREEZE_ENDED_LABELS: Record<string, string> = {
  auto: 'Auto',
  staff: 'Unfrozen early',
  cancelled: 'Cancelled',
}

function freezeDays(row: Freezes[number], today: string) {
  if (row.resumed_on !== null) return row.days ?? 0
  return row.planned_until
    ? daysBetween(row.frozen_on, row.planned_until)
    : Math.max(daysBetween(row.frozen_on, today), 0)
}

/**
 * The numbers the desk is asked for, on one line: how many days this member has
 * been frozen in total, how many times, and whether they are frozen right now.
 * Days from before the history table existed are counted in the total and
 * called out, so the total never disagrees with the rows without saying why.
 */
function FreezeSummary({
  freezes,
  totalFrozenDays,
  today,
}: {
  freezes: Freezes
  totalFrozenDays: number
  today: string
}) {
  // Days the rows below account for so far: closed rows count what they
  // credited, an open row only what has elapsed (the total does the same).
  const rowDays = freezes.reduce(
    (sum, row) =>
      sum +
      (row.resumed_on !== null ? (row.days ?? 0) : Math.max(daysBetween(row.frozen_on, today), 0)),
    0
  )
  const earlierDays = Math.max(totalFrozenDays - rowDays, 0)
  const open = freezes.find((row) => row.resumed_on === null) ?? null

  return (
    <p className="text-sm text-muted-foreground">
      <span className="font-medium text-foreground tabular-nums">
        {totalFrozenDays} day{totalFrozenDays === 1 ? '' : 's'}
      </span>{' '}
      frozen in total · {freezes.length} freeze{freezes.length === 1 ? '' : 's'} on record ·{' '}
      {open ? (
        <span className="font-medium text-foreground">
          {open.planned_until
            ? `Frozen now, resumes ${formatDate(open.planned_until)} (${Math.max(daysBetween(today, open.planned_until), 0)} day${daysBetween(today, open.planned_until) === 1 ? '' : 's'} left)`
            : `Frozen now, ${freezeDays(open, today)} days so far, no end date, unfreeze by hand`}
        </span>
      ) : (
        'not frozen now'
      )}
      {earlierDays > 0
        ? `. Includes ${earlierDays} day${earlierDays === 1 ? '' : 's'} from freezes before 2 Dec 2026, not listed below`
        : null}
    </p>
  )
}

function FreezesTab({
  freezes,
  totalFrozenDays,
  today,
}: {
  freezes: Freezes
  totalFrozenDays: number
  today: string
}) {
  return (
    <div className="flex flex-col gap-4">
      <FreezeSummary freezes={freezes} totalFrozenDays={totalFrozenDays} today={today} />
      {freezes.length === 0 ? (
        <EmptyTab>
          No freezes on record. Freeze a membership from the Current plan panel.
        </EmptyTab>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Plan</TableHead>
                <TableHead>Frozen</TableHead>
                <TableHead>Resumes</TableHead>
                <TableHead className="text-right">Days</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Notes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {freezes.map((row) => {
                const ongoing = row.resumed_on === null
                const days = freezeDays(row, today)
                const resumes = row.resumed_on ?? row.planned_until
                return (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">
                      {row.membership?.plan_name ?? '--'}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground">
                      {formatDate(row.frozen_on)}
                      {!resumes ? ' – open' : resumes > row.frozen_on ? ` – ${formatDate(addDays(resumes, -1))}` : ''}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {resumes ? formatDate(resumes) : 'When unfrozen'}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {days}
                      {ongoing && row.planned_until ? (
                        <span className="block text-xs text-muted-foreground">
                          {Math.max(daysBetween(today, row.planned_until), 0)} left
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <Badge variant={ongoing ? 'secondary' : 'outline'}>
                        {ongoing ? 'Frozen now' : (FREEZE_ENDED_LABELS[row.ended_by ?? ''] ?? '--')}
                      </Badge>
                    </TableCell>
                    <TableCell className="max-w-56 truncate text-muted-foreground">
                      {row.notes ?? ''}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}

function PrintLink({ href, label }: { href: string; label: string }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      render={<Link href={href} target="_blank" />}
    >
      <Printer />
    </Button>
  )
}

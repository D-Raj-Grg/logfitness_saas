import Link from 'next/link'

import { ActivityEmpty } from '@/components/dashboard/activity-list'
import { ChartCard } from '@/components/dashboard/chart-card'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { invoicesForMemberships, recentMemberships } from '@/lib/db/memberships'
import { recentPayments } from '@/lib/db/payments'
import { formatDate, formatMoney, formatTime } from '@/lib/format'
import { PAYMENT_METHOD_LABELS } from '@/lib/members'
import { cn } from '@/lib/utils'

const ROWS = 8

/**
 * A sale and the money taken with it (possibly split across two methods) are
 * written in one transaction, so their times agree. A later instalment on the
 * same membership falls outside this window and appears as its own row.
 */
const SAME_MOMENT_MS = 60_000

type MemberRef = { full_name: string | null; member_code: string | null } | null
type NamedRef = { full_name: string | null } | null
type BranchRef = { name: string | null } | null
type MembershipRef = { plan_name: string | null } | null
type InvoiceRef = {
  invoice_no: string
  total_paisa: number
  paid_paisa: number
  due_paisa: number | null
  status: 'unpaid' | 'partial' | 'paid' | 'void'
} | null

type BadgeStyle = {
  label: string
  variant: 'default' | 'secondary' | 'destructive' | 'outline'
  className?: string
}

type ActivityTableRow = {
  key: string
  at: string
  href: string
  memberName: string
  memberCode: string | null
  type: BadgeStyle
  plan: string
  planDetail: string | null
  method: string | null
  reference: string | null
  status: BadgeStyle | null
  duePaisa: number
  staff: string | null
  branch: string | null
  amountLabel: string
  amountNote: string | null
  amountTone: 'normal' | 'muted' | 'destructive'
}

const PAID_BADGE: BadgeStyle = {
  label: 'Paid',
  variant: 'outline',
  className:
    'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300',
}

const PART_PAID_BADGE: BadgeStyle = {
  label: 'Part paid',
  variant: 'secondary',
  className: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200',
}

const UNPAID_BADGE: BadgeStyle = {
  label: 'Unpaid',
  variant: 'destructive',
}

const RECEIVED_BADGE: BadgeStyle = {
  label: 'Received',
  variant: 'secondary',
}

function unique(values: Array<string | null | undefined>) {
  const seen: string[] = []
  for (const value of values) {
    const trimmed = value?.trim()
    if (trimmed && !seen.includes(trimmed)) seen.push(trimmed)
  }
  return seen
}

/** Formats plain YYYY-MM-DD dates in UTC so they never shift by a day. */
function formatIsoDay(iso: string, withYear: boolean) {
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    ...(withYear ? { year: 'numeric' as const } : {}),
    timeZone: 'UTC',
  }).format(new Date(`${iso}T00:00:00Z`))
}

function formatPlanWindow(startDate: string, endDate: string | null) {
  if (!endDate) return `Starts ${formatIsoDay(startDate, true)}`
  const sameYear = startDate.slice(0, 4) === endDate.slice(0, 4)
  return `${formatIsoDay(startDate, !sameYear)} – ${formatIsoDay(endDate, !sameYear)}`
}

function saleStatus(args: {
  paidNow: number
  duePaisa: number
  invoiceStatus: 'unpaid' | 'partial' | 'paid' | 'void' | null
}): BadgeStyle {
  if (args.invoiceStatus === 'paid' || args.duePaisa <= 0) return PAID_BADGE
  if (args.paidNow > 0 || args.invoiceStatus === 'partial') return PART_PAID_BADGE
  return UNPAID_BADGE
}

/** Payments and memberships sold, in one scannable table, newest first. */
export async function LatestActivity({
  branchIds,
  showBranch = false,
}: {
  branchIds: string[] | null
  /** True when the viewer is looking across multiple branches at once. */
  showBranch?: boolean
}) {
  const [payments, sales] = await Promise.all([
    // Extra headroom because payments taken with a sale fold into that sale row.
    recentPayments({ branchIds, limit: ROWS * 3 }),
    recentMemberships({ branchIds, limit: ROWS }),
  ])

  const invoicesByMembership = await invoicesForMemberships(sales)
  const merged = new Set<string>()

  const saleRows: ActivityTableRow[] = sales.map((sale) => {
    const matched = payments.filter(
      (payment) =>
        payment.kind === 'payment' &&
        payment.membership_id === sale.id &&
        Math.abs(Date.parse(payment.paid_at) - Date.parse(sale.created_at)) < SAME_MOMENT_MS
    )
    for (const payment of matched) merged.add(payment.id)

    const invoice = invoicesByMembership[sale.id] ?? null
    const member = sale.member as MemberRef
    const seller = sale.seller as NamedRef
    const branch = sale.branch as BranchRef

    const signupNet = Math.max(0, sale.signup_fee_paisa - sale.signup_fee_waived_paisa)
    const fallbackTotal = sale.price_paisa - sale.discount_paisa + signupNet
    const totalPaisa = invoice ? invoice.total_paisa : fallbackTotal
    const paidNow = matched.reduce((sum, p) => sum + p.amount_paisa, 0)
    const duePaisa =
      invoice?.due_paisa !== null && invoice?.due_paisa !== undefined
        ? Math.max(0, invoice.due_paisa)
        : Math.max(0, totalPaisa - paidNow)

    const methods = unique(matched.map((p) => PAYMENT_METHOD_LABELS[p.method]))
    const refs = unique(matched.map((p) => p.reference_no))
    const collectors = unique(matched.map((p) => (p.collector as NamedRef)?.full_name))
    const staffNames = collectors.length > 0 ? collectors : unique([seller?.full_name])

    const paidLater = paidNow === 0 && invoice?.status === 'paid'
    const isShort = paidNow > 0 && paidNow < totalPaisa
    const discountPaisa = Math.max(0, sale.discount_paisa)

    const amountNote =
      paidNow === 0 && totalPaisa > 0
        ? `of ${formatMoney(totalPaisa)}`
        : isShort
          ? `of ${formatMoney(totalPaisa)}`
          : discountPaisa > 0
            ? `Saved ${formatMoney(discountPaisa)}`
            : null

    return {
      key: `sale-${sale.id}`,
      at: sale.created_at,
      href: `/members/${sale.member_id}`,
      memberName: member?.full_name?.trim() || 'Removed member',
      memberCode: member?.member_code ?? null,
      type: sale.previous_membership_id
        ? { label: 'Renewal', variant: 'outline' }
        : { label: 'New', variant: 'secondary' },
      plan: sale.plan_name,
      planDetail: formatPlanWindow(sale.start_date, sale.end_date),
      method: methods.length > 0 ? methods.join(' + ') : paidLater ? 'Paid later' : null,
      reference: refs.length > 0 ? refs.join(', ') : null,
      status: saleStatus({
        paidNow,
        duePaisa,
        invoiceStatus: invoice?.status ?? null,
      }),
      duePaisa: invoice?.status === 'paid' ? 0 : duePaisa,
      staff: staffNames.length > 0 ? staffNames.join(', ') : null,
      branch: branch?.name?.trim() || null,
      amountLabel: formatMoney(paidNow),
      amountNote,
      amountTone: paidNow === 0 ? 'muted' : 'normal',
    }
  })

  const paymentRows: ActivityTableRow[] = payments
    .filter((payment) => !merged.has(payment.id))
    .map((payment) => {
      const out = payment.kind !== 'payment'
      const member = payment.member as MemberRef
      const collector = payment.collector as NamedRef
      const branch = payment.branch as BranchRef
      const invoice = payment.invoice as InvoiceRef
      const membership = payment.membership as MembershipRef

      const duePaisa =
        !out && invoice?.due_paisa !== null && invoice?.due_paisa !== undefined
          ? Math.max(0, invoice.due_paisa)
          : 0

      const status: BadgeStyle | null = out
        ? null
        : invoice
          ? invoice.status === 'paid' || duePaisa === 0
            ? PAID_BADGE
            : PART_PAID_BADGE
          : RECEIVED_BADGE

      const planDetail = out
        ? payment.reason?.trim() || invoice?.invoice_no || null
        : invoice?.invoice_no || null

      return {
        key: `payment-${payment.id}`,
        at: payment.paid_at,
        href: `/members/${payment.member_id}`,
        memberName: member?.full_name?.trim() || 'Removed member',
        memberCode: member?.member_code ?? null,
        type:
          payment.kind === 'refund'
            ? { label: 'Refund', variant: 'destructive' }
            : payment.kind === 'reversal'
              ? { label: 'Never received', variant: 'destructive' }
              : { label: 'Payment', variant: 'outline' },
        plan: membership?.plan_name?.trim() || '—',
        planDetail,
        method: PAYMENT_METHOD_LABELS[payment.method],
        reference: payment.reference_no?.trim() || null,
        status,
        duePaisa,
        staff: collector?.full_name?.trim() || null,
        branch: branch?.name?.trim() || null,
        // Refunds and reversals are stored negative, so the sign is added once.
        amountLabel: `${out ? '−' : ''}${formatMoney(Math.abs(payment.amount_paisa))}`,
        amountNote:
          !out && invoice && duePaisa > 0 ? `of ${formatMoney(invoice.total_paisa)}` : null,
        amountTone: out ? 'destructive' : 'normal',
      }
    })

  const rows = [...saleRows, ...paymentRows]
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, ROWS)

  return (
    <ChartCard
      title="Latest activity"
      description={rows.length ? 'Payments and memberships sold' : 'Nothing recorded yet'}
      href="/payments"
      linkLabel="All payments"
    >
      {rows.length === 0 ? (
        <ActivityEmpty>No payments or memberships recorded yet.</ActivityEmpty>
      ) : (
        <div className="-mx-(--card-spacing) -mb-4 border-t">
          <Table className="[&_td:first-child]:pl-(--card-spacing) [&_td:last-child]:pr-(--card-spacing) [&_th:first-child]:pl-(--card-spacing) [&_th:last-child]:pr-(--card-spacing)">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="h-10 text-xs font-medium text-muted-foreground">
                  Member
                </TableHead>
                <TableHead className="h-10 text-xs font-medium text-muted-foreground">
                  Type
                </TableHead>
                <TableHead className="h-10 text-xs font-medium text-muted-foreground">
                  Plan
                </TableHead>
                <TableHead className="h-10 text-xs font-medium text-muted-foreground">
                  Method
                </TableHead>
                <TableHead className="h-10 text-xs font-medium text-muted-foreground">
                  Status
                </TableHead>
                <TableHead className="h-10 text-xs font-medium text-muted-foreground">
                  {showBranch ? 'Staff / Branch' : 'Staff'}
                </TableHead>
                <TableHead className="h-10 text-xs font-medium text-muted-foreground">
                  When
                </TableHead>
                <TableHead className="h-10 text-right text-xs font-medium text-muted-foreground">
                  Amount
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.key}>
                  <TableCell>
                    <Link
                      href={row.href}
                      className="block font-medium underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {row.memberName}
                    </Link>
                    {row.memberCode ? (
                      <span className="block font-mono text-xs text-muted-foreground">
                        {row.memberCode}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    <Badge variant={row.type.variant} className={row.type.className}>
                      {row.type.label}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <span className="block">{row.plan}</span>
                    {row.planDetail ? (
                      <span
                        className="block max-w-[200px] truncate text-xs text-muted-foreground"
                        title={row.planDetail}
                      >
                        {row.planDetail}
                      </span>
                    ) : null}
                  </TableCell>
                  <TableCell>
                    {row.method ? (
                      <>
                        <span className="block">{row.method}</span>
                        {row.reference ? (
                          <span
                            className="block max-w-[140px] truncate font-mono text-xs text-muted-foreground"
                            title={row.reference}
                          >
                            {row.reference}
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {row.status ? (
                      <>
                        <Badge variant={row.status.variant} className={row.status.className}>
                          {row.status.label}
                        </Badge>
                        {row.duePaisa > 0 ? (
                          <span className="mt-0.5 block text-xs font-medium tabular-nums text-destructive">
                            {formatMoney(row.duePaisa)} due
                          </span>
                        ) : null}
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {row.staff ? (
                      <span className="block">{row.staff}</span>
                    ) : (
                      <span className="block text-muted-foreground">—</span>
                    )}
                    {showBranch && row.branch ? (
                      <span className="block text-xs text-muted-foreground">{row.branch}</span>
                    ) : null}
                  </TableCell>
                  <TableCell className="tabular-nums">
                    <span className="block">{formatDate(row.at)}</span>
                    <span className="block text-xs text-muted-foreground">
                      {formatTime(row.at)}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    <span
                      className={cn(
                        'block font-medium',
                        row.amountTone === 'destructive' && 'text-destructive',
                        row.amountTone === 'muted' && 'text-muted-foreground'
                      )}
                    >
                      {row.amountLabel}
                    </span>
                    {row.amountNote ? (
                      <span className="block text-xs text-muted-foreground">{row.amountNote}</span>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </ChartCard>
  )
}

import {
  ActivityEmpty,
  ActivityList,
  ActivityRow,
} from '@/components/dashboard/activity-list'
import { ChartCard } from '@/components/dashboard/chart-card'
import { recentMemberships } from '@/lib/db/memberships'
import { recentPayments } from '@/lib/db/payments'
import { formatDate, formatMoney, formatTime } from '@/lib/format'
import { PAYMENT_METHOD_LABELS } from '@/lib/members'

const ROWS = 8

/**
 * A sale and the money taken with it are written in one transaction, so their
 * times agree. A later instalment on the same membership falls outside this.
 */
const SAME_MOMENT_MS = 60_000

type Named = { full_name: string | null } | null

function nameOf(member: Named) {
  return member?.full_name?.trim() || 'Removed member'
}

function when(at: string) {
  return `${formatDate(at)} ${formatTime(at)}`
}

/** Payments and memberships sold, in one list, newest first. */
export async function LatestActivity({ branchIds }: { branchIds: string[] | null }) {
  const [payments, sales] = await Promise.all([
    // Twice the rows: some of these fold into their sale.
    recentPayments({ branchIds, limit: ROWS * 2 }),
    recentMemberships({ branchIds, limit: ROWS }),
  ])

  const merged = new Set<string>()

  const saleRows = sales.map((sale) => {
    const paid = payments.find(
      (payment) =>
        payment.kind === 'payment' &&
        payment.membership_id === sale.id &&
        Math.abs(Date.parse(payment.paid_at) - Date.parse(sale.created_at)) < SAME_MOMENT_MS
    )
    if (paid) merged.add(paid.id)

    const what = `${sale.previous_membership_id ? 'Renewed' : 'New'} · ${sale.plan_name}`

    return {
      key: `sale-${sale.id}`,
      at: sale.created_at,
      href: `/members/${sale.member_id}`,
      title: nameOf(sale.member as Named),
      subtitle: paid
        ? `${what} · ${PAYMENT_METHOD_LABELS[paid.method]} · ${when(sale.created_at)}`
        : `${what} · ${when(sale.created_at)}`,
      value: formatMoney(paid ? paid.amount_paisa : sale.price_paisa - sale.discount_paisa),
      // Says whether the figure is money received or only the price.
      note: paid ? 'paid' : 'plan price',
      emphasis: false,
    }
  })

  const paymentRows = payments
    .filter((payment) => !merged.has(payment.id))
    .map((payment) => {
      const out = payment.kind !== 'payment'
      return {
        key: `payment-${payment.id}`,
        at: payment.paid_at,
        href: `/members/${payment.member_id}`,
        title: nameOf(payment.member as Named),
        subtitle: `${PAYMENT_METHOD_LABELS[payment.method]} · ${when(payment.paid_at)}`,
        // Refunds and reversals are stored negative, so the sign is added once.
        value: `${out ? '−' : ''}${formatMoney(Math.abs(payment.amount_paisa))}`,
        note:
          payment.kind === 'refund'
            ? 'refund'
            : payment.kind === 'reversal'
              ? 'never received'
              : 'payment',
        emphasis: out,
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
        <ActivityList>
          {rows.map((row) => (
            <ActivityRow
              key={row.key}
              href={row.href}
              title={row.title}
              subtitle={row.subtitle}
              value={row.value}
              note={row.note}
              emphasis={row.emphasis}
            />
          ))}
        </ActivityList>
      )}
    </ChartCard>
  )
}

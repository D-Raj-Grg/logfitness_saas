import { BarList } from '@/components/reports/bar-list'
import type { dailyCollection } from '@/lib/db/payments'
import { formatMoney } from '@/lib/format'
import { PAYMENT_METHOD_LABELS } from '@/lib/members'

type Row = Awaited<ReturnType<typeof dailyCollection>>[number]

/** Net money and transaction count per group, biggest first. */
function rank(rows: Row[], key: (row: Row) => string, label: (row: Row) => string) {
  const groups = new Map<string, { label: string; paisa: number; count: number }>()

  for (const row of rows) {
    const group = groups.get(key(row)) ?? { label: label(row), paisa: 0, count: 0 }
    group.paisa += row.amount_paisa
    group.count += row.txn_count
    groups.set(key(row), group)
  }

  return [...groups.values()]
    .sort((a, b) => b.paisa - a.paisa)
    .map((group) => ({
      label: group.label,
      value: group.paisa,
      display: formatMoney(group.paisa),
      hint: `${group.count} txn${group.count === 1 ? '' : 's'}`,
    }))
}

/**
 * Where the net came from, across every branch in scope. A list of one is left
 * out: it would only be the "Net collected" tile again.
 */
export function CollectionBreakdown({ rows }: { rows: Row[] }) {
  const lists = [
    {
      title: 'By method',
      items: rank(
        rows,
        (row) => row.method,
        (row) => PAYMENT_METHOD_LABELS[row.method]
      ),
    },
    {
      title: 'By staff',
      items: rank(
        rows,
        (row) => row.staff_id,
        (row) => row.staff_name
      ),
    },
  ].filter((list) => list.items.length > 1)

  if (lists.length === 0) return null

  return (
    <div className="grid items-start gap-6 md:grid-cols-2 print:grid-cols-2">
      {lists.map((list) => (
        <section key={list.title} className="flex break-inside-avoid flex-col gap-2">
          <h2 className="text-base font-semibold">{list.title}</h2>
          <BarList items={list.items} />
        </section>
      ))}
    </div>
  )
}

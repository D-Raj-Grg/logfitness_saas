import { StatTile } from '@/components/app/stat-tile'
import { BarList } from '@/components/reports/bar-list'
import { ABSENCE_BANDS } from '@/lib/attendance'
import { formatMoney } from '@/lib/format'

/** The same week the dashboard and the member badge call "expiring". */
const EXPIRING_DAYS = 7

type Row = { band: string; due_paisa: number; days_to_expiry: number | null }

const expiringSoon = (row: Row) =>
  row.days_to_expiry !== null && row.days_to_expiry >= 0 && row.days_to_expiry <= EXPIRING_DAYS

const sumDue = (rows: Row[]) => rows.reduce((sum, row) => sum + row.due_paisa, 0)

/** What is at stake in the absent list: money still owed, and renewals about to be missed. */
export function AbsentInsights({ rows }: { rows: Row[] }) {
  const owing = rows.filter((row) => row.due_paisa > 0)
  const expiring = rows.filter(expiringSoon).length

  const bands = ABSENCE_BANDS.map((band) => {
    const inBand = rows.filter((row) => row.band === band)
    const due = sumDue(inBand)
    const soon = inBand.filter(expiringSoon).length
    return {
      label: band,
      value: inBand.length,
      display: `${inBand.length} member${inBand.length === 1 ? '' : 's'}`,
      hint: [due > 0 ? `${formatMoney(due)} owed` : null, soon > 0 ? `${soon} expiring` : null]
        .filter(Boolean)
        .join(' · '),
    }
  })

  return (
    <div className="grid break-inside-avoid gap-6 lg:grid-cols-[2fr_1fr] print:grid-cols-[2fr_1fr]">
      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">How long they have been gone</h2>
        <BarList items={bands} />
      </section>
      <div className="grid content-start gap-3 sm:grid-cols-2 lg:grid-cols-1 print:grid-cols-1">
        <StatTile
          label="Dues among them"
          value={formatMoney(sumDue(owing))}
          className={owing.length > 0 ? 'text-destructive' : undefined}
          hint={`${owing.length} of ${rows.length} owe money`}
        />
        <StatTile
          label="Expiring soon"
          value={String(expiring)}
          hint={`membership ends within ${EXPIRING_DAYS} days`}
        />
      </div>
    </div>
  )
}

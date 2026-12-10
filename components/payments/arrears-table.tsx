import Link from 'next/link'

import {
  ARREARS_BUCKETS,
  isArrearsBucket,
  type ArrearsBucket,
} from '@/components/payments/arrears-buckets'
import { StatTile } from '@/components/app/stat-tile'
import { BarList } from '@/components/reports/bar-list'
import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { arrearsReport } from '@/lib/db/payments'
import { formatDate, formatMoney } from '@/lib/format'

type Row = Awaited<ReturnType<typeof arrearsReport>>[number]

/** Older debt is less likely to come in, so the tone escalates with age. */
const BUCKET_TONE: Record<ArrearsBucket, { variant: 'outline' | 'secondary' | 'destructive'; className?: string }> = {
  '0-30': { variant: 'outline' },
  '31-60': { variant: 'secondary', className: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-200' },
  '61-90': { variant: 'destructive' },
  '90+': { variant: 'destructive', className: 'bg-destructive text-white dark:bg-destructive' },
}

export function BucketBadge({ bucket }: { bucket: string }) {
  const tone = isArrearsBucket(bucket) ? BUCKET_TONE[bucket] : BUCKET_TONE['0-30']
  return (
    <Badge variant={tone.variant} className={tone.className}>
      {bucket} days
    </Badge>
  )
}

export function ArrearsTable({
  rows,
  allRows,
}: {
  /** Rows after the bucket filter -- what the table shows. */
  rows: Row[]
  /** Rows before it -- what the summary tiles count. */
  allRows: Row[]
}) {
  const totalOutstanding = allRows.reduce((sum, row) => sum + row.due_paisa, 0)
  const bucketCounts = Object.fromEntries(
    ARREARS_BUCKETS.map((bucket) => [
      bucket,
      allRows.filter((row) => row.bucket === bucket).length,
    ])
  ) as Record<ArrearsBucket, number>

  const ageing = ARREARS_BUCKETS.map((bucket) => {
    const paisa = allRows
      .filter((row) => row.bucket === bucket)
      .reduce((sum, row) => sum + row.due_paisa, 0)
    return {
      label: `${bucket} days`,
      value: paisa,
      display: formatMoney(paisa),
      hint: `${Math.round((100 * paisa) / Math.max(totalOutstanding, 1))}%`,
    }
  })

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 print:grid-cols-5">
        <StatTile
          label="Total outstanding"
          value={formatMoney(totalOutstanding)}
          className="text-destructive"
          hint={`${allRows.length} member${allRows.length === 1 ? '' : 's'}`}
        />
        {ARREARS_BUCKETS.map((bucket) => (
          <StatTile
            key={bucket}
            label={`${bucket} days`}
            value={String(bucketCounts[bucket])}
          />
        ))}
      </div>

      {allRows.length > 0 ? (
        <section className="flex break-inside-avoid flex-col gap-2">
          <h2 className="text-base font-semibold">How old the money is</h2>
          <BarList items={ageing} />
        </section>
      ) : null}

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          Nobody owes anything here.
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Member</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Branch</TableHead>
              <TableHead>Oldest due</TableHead>
              <TableHead className="text-right">Age</TableHead>
              <TableHead>Bucket</TableHead>
              <TableHead className="text-right">Due</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.member_id}>
                <TableCell>
                  <Link href={`/members/${row.member_id}`} className="font-medium hover:underline">
                    {row.full_name}
                  </Link>
                  <span className="block text-xs text-muted-foreground">{row.member_code}</span>
                </TableCell>
                <TableCell className="tabular-nums">{row.phone}</TableCell>
                <TableCell>{row.home_branch_name}</TableCell>
                <TableCell>{formatDate(row.oldest_due_on)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {row.age_days} day{row.age_days === 1 ? '' : 's'}
                </TableCell>
                <TableCell>
                  <BucketBadge bucket={row.bucket} />
                </TableCell>
                <TableCell className="text-right font-semibold text-destructive tabular-nums">
                  {formatMoney(row.due_paisa)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  )
}

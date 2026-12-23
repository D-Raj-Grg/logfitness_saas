import Link from 'next/link'

import { Badge } from '@/components/ui/badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { listCouponUses } from '@/lib/db/coupons'
import { formatDate, formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'

type CouponUse = Awaited<ReturnType<typeof listCouponUses>>[number]

const WIDE = 'hidden md:table-cell'

/** On a phone the plan and staff fold under the member, the date under the amount. */
export function CouponUses({
  rows,
  canOpenMember,
}: {
  rows: CouponUse[]
  canOpenMember: boolean
}) {
  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
        Nobody has used this coupon yet.
      </p>
    )
  }

  return (
    <div className="rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Member</TableHead>
            <TableHead className={WIDE}>Plan</TableHead>
            <TableHead className="text-right">Discount</TableHead>
            <TableHead className={WIDE}>Date</TableHead>
            <TableHead className={WIDE}>Staff</TableHead>
            <TableHead>
              <span className="sr-only">Invoice</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            // Deleting a member takes their uses along, so a missing one is only
            // out of this person's sight.
            const name = row.member?.full_name ?? 'Member of another branch'
            const plan = row.membership?.plan_name ?? '--'
            const date = formatDate(row.redeemed_at)
            return (
              <TableRow key={row.id}>
                <TableCell className="whitespace-normal">
                  {canOpenMember && row.member ? (
                    <Link
                      href={`/members/${row.member_id}`}
                      className="font-medium break-words hover:underline"
                    >
                      {name}
                    </Link>
                  ) : (
                    <span className="font-medium break-words">{name}</span>
                  )}
                  <span className="block text-xs text-muted-foreground">
                    {row.member?.member_code}
                  </span>
                  <span className="block text-xs text-muted-foreground md:hidden">{plan}</span>
                  {row.staff ? (
                    <span className="block text-xs text-muted-foreground md:hidden">
                      By {row.staff.full_name}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className={cn(WIDE, 'whitespace-normal')}>{plan}</TableCell>
                <TableCell className="text-right tabular-nums">
                  <span className={cn(row.released_at && 'text-muted-foreground line-through')}>
                    {formatMoney(row.discount_paisa)}
                  </span>
                  {row.released_at ? (
                    <Badge
                      variant="outline"
                      className="ml-2 max-md:mt-1 max-md:ml-auto max-md:flex"
                      title={`Membership cancelled ${formatDate(row.released_at)}, so this use does not count`}
                    >
                      Given back
                    </Badge>
                  ) : null}
                  <span className="block text-xs text-muted-foreground md:hidden">{date}</span>
                </TableCell>
                <TableCell className={cn(WIDE, 'tabular-nums')}>{date}</TableCell>
                <TableCell className={WIDE}>{row.staff?.full_name ?? '--'}</TableCell>
                <TableCell className="text-right">
                  <Link
                    href={`/invoices/${row.invoice_id}/print`}
                    target="_blank"
                    className="underline underline-offset-2"
                    aria-label={`Invoice for ${name}`}
                  >
                    Invoice
                  </Link>
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

import Link from 'next/link'

import { CouponRowMenu, type CouponActionTarget } from '@/components/coupons/coupon-actions'
import { audienceText, discountText, usesText } from '@/components/coupons/coupon-rules'
import { CouponStateBadge } from '@/components/coupons/coupon-state-badge'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { CouponOverview } from '@/lib/coupons'
import { formatDate } from '@/lib/format'

function validUntil(coupon: CouponOverview) {
  return coupon.ends_on ? formatDate(coupon.ends_on) : 'No last day'
}

function CodeLink({ coupon }: { coupon: CouponOverview }) {
  return (
    <Link
      href={`/coupons/${coupon.id}`}
      className="rounded-sm font-mono font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
    >
      {coupon.code}
    </Link>
  )
}

export function CouponList({
  rows,
  editableIds,
}: {
  rows: CouponOverview[]
  editableIds: ReadonlySet<string>
}) {
  const target = (coupon: CouponOverview): CouponActionTarget => ({
    id: coupon.id,
    code: coupon.code,
    isActive: coupon.is_active,
    everUsed: coupon.ever_used,
    editable: editableIds.has(coupon.id),
  })

  return (
    <>
      <div className="hidden rounded-md border lg:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Code</TableHead>
              <TableHead>Name</TableHead>
              <TableHead>Discount</TableHead>
              <TableHead>Who</TableHead>
              <TableHead>Valid until</TableHead>
              <TableHead className="text-right">Used</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((coupon) => (
              <TableRow key={coupon.id}>
                <TableCell>
                  <CodeLink coupon={coupon} />
                </TableCell>
                <TableCell className="max-w-56 break-words whitespace-normal">
                  {coupon.name}
                </TableCell>
                <TableCell className="max-w-44 whitespace-normal tabular-nums">
                  {discountText(coupon)}
                </TableCell>
                <TableCell className="max-w-44 whitespace-normal tabular-nums">
                  {audienceText(coupon)}
                </TableCell>
                <TableCell className="tabular-nums">
                  {validUntil(coupon)}
                  {coupon.state === 'scheduled' ? (
                    <span className="block text-xs text-muted-foreground">
                      Starts {formatDate(coupon.starts_on)}
                    </span>
                  ) : null}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {usesText(coupon.uses, coupon.max_uses)}
                </TableCell>
                <TableCell>
                  <CouponStateBadge state={coupon.state} />
                </TableCell>
                <TableCell>
                  <CouponRowMenu coupon={target(coupon)} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <ul className="flex flex-col gap-3 lg:hidden">
        {rows.map((coupon) => (
          <li key={coupon.id} className="flex flex-col gap-2 rounded-md border p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="break-all">
                  <CodeLink coupon={coupon} />
                </span>
                <span className="text-sm break-words text-muted-foreground">{coupon.name}</span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <CouponStateBadge state={coupon.state} />
                <CouponRowMenu coupon={target(coupon)} />
              </div>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm tabular-nums">
              <dt className="text-muted-foreground">Discount</dt>
              <dd>{discountText(coupon)}</dd>
              <dt className="text-muted-foreground">Who</dt>
              <dd>{audienceText(coupon)}</dd>
              {coupon.state === 'scheduled' ? (
                <>
                  <dt className="text-muted-foreground">Starts</dt>
                  <dd>{formatDate(coupon.starts_on)}</dd>
                </>
              ) : null}
              <dt className="text-muted-foreground">Valid until</dt>
              <dd>{validUntil(coupon)}</dd>
              <dt className="text-muted-foreground">Used</dt>
              <dd>{usesText(coupon.uses, coupon.max_uses)}</dd>
            </dl>
          </li>
        ))}
      </ul>
    </>
  )
}

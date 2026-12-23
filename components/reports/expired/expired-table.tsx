import Link from 'next/link'
import { MessageCircle } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { buttonVariants } from '@/components/ui/button'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { LapsedMember } from '@/lib/db/lapsed-members'
import { formatDate, formatMoney, todayInTimezone } from '@/lib/format'
import { lastVisitLabel } from '@/lib/last-visit'
import { normaliseMsisdn, telHref } from '@/lib/phone/format'
import { endedLabel } from '@/lib/reports/expired'
import { cn } from '@/lib/utils'

/**
 * On a phone the number and plan fold under the name and the dues under the end
 * date, so all of them and Renew fit in 360px without scrolling sideways.
 */
const WIDE = 'hidden md:table-cell'

export function ExpiredTable({
  rows,
  left,
  canOpenMember,
  canRenew,
}: {
  rows: LapsedMember[]
  /** The Left tab: shows when and why they left, and offers no renewal. */
  left: boolean
  canOpenMember: boolean
  canRenew: boolean
}) {
  const today = todayInTimezone()
  const showRenew = canRenew && canOpenMember && !left

  return (
    <Table className="max-md:[&_td]:px-1 max-md:[&_th]:px-1">
      <TableHeader>
        <TableRow>
          <TableHead>Member</TableHead>
          <TableHead className={WIDE}>Phone</TableHead>
          <TableHead className={WIDE}>Last plan</TableHead>
          <TableHead>Ended</TableHead>
          {left ? <TableHead>Left</TableHead> : null}
          <TableHead className={cn(WIDE, 'text-right')}>Last price</TableHead>
          <TableHead className={cn(WIDE, 'text-right')}>Dues</TableHead>
          <TableHead className={WIDE}>Last visit</TableHead>
          {showRenew ? (
            <TableHead className="print:hidden">
              <span className="sr-only">Renew</span>
            </TableHead>
          ) : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const visit = lastVisitLabel(row.last_seen_on, today)
          return (
            <TableRow key={row.member_id} className="break-inside-avoid">
              <TableCell className="max-w-56 whitespace-normal">
                {canOpenMember ? (
                  <Link
                    href={`/members/${row.member_id}`}
                    className="font-medium break-words hover:underline"
                  >
                    {row.full_name}
                  </Link>
                ) : (
                  <span className="font-medium break-words">{row.full_name}</span>
                )}
                <span className="block text-xs text-muted-foreground">{row.member_code}</span>
                <span className="block text-xs text-muted-foreground md:hidden">
                  {row.last_plan_name ?? 'No plan yet'}
                </span>
                <span className="block md:hidden">
                  <PhoneCell phone={row.phone} name={row.full_name} />
                </span>
                {row.opted_out ? (
                  <Badge variant="outline" className="mt-1">
                    No offers
                  </Badge>
                ) : null}
              </TableCell>
              <TableCell className={WIDE}>
                <PhoneCell phone={row.phone} name={row.full_name} />
              </TableCell>
              <TableCell className={cn(WIDE, 'max-w-48 whitespace-normal')}>
                {row.last_plan_name ?? <span className="text-muted-foreground">No plan yet</span>}
              </TableCell>
              <TableCell className="whitespace-normal">
                {row.last_end_date ? (
                  <>
                    <span className="whitespace-nowrap tabular-nums">
                      {formatDate(row.last_end_date)}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {endedLabel(row)}
                    </span>
                  </>
                ) : (
                  <span className="text-muted-foreground">No end date</span>
                )}
                {row.due_paisa > 0 ? (
                  <span className="block text-xs font-semibold text-destructive tabular-nums md:hidden">
                    Dues {formatMoney(row.due_paisa)}
                  </span>
                ) : null}
              </TableCell>
              {left ? (
                <TableCell className="max-w-56 whitespace-normal">
                  <span className="whitespace-nowrap tabular-nums">
                    {row.left_on ? formatDate(row.left_on) : null}
                  </span>
                  {row.left_reason ? (
                    <span className="block text-xs break-words text-muted-foreground">
                      {row.left_reason}
                    </span>
                  ) : null}
                </TableCell>
              ) : null}
              <TableCell className={cn(WIDE, 'text-right tabular-nums')}>
                {row.last_price_paisa === null ? (
                  <span className="text-muted-foreground">--</span>
                ) : (
                  formatMoney(row.last_price_paisa)
                )}
              </TableCell>
              <TableCell
                className={cn(
                  WIDE,
                  'text-right tabular-nums',
                  row.due_paisa > 0 ? 'font-semibold text-destructive' : 'text-muted-foreground'
                )}
              >
                {formatMoney(row.due_paisa)}
              </TableCell>
              <TableCell className={cn(WIDE, visit.never && 'text-muted-foreground')}>
                {visit.label}
              </TableCell>
              {showRenew ? (
                <TableCell className="text-right print:hidden">
                  <Link
                    href={`/members/${row.member_id}?action=renew`}
                    aria-label={`Renew ${row.full_name}`}
                    className={buttonVariants({ variant: 'outline', size: 'sm' })}
                  >
                    Renew
                  </Link>
                </TableCell>
              ) : null}
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

function PhoneCell({ phone, name }: { phone: string; name: string }) {
  const mobile = normaliseMsisdn(phone)
  return (
    <span className="flex items-center gap-1">
      <a
        href={mobile ? telHref(mobile) : `tel:${phone.replace(/[^\d+]/g, '')}`}
        className="tabular-nums hover:underline"
        aria-label={`Call ${name} on ${phone}`}
      >
        {phone}
      </a>
      {mobile ? (
        <a
          href={`https://wa.me/977${mobile}`}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'print:hidden')}
          aria-label={`WhatsApp ${name}`}
          title="WhatsApp"
        >
          <MessageCircle />
        </a>
      ) : null}
    </span>
  )
}

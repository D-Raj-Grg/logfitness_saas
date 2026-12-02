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
import { cardLabel } from '@/lib/cards/card-no'
import type { CardHolderRow } from '@/lib/db/card-stock'
import { formatDate } from '@/lib/format'
import { MEMBER_STATUS_LABELS, memberStatusTone } from '@/lib/members'

/**
 * Members and the card they hold, printed or not. A row opens the member's
 * profile, where the card is replaced, revoked or assigned.
 */
export function CardHoldersTable({ rows, filtered }: { rows: CardHolderRow[]; filtered: boolean }) {
  if (rows.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
        {filtered ? 'No members match that search.' : 'No members hold a card yet.'}
      </div>
    )
  }

  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Member</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Card</TableHead>
            <TableHead>Chip UID</TableHead>
            <TableHead>Since</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.member_id}>
              <TableCell>
                <Link
                  href={`/members/${row.member_id}`}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {row.full_name}
                </Link>
                <span className="block text-xs text-muted-foreground">{row.member_code}</span>
              </TableCell>
              <TableCell>
                <Badge variant={memberStatusTone(row.member_status, null)}>
                  {MEMBER_STATUS_LABELS[row.member_status]}
                </Badge>
              </TableCell>
              <TableCell>
                {row.card_kind === 'printed' && row.card_no !== null ? (
                  <Badge>{cardLabel(row.card_no)}</Badge>
                ) : row.card_kind === 'old' ? (
                  <Badge variant="secondary">Old card, no number</Badge>
                ) : (
                  <Link
                    href={`/members/${row.member_id}`}
                    className="text-sm text-destructive underline-offset-4 hover:underline"
                  >
                    No card · assign
                  </Link>
                )}
              </TableCell>
              <TableCell className="font-mono text-xs text-muted-foreground">
                {row.card_uid ?? '--'}
              </TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground">
                {row.card_since ? formatDate(row.card_since) : '--'}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

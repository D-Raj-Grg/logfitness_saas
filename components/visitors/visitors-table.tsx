'use client'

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
import { VISITOR_KIND_LABELS } from '@/components/visitors/visitor-form'
import { VisitorRowActions } from '@/components/visitors/visitor-row-actions'
import type { AppBookingHint, VisitorRow, VisitorStatus } from '@/lib/db/visitors'
import { formatDate } from '@/lib/format'
import { isPendingAppBooking, visitDateLabel } from '@/lib/visitor-booking'

const STATUS_LABELS: Record<VisitorStatus, string> = {
  new: 'New',
  contacted: 'Contacted',
  converted: 'Joined',
  lost: 'Not joining',
}

const STATUS_VARIANTS: Record<VisitorStatus, 'default' | 'secondary' | 'outline'> = {
  new: 'default',
  contacted: 'outline',
  converted: 'secondary',
  lost: 'secondary',
}

const KIND_LABELS: Record<VisitorRow['kind'], string> = {
  enquiry: 'Enquiry',
  guest: 'Guest',
}

export function VisitorsTable({
  rows,
  branchNames,
  showBranch,
  planNames,
  canDelete,
  canMessage,
  canMarkArrived,
  hints,
  today,
  canOpenMember = true,
  canRegister = true,
}: {
  rows: VisitorRow[]
  branchNames: Record<string, string>
  /** One branch means the column repeats the same name on every row. */
  showBranch: boolean
  planNames: Record<string, string>
  /** Owner-only, mirroring the RLS delete policy. */
  canDelete: boolean
  canMessage: boolean
  /** Owner, manager and front desk: the people who may tap Arrived. */
  canMarkArrived: boolean
  /** Staff-only match notes for app bookings, by visitor id. */
  hints: Record<string, AppBookingHint>
  /** The gym's today (YYYY-MM-DD): a booked day before it was a no-show. */
  today: string
  /** members.view: member links render as plain text without it. */
  canOpenMember?: boolean
  /** members.edit: the Register button on each visitor. */
  canRegister?: boolean
}) {
  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
        Nobody logged yet. The next person who walks in asking about joining goes
        here, and the callback stops living on a paper pad.
      </p>
    )
  }

  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead>Mobile</TableHead>
          <TableHead>Visit</TableHead>
          <TableHead>Why</TableHead>
          {showBranch ? <TableHead>Branch</TableHead> : null}
          <TableHead>Interested in</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="text-right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((visitor) => {
          const hint = hints[visitor.id]
          const pendingBooking = isPendingAppBooking(visitor)

          return (
            <TableRow key={visitor.id}>
              <TableCell>
                <span className="flex items-center gap-2">
                  <span className="font-medium">{visitor.full_name}</span>
                  {visitor.source === 'app' ? (
                    <Badge variant="outline" title="Booked in the members' app">
                      App
                    </Badge>
                  ) : null}
                </span>
                {visitor.note ? (
                  <span
                    className="block max-w-xs truncate text-xs text-muted-foreground"
                    title={visitor.note}
                  >
                    {visitor.note}
                  </span>
                ) : null}
                {hint?.member ? (
                  canOpenMember ? (
                    <Link
                      href={`/members/${hint.member.id}`}
                      className="block text-xs text-muted-foreground hover:underline"
                    >
                      Matches member {hint.member.memberCode}
                    </Link>
                  ) : (
                    <span className="block text-xs text-muted-foreground">
                      Matches member {hint.member.memberCode}
                    </span>
                  )
                ) : null}
                {hint?.visitedBefore ? (
                  <span className="block text-xs text-muted-foreground">
                    Visited before
                  </span>
                ) : null}
              </TableCell>
              <TableCell className="tabular-nums">
                <a className="hover:underline" href={`tel:${visitor.phone}`}>
                  {visitor.phone}
                </a>
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {pendingBooking ? (
                  <>
                    <span className="block text-xs text-muted-foreground">
                      {visitDateLabel(visitor, today)}
                    </span>
                    {formatDate(visitor.visited_on)}
                  </>
                ) : (
                  formatDate(visitor.visited_on)
                )}
              </TableCell>
              <TableCell>
                <span title={VISITOR_KIND_LABELS[visitor.kind]}>
                  {KIND_LABELS[visitor.kind]}
                </span>
              </TableCell>
              {showBranch ? (
                <TableCell className="text-sm text-muted-foreground">
                  {branchNames[visitor.branch_id] ?? 'Unknown'}
                </TableCell>
              ) : null}
              <TableCell className="text-sm text-muted-foreground">
                {visitor.interested_plan_id
                  ? (planNames[visitor.interested_plan_id] ?? 'A plan since removed')
                  : '--'}
              </TableCell>
              <TableCell>
                <Badge variant={STATUS_VARIANTS[visitor.status]}>
                  {STATUS_LABELS[visitor.status]}
                </Badge>
              </TableCell>
              <TableCell className="text-right whitespace-nowrap">
                <VisitorRowActions
                  visitor={visitor}
                  canDelete={canDelete}
                  canMessage={canMessage}
                  canMarkArrived={canMarkArrived}
                  canOpenMember={canOpenMember}
                  canRegister={canRegister}
                />
              </TableCell>
            </TableRow>
          )
        })}
      </TableBody>
    </Table>
  )
}

import {
  Banknote,
  DoorOpen,
  MessageSquare,
  MessageSquareReply,
  Phone,
  Snowflake,
  StickyNote,
  Ticket,
  Undo2,
  type LucideIcon,
} from 'lucide-react'

import { AddNoteForm, FollowUpDoneButton } from '@/components/members/profile/note-forms'
import {
  listCallsForMember,
  listInboundForMember,
  listMemberNotes,
  listWalkinsForMember,
} from '@/lib/db/member-activity'
import type { listFreezesForMember, listMembershipsForMember } from '@/lib/db/memberships'
import type { listNotificationsForMember } from '@/lib/db/notifications'
import type { listPaymentsForMember } from '@/lib/db/payments'
import { DEFAULT_TIMEZONE, daysBetween, formatDate, formatDateTime, formatMoney } from '@/lib/format'
import { PAYMENT_METHOD_LABELS } from '@/lib/members'
import { NOTIFICATION_EVENTS, NOTIFICATION_STATUS_SHORT } from '@/lib/notifications/labels'
import { cn } from '@/lib/utils'

/** How many timeline rows show before "show more". */
const FIRST_ROWS = 15

export type MemberActivityExtras = {
  notes: Awaited<ReturnType<typeof listMemberNotes>>
  inbound: Awaited<ReturnType<typeof listInboundForMember>>
  calls: Awaited<ReturnType<typeof listCallsForMember>>
  walkins: Awaited<ReturnType<typeof listWalkinsForMember>>
}

export type MemberActivityProps = MemberActivityExtras & {
  memberId: string
  /** members.edit: shows the note form and the Done buttons. */
  canEdit: boolean
  /** The gym's today, YYYY-MM-DD. */
  today: string
  payments: Awaited<ReturnType<typeof listPaymentsForMember>>
  memberships: Awaited<ReturnType<typeof listMembershipsForMember>>
  freezes: Awaited<ReturnType<typeof listFreezesForMember>>
  messages: Awaited<ReturnType<typeof listNotificationsForMember>>
}

/** The reads only this section needs; the page already has the rest. */
export async function loadMemberActivity(
  memberId: string,
  phone: string | null
): Promise<MemberActivityExtras> {
  const [notes, inbound, calls, walkins] = await Promise.all([
    listMemberNotes(memberId),
    listInboundForMember(memberId).catch(() => []),
    listCallsForMember(memberId).catch(() => []),
    listWalkinsForMember(memberId, phone).catch(() => []),
  ])
  return { notes, inbound, calls, walkins }
}

type Item = {
  key: string
  at: string
  icon: LucideIcon
  text: string
  /** A few words on the right, e.g. a delivery status. */
  status?: string
  statusTitle?: string
  danger?: boolean
  /** A note is read in full; everything else stays on one line. */
  wrap?: boolean
}

/** A date-only value placed at the gym's midday, so it sorts within its own day. */
const midday = (date: string) => `${date}T12:00:00+05:45`

const joined = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(' · ')

function timeline({
  notes,
  payments,
  memberships,
  freezes,
  messages,
  inbound,
  calls,
  walkins,
}: MemberActivityProps): Item[] {
  const items: Item[] = [
    // Open follow-ups are pinned above, so they are not repeated here.
    ...notes
      .filter((row) => !row.follow_up_on || row.done_at)
      .map((row) => ({
        key: `note-${row.id}`,
        at: row.created_at,
        icon: StickyNote,
        text: joined(row.body, row.author?.full_name),
        status: row.follow_up_on ? 'Followed up' : undefined,
        wrap: true,
      })),
    ...payments.map((row) => {
      const amount = formatMoney(Math.abs(row.amount_paisa))
      const what =
        row.kind === 'refund'
          ? `Refunded ${amount}`
          : row.kind === 'reversal'
            ? `Payment of ${amount} never received`
            : `Paid ${amount}`
      return {
        key: `payment-${row.id}`,
        at: row.paid_at,
        icon: row.kind === 'payment' ? Banknote : Undo2,
        text: joined(what, PAYMENT_METHOD_LABELS[row.method], row.reason ?? row.notes),
        danger: row.kind !== 'payment',
      }
    }),
    ...memberships.map((row) => ({
      key: `membership-${row.id}`,
      at: row.created_at,
      icon: Ticket,
      text: joined(
        `${row.previous_membership_id ? 'Renewed' : 'New membership'}: ${row.plan_name}`,
        `${formatDate(row.start_date)} to ${row.end_date ? formatDate(row.end_date) : 'open'}`
      ),
      status: row.status === 'cancelled' ? 'Cancelled' : undefined,
    })),
    ...freezes.map((row) => ({
      key: `freeze-${row.id}`,
      at: midday(row.frozen_on),
      icon: Snowflake,
      text: joined(
        row.resumed_on
          ? `Frozen until ${formatDate(row.resumed_on)}`
          : row.planned_until
            ? `Frozen, resumes ${formatDate(row.planned_until)}`
            : 'Frozen, no end date',
        row.membership?.plan_name,
        row.notes
      ),
    })),
    ...messages.map((row) => {
      const failed = row.status === 'failed'
      return {
        key: `message-${row.id}`,
        at: row.created_at,
        icon: MessageSquare,
        text: joined(NOTIFICATION_EVENTS[row.event], row.body),
        // The modem's own words ("+CMS ERROR: ...") stay in the tooltip.
        status: failed ? 'Not delivered' : NOTIFICATION_STATUS_SHORT[row.status],
        statusTitle: row.last_error ?? undefined,
        danger: failed,
      }
    }),
    ...inbound.map((row) => ({
      key: `inbound-${row.id}`,
      at: row.received_at,
      icon: MessageSquareReply,
      text: `Texted us: ${row.body}`,
    })),
    ...calls.map((row) => ({
      key: `call-${row.id}`,
      at: row.started_at,
      icon: Phone,
      text: joined('Called the gym', row.rings ? `${row.rings} ${row.rings === 1 ? 'ring' : 'rings'}` : null),
    })),
    ...walkins.map((row) => ({
      key: `walkin-${row.id}`,
      at: midday(row.visited_on),
      icon: DoorOpen,
      text: joined(row.kind === 'guest' ? 'Guest visit' : 'Walk-in enquiry', row.note),
    })),
  ]

  return items.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
}

const monthLabel = (at: string) =>
  new Intl.DateTimeFormat('en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: DEFAULT_TIMEZONE,
  }).format(new Date(at))

const dayLabel = (at: string) =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: DEFAULT_TIMEZONE,
  }).format(new Date(at))

/** `after` is the month already headed above, so it is not headed twice. */
function Rows({ items, after }: { items: Item[]; after?: string }) {
  const months: { month: string; items: Item[] }[] = []
  for (const item of items) {
    const month = monthLabel(item.at)
    const last = months.at(-1)
    if (last?.month === month) last.items.push(item)
    else months.push({ month, items: [item] })
  }

  return months.map((group) => (
    <div key={group.month}>
      {group.month === after ? null : (
        <h3 className="pt-3 pb-1 text-xs font-medium text-muted-foreground">{group.month}</h3>
      )}
      <ul>
        {group.items.map((item) => (
          <li key={item.key} className="flex items-start gap-2.5 py-1.5 text-sm">
            <item.icon
              aria-hidden
              className={cn(
                'mt-0.5 size-4 shrink-0',
                item.danger ? 'text-destructive' : 'text-muted-foreground'
              )}
            />
            <span
              className={cn('min-w-0 flex-1', item.wrap ? 'break-words whitespace-pre-line' : 'truncate')}
              title={item.wrap ? undefined : item.text}
            >
              {item.text}
            </span>
            {item.status ? (
              <span
                title={item.statusTitle}
                className={cn(
                  'shrink-0 text-xs leading-5',
                  item.danger ? 'text-destructive' : 'text-muted-foreground'
                )}
              >
                {item.status}
              </span>
            ) : null}
            <time
              dateTime={item.at}
              // A date-only row has no real clock time to show.
              title={item.key.startsWith('freeze-') || item.key.startsWith('walkin-') ? formatDate(item.at) : formatDateTime(item.at)}
              className="w-14 shrink-0 text-right text-xs leading-5 text-muted-foreground tabular-nums"
            >
              {dayLabel(item.at)}
            </time>
          </li>
        ))}
      </ul>
    </div>
  ))
}

function dueLabel(today: string, due: string) {
  const late = daysBetween(due, today)
  if (late > 0) return `Overdue by ${late} ${late === 1 ? 'day' : 'days'}`
  if (late === 0) return 'Due today'
  return `Due ${formatDate(due)}`
}

/**
 * Everything that has happened with one member: a place to write what was just
 * said, the follow-ups still open, then one timeline, newest first.
 */
export function MemberActivity(props: MemberActivityProps) {
  const { memberId, canEdit, today, notes } = props

  const open = notes
    .flatMap((row) =>
      row.follow_up_on && !row.done_at ? [{ ...row, follow_up_on: row.follow_up_on }] : []
    )
    .sort((a, b) => a.follow_up_on.localeCompare(b.follow_up_on))

  const items = timeline(props)
  const first = items.slice(0, FIRST_ROWS)
  const rest = items.slice(FIRST_ROWS)

  return (
    <section aria-labelledby="member-activity" className="flex flex-col gap-3">
      <h2 id="member-activity" className="sr-only">
        Activity
      </h2>

      {canEdit ? <AddNoteForm memberId={memberId} today={today} /> : null}

      {open.length > 0 ? (
        <ul aria-label="Open follow-ups" className="divide-y rounded-xl border bg-card">
          {open.map((row) => (
            <li key={row.id} className="flex items-start gap-3 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="break-words whitespace-pre-line">{row.body}</p>
                <p className="text-xs text-muted-foreground">
                  <span
                    className={cn(row.follow_up_on < today && 'font-medium text-destructive')}
                  >
                    {dueLabel(today, row.follow_up_on)}
                  </span>
                  {row.author?.full_name ? ` · ${row.author.full_name}` : null}
                </p>
              </div>
              {canEdit ? <FollowUpDoneButton memberId={memberId} noteId={row.id} /> : null}
            </li>
          ))}
        </ul>
      ) : null}

      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
      ) : (
        <div>
          <Rows items={first} />
          {rest.length > 0 ? (
            // A native disclosure: the older rows are already here, no round trip.
            <details className="group">
              <summary className="w-fit cursor-pointer py-1.5 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
                <span className="group-open:hidden">Show {rest.length} more</span>
                <span className="hidden group-open:inline">Hide older</span>
              </summary>
              <Rows items={rest} after={monthLabel(first[first.length - 1].at)} />
            </details>
          ) : null}
        </div>
      )}
    </section>
  )
}

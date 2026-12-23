'use client'

import Link from 'next/link'
import { MessageSquareText, PhoneOutgoing } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import type { VisitorMessageLog, VisitorRow } from '@/lib/db/visitors'
import { DEFAULT_TIMEZONE, daysBetween, formatDate, formatDateTime } from '@/lib/format'
import {
  NOTIFICATION_EVENTS,
  NOTIFICATION_STATUS_SHORT,
} from '@/lib/notifications/labels'
import { cn } from '@/lib/utils'

/** Past this, a one-line note is cut and "More" opens the whole of it. */
const NOTE_PREVIEW_CHARS = 60

/**
 * The note column. Call notes are prepended, so the first line is the latest;
 * a longer or many-line note gets a "More" that shows all of it.
 */
export function VisitorNoteCell({
  visitor,
  planName,
  visitedBefore,
}: {
  visitor: VisitorRow
  planName: string | null
  visitedBefore: boolean
}) {
  const note = visitor.note?.trim() ?? ''
  const lines = note ? note.split('\n') : []
  const first = lines[0] ?? ''
  const long = lines.length > 1 || first.length > NOTE_PREVIEW_CHARS
  const extras = [planName, visitedBefore ? 'Visited before' : null].filter(Boolean)

  if (!note && extras.length === 0) {
    return <span className="text-sm text-muted-foreground/60">No note</span>
  }

  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-sm">
      {note ? (
        <div className="flex min-w-0 items-baseline gap-1">
          <span className="min-w-0 truncate text-muted-foreground">{first}</span>
          {long ? (
            <Popover>
              <PopoverTrigger
                render={
                  <Button
                    variant="link"
                    size="xs"
                    className="h-auto shrink-0 px-0"
                    aria-label={`Show the full note for ${visitor.full_name}`}
                  />
                }
              >
                More
              </PopoverTrigger>
              <PopoverContent align="start" className="w-80 gap-2">
                <p className="font-medium">Note · {visitor.full_name}</p>
                <p className="max-h-72 overflow-y-auto text-sm break-words whitespace-pre-line text-muted-foreground">
                  {note}
                </p>
              </PopoverContent>
            </Popover>
          ) : null}
        </div>
      ) : null}
      {extras.length > 0 ? (
        <span className="truncate text-xs text-muted-foreground">
          {extras.join(' · ')}
        </span>
      ) : null}
    </div>
  )
}

const STATUS_TONE: Record<VisitorMessageLog['status'], string> = {
  queued: 'text-muted-foreground',
  sending: 'text-muted-foreground',
  sent: 'text-emerald-700 dark:text-emerald-400',
  failed: 'text-destructive',
  skipped: 'text-muted-foreground',
  cancelled: 'text-muted-foreground',
}

/** The gym's calendar day of a timestamp; the raw string is in UTC. */
function localDay(iso: string) {
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: DEFAULT_TIMEZONE })
}

function shortAgo(iso: string, today: string) {
  const days = daysBetween(localDay(iso), today)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days}d ago`
  return formatDate(iso)
}

/**
 * The Logs column: how many texts went to this visitor and when they were last
 * called, with the history one click away.
 */
export function VisitorLogsCell({
  visitor,
  log,
  today,
  canSeeMessages,
  canOpenMessages,
}: {
  visitor: VisitorRow
  log: { total: number; messages: VisitorMessageLog[] } | undefined
  today: string
  /** False for a role that may not read messages: the section is left out. */
  canSeeMessages: boolean
  /** The Messages page link, for those who may open it. */
  canOpenMessages: boolean
}) {
  const messages = log?.messages ?? []
  const total = log?.total ?? 0
  const latest = messages[0]
  const called = visitor.last_contacted_at

  if (total === 0 && !called) {
    return <span className="text-sm text-muted-foreground/60">Nothing yet</span>
  }

  return (
    <Popover>
      <PopoverTrigger
        className="flex min-w-0 flex-col items-start gap-0.5 rounded-sm text-left text-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
        aria-label={`Show calls and messages for ${visitor.full_name}`}
      >
        {total > 0 ? (
          <span className="flex items-center gap-1">
            <MessageSquareText className="size-3.5 text-muted-foreground" />
            {total} {total === 1 ? 'message' : 'messages'}
            {latest?.status === 'failed' ? (
              <span className="text-xs text-destructive">· failed</span>
            ) : null}
          </span>
        ) : null}
        {called ? (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <PhoneOutgoing className="size-3" />
            Called {shortAgo(called, today)}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 gap-3">
        <p className="font-medium">{visitor.full_name}</p>

        <div className="flex flex-col gap-1 text-sm">
          <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Calls
          </p>
          <p>{called ? `Last call ${formatDateTime(called)}` : 'Not called yet'}</p>
          {visitor.follow_up_on ? (
            <p className="text-muted-foreground">
              Next call {formatDate(visitor.follow_up_on)}
            </p>
          ) : null}
        </div>

        {canSeeMessages ? (
          <div className="flex min-h-0 flex-col gap-2">
            <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Messages {total > 0 ? `(${total})` : ''}
            </p>
            {total === 0 ? (
              <p className="text-sm text-muted-foreground">No messages yet</p>
            ) : (
              <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
                {messages.map((message) => (
                  <li
                    key={message.id}
                    className="flex flex-col gap-0.5 rounded-lg border px-2.5 py-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium">
                        {NOTIFICATION_EVENTS[message.event] ?? message.event}
                      </span>
                      <Badge
                        variant="outline"
                        className={cn('rounded-md', STATUS_TONE[message.status])}
                      >
                        {NOTIFICATION_STATUS_SHORT[message.status]}
                      </Badge>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {formatDateTime(message.sent_at ?? message.created_at)}
                    </span>
                    <p className="line-clamp-2 text-xs break-words text-muted-foreground">
                      {message.body}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {canOpenMessages && total > messages.length ? (
              <Link
                href={`/notifications?q=${encodeURIComponent(visitor.phone)}`}
                className="text-xs underline underline-offset-2"
              >
                Showing the latest {messages.length} of {total}. See all
              </Link>
            ) : null}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}

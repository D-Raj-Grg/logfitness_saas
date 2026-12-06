'use client'

import { MessageSquare, Phone as PhoneIcon, PhoneForwarded, PhoneMissed } from 'lucide-react'
import Link from 'next/link'
import { useState } from 'react'

import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { SimCallView } from '@/lib/db/phone'
import { formatDateTime } from '@/lib/format'
import {
  callDuration,
  formatMsisdn,
  isNepaliMobile,
  nameInitials,
  phoneThreadHref,
  telHref,
} from '@/lib/phone/format'
import { cn } from '@/lib/utils'

/**
 * The call log. Opening the tab marks every call seen (and the badge drops),
 * so the calls that were new when the page opened are remembered here and
 * stay highlighted until the reader leaves.
 */
export function CallsList({ calls }: { calls: SimCallView[] }) {
  const [fresh] = useState(() => new Set(calls.filter((call) => !call.seen_at).map((call) => call.id)))

  if (calls.length === 0) {
    return (
      <div className="rounded-lg border border-dashed p-10 text-center">
        <p className="font-medium">No calls yet</p>
        <p className="mt-1 text-sm text-muted-foreground">
          Calls to the gym SIM show here. The SIM can&apos;t answer; set forwarding in Settings.
        </p>
      </div>
    )
  }

  return (
    <ul className="flex flex-col overflow-hidden rounded-lg border" aria-label="Calls">
      {calls.map((call) => {
        const name = call.member_name ?? call.visitor_name
        const number = call.from_msisdn
        const isNew = fresh.has(call.id) || !call.seen_at
        const duration = callDuration(call.started_at, call.ended_at)
        const dialable = number && /^[+\d*#]+$/.test(number)

        return (
          <li
            key={call.id}
            className={cn(
              'flex flex-wrap items-center gap-3 border-b px-4 py-3 last:border-b-0',
              isNew && 'bg-primary/5'
            )}
          >
            <Avatar>
              <AvatarFallback className={cn(call.member_id && 'bg-primary/10 text-primary')}>
                {name ? nameInitials(name) : '#'}
              </AvatarFallback>
            </Avatar>
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-2">
                {call.forward_to ? (
                  <PhoneForwarded className="size-4 text-muted-foreground" aria-hidden />
                ) : (
                  <PhoneMissed
                    className={cn('size-4', isNew ? 'text-destructive' : 'text-muted-foreground')}
                    aria-hidden
                  />
                )}
                <span className={cn('truncate text-sm', isNew ? 'font-semibold' : 'font-medium')}>
                  {name ?? (number ? formatMsisdn(number) : 'Hidden number')}
                </span>
                {call.member_id ? (
                  <Badge variant="outline" className="border-primary/30 bg-primary/5 text-primary">
                    Member
                  </Badge>
                ) : call.visitor_id ? (
                  <Badge variant="outline">Visitor</Badge>
                ) : null}
                {isNew ? (
                  <Badge className="bg-primary text-primary-foreground">New</Badge>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-x-2 text-xs text-muted-foreground tabular-nums">
                {name && number ? <span>{formatMsisdn(number)}</span> : null}
                <time dateTime={call.started_at}>{formatDateTime(call.started_at)}</time>
                <span>
                  {call.rings} {call.rings === 1 ? 'ring' : 'rings'}
                  {duration ? `, ${duration}` : ''}
                </span>
                {call.forward_to ? <span>Forwarded to {formatMsisdn(call.forward_to)}</span> : null}
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              {dialable ? (
                <Button
                  variant="outline"
                  size="sm"
                  render={<a href={telHref(number)} />}
                  aria-label={`Call back ${name ?? formatMsisdn(number)}`}
                >
                  <PhoneIcon aria-hidden />
                  Call back
                </Button>
              ) : null}
              {isNepaliMobile(number) ? (
                <Button
                  variant="ghost"
                  size="sm"
                  render={<Link href={phoneThreadHref(number)} />}
                  aria-label={`Message ${name ?? formatMsisdn(number)}`}
                >
                  <MessageSquare aria-hidden />
                  Message
                </Button>
              ) : null}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

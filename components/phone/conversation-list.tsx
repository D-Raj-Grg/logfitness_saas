import Link from 'next/link'

import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import type { PhoneConversation } from '@/lib/db/phone'
import { formatMsisdn, nameInitials, phoneListTime, phoneThreadHref } from '@/lib/phone/format'
import { cn } from '@/lib/utils'

/** The left pane: one row per number, newest first. */
export function ConversationList({
  conversations,
  activeMsisdn,
  search,
}: {
  conversations: PhoneConversation[]
  activeMsisdn: string | null
  search: string
}) {
  if (conversations.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1 p-6 text-center">
        <p className="text-sm font-medium">
          {search ? 'No conversations match' : 'No messages yet'}
        </p>
        <p className="text-xs text-muted-foreground">
          {search
            ? 'Try a name or part of the number.'
            : 'SMS sent to the gym SIM show here. Start one with New message.'}
        </p>
      </div>
    )
  }

  const now = new Date()

  return (
    <ul className="flex flex-col" aria-label="Conversations">
      {conversations.map((item) => {
        const name = item.member_name ?? item.visitor_name
        const title = name ?? formatMsisdn(item.msisdn)
        const active = item.msisdn === activeMsisdn
        const unread = item.unread > 0
        // Keep the current search when switching threads.
        const href = search
          ? `${phoneThreadHref(item.msisdn)}&q=${encodeURIComponent(search)}`
          : phoneThreadHref(item.msisdn)

        return (
          <li key={item.msisdn}>
            <Link
              href={href}
              scroll={false}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'flex items-start gap-3 border-b px-3 py-3 outline-none transition-colors',
                'hover:bg-muted/60 focus-visible:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset',
                active && 'bg-muted'
              )}
            >
              <Avatar>
                <AvatarFallback
                  className={cn(item.member_id && 'bg-primary/10 text-primary')}
                >
                  {name ? nameInitials(name) : '#'}
                </AvatarFallback>
              </Avatar>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className={cn('truncate text-sm', unread ? 'font-semibold' : 'font-medium')}>
                    {title}
                  </span>
                  <time
                    dateTime={item.last_at}
                    className={cn(
                      'shrink-0 text-xs tabular-nums',
                      unread ? 'font-medium text-primary' : 'text-muted-foreground'
                    )}
                  >
                    {phoneListTime(item.last_at, now)}
                  </time>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={cn(
                      'line-clamp-1 flex-1 text-xs break-all',
                      unread ? 'text-foreground' : 'text-muted-foreground'
                    )}
                  >
                    {item.last_dir === 'out' ? 'You: ' : ''}
                    {item.last_body}
                  </span>
                  {unread ? (
                    <span
                      className="shrink-0 rounded-full bg-primary px-1.5 text-[0.7rem] leading-5 font-medium text-primary-foreground tabular-nums"
                      aria-label={`${item.unread} unread`}
                    >
                      {item.unread > 9 ? '9+' : item.unread}
                    </span>
                  ) : null}
                </div>
                {item.member_id || item.visitor_id ? (
                  <div className="flex gap-1">
                    <span
                      className={cn(
                        'rounded-full border px-1.5 text-[0.65rem] leading-4',
                        item.member_id
                          ? 'border-primary/30 bg-primary/5 text-primary'
                          : 'border-border text-muted-foreground'
                      )}
                    >
                      {item.member_id ? 'Member' : 'Visitor'}
                    </span>
                  </div>
                ) : null}
              </div>
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

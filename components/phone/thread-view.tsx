import { ArrowLeft, Phone as PhoneIcon, UserRound } from 'lucide-react'
import Link from 'next/link'
import { Fragment } from 'react'

import { MessageStatus } from '@/components/phone/message-status'
import { MarkThreadRead, ThreadScroll } from '@/components/phone/phone-effects'
import { ThreadBackLink } from '@/components/phone/phone-panes'
import { ThreadComposer } from '@/components/phone/thread-composer'
import { Avatar, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { PhoneMessage, PhoneThread } from '@/lib/db/phone'
import { formatTime } from '@/lib/format'
import { NOTIFICATION_EVENTS } from '@/lib/notifications/labels'
import {
  formatMsisdn,
  isNepaliMobile,
  nameInitials,
  phoneDayKey,
  phoneDayLabel,
  telHref,
} from '@/lib/phone/format'
import { cn } from '@/lib/utils'

function SystemNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="mx-auto my-1 max-w-[85%] rounded-full bg-muted px-3 py-1 text-center text-xs text-muted-foreground">
      {children}
    </p>
  )
}

function Bubble({ message }: { message: PhoneMessage }) {
  if (message.dir === 'in') {
    return (
      <div className="flex flex-col items-start gap-1">
        <div className="max-w-[85%] rounded-2xl rounded-bl-md bg-muted px-3 py-2 text-sm break-words whitespace-pre-wrap sm:max-w-[70%]">
          {message.body}
        </div>
        <span className="px-1 text-[0.7rem] text-muted-foreground tabular-nums">
          <time dateTime={message.at}>{formatTime(message.at)}</time>
          {message.parts > 1 ? ` · ${message.parts} parts` : ''}
        </span>
      </div>
    )
  }

  const failed = message.status === 'failed' || message.delivery_status === 'failed'
  const muted =
    message.status === 'skipped' || message.status === 'cancelled'
  // Reminders, receipts and announcements share the thread; a label says
  // which ones a person did not type here.
  const automatic = message.event !== 'custom_message'

  return (
    <div className="flex flex-col items-end gap-1">
      <div
        className={cn(
          'max-w-[85%] rounded-2xl rounded-br-md px-3 py-2 text-sm break-words whitespace-pre-wrap sm:max-w-[70%]',
          failed
            ? 'border border-destructive/40 bg-destructive/5 text-foreground'
            : muted
              ? 'border border-dashed bg-background text-muted-foreground'
              : 'bg-primary text-primary-foreground'
        )}
      >
        {automatic ? (
          <span
            className={cn(
              'mb-0.5 block text-[0.7rem] font-medium',
              failed || muted ? 'text-muted-foreground' : 'text-primary-foreground/80'
            )}
          >
            {NOTIFICATION_EVENTS[message.event] ?? 'Automatic'}
          </span>
        ) : null}
        {message.body}
      </div>
      <span className="flex items-center gap-1.5 px-1 text-[0.7rem] text-muted-foreground tabular-nums">
        <time dateTime={message.at}>{formatTime(message.at)}</time>
        {message.route ? (
          <>
            <span aria-hidden>·</span>
            <span>{message.route === 'sim' ? 'Via SIM' : 'Via gateway'}</span>
          </>
        ) : null}
        <span aria-hidden>·</span>
        <MessageStatus message={message} />
      </span>
    </div>
  )
}

/** The right pane: who it is, the messages oldest to newest, and the reply box. */
export function ThreadView({
  thread,
  canReply = true,
}: {
  thread: PhoneThread
  /** phone.reply: without it the thread is read-only and the composer is hidden. */
  canReply?: boolean
}) {
  const name = thread.member?.name ?? thread.visitor?.name ?? null
  const number = formatMsisdn(thread.msisdn)
  const unread = thread.messages.filter((message) => message.dir === 'in' && !message.read).length
  const now = new Date()

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <MarkThreadRead msisdn={thread.msisdn} unread={unread} />

      <header className="flex items-center gap-3 border-b px-3 py-2.5">
        <Button
          variant="ghost"
          size="icon-sm"
          className="md:hidden"
          render={<ThreadBackLink href="/phone" />}
          aria-label="Back to conversations"
        >
          <ArrowLeft aria-hidden />
        </Button>
        <Avatar>
          <AvatarFallback className={cn(thread.member && 'bg-primary/10 text-primary')}>
            {name ? nameInitials(name) : '#'}
          </AvatarFallback>
        </Avatar>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="truncate text-sm font-semibold">{name ?? number}</h2>
            {thread.member ? (
              <Badge variant="outline" className="border-primary/30 bg-primary/5 text-primary">
                Member{thread.member.code ? ` ${thread.member.code}` : ''}
              </Badge>
            ) : thread.visitor ? (
              <Badge variant="outline">Visitor</Badge>
            ) : null}
            {thread.opted_out ? (
              <Badge
                variant="outline"
                className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400"
              >
                Opted out of offers
              </Badge>
            ) : null}
          </div>
          {name ? <span className="text-xs text-muted-foreground tabular-nums">{number}</span> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {thread.member ? (
            <Button
              variant="ghost"
              size="icon-sm"
              render={<Link href={`/members/${thread.member.id}`} />}
              aria-label={`Open ${thread.member.name}'s profile`}
              title="Member profile"
            >
              <UserRound aria-hidden />
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            render={<a href={telHref(thread.msisdn)} />}
            aria-label={`Call ${name ?? number}`}
          >
            <PhoneIcon aria-hidden />
            <span className="hidden sm:inline">Call</span>
          </Button>
        </div>
      </header>

      <ThreadScroll
        count={thread.messages.length}
        className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 py-4 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        {thread.messages.length === 0 ? (
          <p className="m-auto text-sm text-muted-foreground">
            No messages with this number yet.{canReply ? ' Write the first one below.' : null}
          </p>
        ) : (
          thread.messages.map((message, index) => {
            const separator =
              index === 0 ||
              phoneDayKey(message.at) !== phoneDayKey(thread.messages[index - 1].at)
            return (
              <Fragment key={`${message.dir}-${message.id}`}>
                {separator ? (
                  <div className="my-2 flex items-center gap-3">
                    <span className="h-px flex-1 bg-border" aria-hidden />
                    <span className="text-xs font-medium text-muted-foreground">
                      {phoneDayLabel(message.at, now)}
                    </span>
                    <span className="h-px flex-1 bg-border" aria-hidden />
                  </div>
                ) : null}
                <Bubble message={message} />
                {message.dir === 'in' && message.keyword === 'stop' ? (
                  <SystemNote>Opted out of offers. Reminders and receipts still go.</SystemNote>
                ) : null}
                {message.dir === 'in' && message.keyword === 'start' ? (
                  <SystemNote>Opted back in to offers.</SystemNote>
                ) : null}
              </Fragment>
            )
          })
        )}
      </ThreadScroll>

      {canReply ? (
        <ThreadComposer msisdn={thread.msisdn} canSend={isNepaliMobile(thread.msisdn)} />
      ) : null}
    </div>
  )
}

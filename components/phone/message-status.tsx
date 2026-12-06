'use client'

import { Ban, Check, CheckCheck, Clock, X } from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { PhoneOutboundMessage } from '@/lib/db/phone'
import { cn } from '@/lib/utils'

type Look = {
  icon: typeof Check | null
  label: string
  tone: string
  detail?: string | null
}

/**
 * One outbound message's state, as a phone would show it: a clock while it
 * waits, one tick once it left, two once the network reported it delivered,
 * a cross for a failure (the reason in a tooltip).
 */
function look(message: PhoneOutboundMessage): Look {
  switch (message.status) {
    case 'queued':
      return { icon: Clock, label: 'Waiting to send', tone: 'opacity-80' }
    case 'sending':
      return { icon: Clock, label: 'Sending', tone: 'opacity-80' }
    case 'failed':
      return { icon: X, label: 'Failed', tone: 'text-destructive', detail: message.last_error }
    case 'cancelled':
      return { icon: Ban, label: 'Cancelled', tone: 'opacity-80' }
    case 'skipped':
      return {
        icon: null,
        label:
          message.last_error === 'opted out'
            ? 'Skipped: opted out'
            : `Not sent${message.last_error ? `: ${message.last_error}` : ''}`,
        tone: 'opacity-80',
      }
    case 'sent':
      if (message.delivery_status === 'delivered') {
        return { icon: CheckCheck, label: 'Delivered', tone: '' }
      }
      if (message.delivery_status === 'failed') {
        return {
          icon: X,
          label: 'Not delivered',
          tone: 'text-destructive',
          detail: message.last_error ?? 'The network could not deliver it to the phone.',
        }
      }
      return { icon: Check, label: 'Sent', tone: '' }
  }
}

export function MessageStatus({
  message,
  className,
}: {
  message: PhoneOutboundMessage
  className?: string
}) {
  const { icon: Icon, label, tone, detail } = look(message)
  const onBubble = message.status === 'failed' || message.delivery_status === 'failed'

  const content = (
    <span title={label} className={cn('inline-flex items-center gap-1', tone, className)}>
      {Icon ? <Icon className="size-3.5" aria-hidden /> : null}
      <span className={cn(Icon && !onBubble && 'sr-only')}>{label}</span>
    </span>
  )

  if (!detail) return content

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            className="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
          />
        }
      >
        {content}
        <span className="sr-only">: {detail}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64 break-words">{detail}</TooltipContent>
    </Tooltip>
  )
}

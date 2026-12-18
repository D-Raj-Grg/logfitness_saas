'use client'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

// Under this, two clamped lines already show the whole message, so there is
// nothing more to open.
const SHORT_MESSAGE = 90

/**
 * The wording, cut to two lines so the table fits the screen. The full text
 * opens on hover for a mouse and on tap for a phone -- the same popover, so
 * touch is not left with a tooltip it can never reach.
 */
export function AnnouncementMessage({ title, body }: { title: string; body: string }) {
  const text = body.trim()
  if (!text) return null

  if (text.length <= SHORT_MESSAGE && !text.includes('\n')) {
    return (
      <span className="line-clamp-2 text-xs break-words text-muted-foreground">{text}</span>
    )
  }

  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={200}
        className="group flex w-full min-w-0 flex-col items-start gap-0.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        aria-label={`Show the full message for ${title}`}
      >
        <span className="line-clamp-2 text-xs break-words text-muted-foreground">
          {text}
        </span>
        <span className="text-xs font-medium text-foreground underline-offset-2 group-hover:underline">
          More
        </span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(24rem,calc(100vw-2rem))] gap-2">
        <span className="font-medium break-words">{title}</span>
        <p className="max-h-[50dvh] overflow-y-auto text-sm break-words whitespace-pre-wrap text-muted-foreground">
          {text}
        </p>
      </PopoverContent>
    </Popover>
  )
}

'use client'

import { useEffect, useState } from 'react'

import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'

// A first guess for the server render, before anything can be measured:
// past this, two lines usually are not enough. The browser then measures the
// real clamp and corrects it either way.
const LIKELY_CLAMPED = 90

/**
 * The wording, cut to two lines so the table fits the screen. The full text
 * opens on hover for a mouse and on tap for a phone -- the same popover, so
 * touch is not left with a tooltip it can never reach. "More" is offered
 * whenever the two lines actually cut something off at the current width,
 * which on a narrow column can be a message of forty characters.
 */
export function AnnouncementMessage({ title, body }: { title: string; body: string }) {
  const text = body.trim()
  // Line breaks collapse in the clamped preview, so a message with them is
  // never fully shown there.
  const multiline = text.includes('\n')

  const [element, setElement] = useState<HTMLSpanElement | null>(null)
  const [clamped, setClamped] = useState(text.length > LIKELY_CLAMPED)

  useEffect(() => {
    if (!element) return
    const measure = () => setClamped(element.scrollHeight > element.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, text])

  if (!text) return null

  const preview = (
    <span ref={setElement} className="line-clamp-2 text-xs break-words text-muted-foreground">
      {text}
    </span>
  )

  if (!clamped && !multiline) return preview

  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        delay={200}
        className="group flex w-full min-w-0 flex-col items-start gap-0.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        aria-label={`Show the full message for ${title}`}
      >
        {preview}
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

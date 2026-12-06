import { smsLength } from '@/lib/phone/sms-length'
import { cn } from '@/lib/utils'

export const PHONE_MAX_CHARS = 1000

/**
 * "42 / 1000 · 1 SMS". The part count is what the SIM pack (or the gateway)
 * charges for, so it is shown next to the characters; Nepali text goes as
 * UCS-2 and fills a part at 70 (67 once split), which is the surprise worth flagging.
 */
export function SmsCounter({ text, id }: { text: string; id?: string }) {
  const length = smsLength(text)
  const over = length.chars > PHONE_MAX_CHARS

  return (
    <p
      id={id}
      className={cn(
        'text-xs tabular-nums',
        over ? 'font-medium text-destructive' : 'text-muted-foreground'
      )}
    >
      {length.chars} / {PHONE_MAX_CHARS}
      {length.parts > 0 ? (
        <>
          {' · '}
          {length.parts} SMS
          {length.encoding === 'UCS-2' ? ' (Unicode)' : ''}
          {`, ${length.remaining} left in this part`}
        </>
      ) : null}
    </p>
  )
}

import { EXPIRED_DAYS_MAX } from '@/lib/reports/expired'

/**
 * How long ago an expired member's plan ended, as the composer asks for it and
 * as the log repeats it. Days, counted from 1 (yesterday); no `max` means "or
 * longer".
 */
export type ExpiredRange = { min: number; max: number | null }

export const EXPIRED_CHOICES = [
  { value: 'any', label: 'Any time' },
  { value: '1-30', label: '1-30 days ago', range: { min: 1, max: 30 } },
  { value: '31-60', label: '31-60 days ago', range: { min: 31, max: 60 } },
  { value: '61-90', label: '61-90 days ago', range: { min: 61, max: 90 } },
  { value: 'over-60', label: 'Over 60 days ago', range: { min: 61, max: null } },
  { value: 'custom', label: 'Custom' },
] as const satisfies readonly { value: string; label: string; range?: ExpiredRange }[]

export type ExpiredChoice = (typeof EXPIRED_CHOICES)[number]['value']

/** The control's own state. The two inputs stay as typed, so "3" on the way to
 * "31" is not rewritten under the desk's fingers. */
export type ExpiredPick = { choice: ExpiredChoice; from: string; to: string }

export const ANY_TIME: ExpiredPick = { choice: 'any', from: '', to: '' }

function presetRange(choice: ExpiredChoice): ExpiredRange | null {
  const found = EXPIRED_CHOICES.find((item) => item.value === choice)
  return found && 'range' in found ? found.range : null
}

/** A range as the control shows it: the matching choice, or Custom. */
export function pickFromRange(range: ExpiredRange | null | undefined): ExpiredPick {
  if (!range) return ANY_TIME
  const preset = EXPIRED_CHOICES.find(
    (item) => 'range' in item && item.range.min === range.min && item.range.max === range.max
  )
  return {
    choice: preset?.value ?? 'custom',
    from: String(range.min),
    to: range.max === null ? '' : String(range.max),
  }
}

/**
 * The days a link asked for. Days that do not make a range stay in Custom as
 * they came, unfinished, which holds the send back. They never become "Any
 * time": a mistyped link must not reach more people than it named.
 */
export function pickFromLink(days: { from: string; to: string }): ExpiredPick {
  const custom: ExpiredPick = { choice: 'custom', ...days }
  const resolved = resolvePick(custom)
  return resolved.range ? pickFromRange(resolved.range) : custom
}

/** Moves to another choice. Custom starts from the days that were picked. */
export function changeChoice(pick: ExpiredPick, choice: ExpiredChoice): ExpiredPick {
  if (choice === 'custom') return { ...pick, choice }
  const range = presetRange(choice)
  return range ? pickFromRange(range) : ANY_TIME
}

function days(value: string): number | null {
  const text = value.trim()
  if (!/^\d{1,4}$/.test(text)) return null
  const number = Number(text)
  return number >= 1 && number <= EXPIRED_DAYS_MAX ? number : null
}

/** What the control means. `error` is set while a custom range is not one yet. */
export function resolvePick(
  pick: ExpiredPick
): { range: ExpiredRange | null; error?: never } | { range?: never; error: string } {
  if (pick.choice === 'any') return { range: null }
  const preset = presetRange(pick.choice)
  if (preset) return { range: preset }

  if (pick.from.trim() === '') return { error: 'Fill in the first number of days.' }
  const min = days(pick.from)
  if (min === null) return { error: `Use whole days from 1 to ${EXPIRED_DAYS_MAX}.` }
  if (pick.to.trim() === '') return { range: { min, max: null } }
  const max = days(pick.to)
  if (max === null) return { error: `Use whole days from 1 to ${EXPIRED_DAYS_MAX}.` }
  if (max < min) return { error: 'The second number must be the same or higher.' }
  return { range: { min, max } }
}

/** "plan ended 31-60 days ago", or null when there is no limit. */
export function describeExpiredRange(
  min: number | null | undefined,
  max: number | null | undefined
): string | null {
  if (min == null && max == null) return null
  if (max == null) {
    return min! > 1 ? `plan ended over ${min! - 1} days ago` : 'plan ended 1 or more days ago'
  }
  if (min == null) return `plan ended up to ${max} days ago`
  if (min === max) return `plan ended ${min} day${min === 1 ? '' : 's'} ago`
  return `plan ended ${min}-${max} days ago`
}

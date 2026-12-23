import { useMemo, useSyncExternalStore } from 'react'

/**
 * Which announcements this tab has tried to send, and under what id.
 *
 * A send can reach the database while its answer is lost on the way back. The
 * same message must then go again under the same id, which the database answers
 * with the first announcement and no second text. So the id belongs to the
 * content, is written down before the call, and outlives the form: an error
 * screen, a remount and a reload all find it again. Only a confirmed success
 * lets it go.
 */
export type SendAttempt = {
  id: string
  content: string
  /** `unknown` from before the call until an answer says otherwise. */
  status: 'unknown' | 'refused'
  /** The desk has sent something else since, told that this one may be out. */
  acknowledged?: boolean
}

const KEY = 'lg_announcement_attempts'
const EMPTY = '[]'

// Private windows and full storage both throw. This copy lasts as long as the
// page does, which still covers the error screen and its "Try again".
let memory = EMPTY
let storageBroken = false
const listeners = new Set<() => void>()

function snapshot(): string {
  if (storageBroken) return memory
  try {
    return sessionStorage.getItem(KEY) ?? EMPTY
  } catch {
    storageBroken = true
    return memory
  }
}

function parse(text: string): SendAttempt[] {
  try {
    const value: unknown = JSON.parse(text)
    return Array.isArray(value) ? (value as SendAttempt[]) : []
  } catch {
    return []
  }
}

function write(attempts: SendAttempt[]) {
  memory = JSON.stringify(attempts)
  try {
    sessionStorage.setItem(KEY, memory)
    storageBroken = false
  } catch {
    storageBroken = true
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useSendAttempts(): SendAttempt[] {
  const text = useSyncExternalStore(subscribe, snapshot, () => EMPTY)
  return useMemo(() => parse(text), [text])
}

/** Everything that makes two announcements the same one, off the form itself. */
export function announcementContent(form: FormData): string {
  const text = (name: string) =>
    String(form.get(name) ?? '')
      .replace(/\r\n/g, '\n')
      .trim()
  return JSON.stringify([
    text('title'),
    text('body'),
    text('audience'),
    text('branchId'),
    form.getAll('memberStatuses').map(String).sort(),
    text('visitorDays'),
    text('expiredMinDays'),
    text('expiredMaxDays'),
    text('scheduledFor'),
  ])
}

/** Call right before sending. `repeat` is true when an earlier try of the same
 * content never got an answer. */
export function beginAttempt(content: string): { id: string; repeat: boolean } {
  const all = parse(snapshot())
  const known = all.find((item) => item.content === content)
  const id = known?.id ?? crypto.randomUUID()
  // A refused one with other content was never sent and is not coming back.
  const others = all.filter((item) => item.content !== content && item.status === 'unknown')
  write([...others, { id, content, status: 'unknown' }])
  return { id, repeat: known?.status === 'unknown' }
}

/** The database has it. Anything still unanswered was warned about by now. */
export function confirmSent(id: string) {
  write(
    parse(snapshot())
      .filter((item) => item.id !== id)
      .map((item) => ({ ...item, acknowledged: true }))
  )
}

/** The answer was no, so nothing went out. */
export function confirmRefused(id: string) {
  write(
    parse(snapshot()).map((item) => (item.id === id ? { ...item, status: 'refused' } : item))
  )
}

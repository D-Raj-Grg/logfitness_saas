import { todayInTimezone } from '@/lib/format'
import type { SendQueue } from '@/lib/notifications/delivery-state'
import { sentTodayFor, smsModemOnline, type SmsModemStatus } from '@/lib/notifications/sms-modem'

/** The facts a row needs to say when it goes. Defaults mirror the database's. */
export function sendQueue({
  route,
  settings,
  modems,
  line,
}: {
  route: SendQueue['route']
  settings: unknown
  modems: { status: 'active' | 'disabled'; modem: SmsModemStatus | null }[]
  line: { positions: Record<string, number>; refusing: boolean }
}): SendQueue {
  const bag = (typeof settings === 'object' && settings ? settings : {}) as Record<string, unknown>
  const setting = (key: string, fallback: number) => Number(bag[key]) || fallback

  const active = modems.flatMap((device) =>
    device.status === 'active' && device.modem?.enabled ? [device.modem] : []
  )
  const online = active.filter((modem) => smsModemOnline(modem))
  const modem = online[0] ?? active[0]
  const today = todayInTimezone()

  let hold: string | null = null
  // No modem in view (another branch's device) says nothing about whether it is up.
  if (route === 'sim' && active.length > 0) {
    if (active.some((m) => m.paused)) hold = 'SMS paused on the device'
    else if (online.length === 0) hold = 'SIM offline'
    else if (online.every((m) => sentTodayFor(m, today) >= m.daily_limit)) {
      hold = 'daily limit reached'
    } else if (line.refusing) hold = 'network refusing SMS'
  }

  return {
    route,
    gapSec: modem?.send_gap_sec ?? 30,
    maxTries: setting('sms_retry_max', 4),
    giveUpHours: setting('sms_give_up_hours', 24),
    hold,
    positions: line.positions,
  }
}

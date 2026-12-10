/**
 * Plain helpers over an `sms_modems` row, shared by the server pages and the
 * client card. No imports from the server: a client component calls these on
 * every 15 s refresh, and the rules must read the same as the database's
 * (docs/sms-modem.md).
 */

export type SmsModemStatus = {
  device_id: string
  enabled: boolean
  paused: boolean
  daily_limit: number
  balance_ussd: string | null
  last_seen_at: string | null
  fw: string | null
  csq: number | null
  operator: string | null
  sim_state: string | null
  reg_state: string | null
  balance_text: string | null
  balance_at: string | null
  sent_today: number
  sent_day: string | null
  last_error: string | null
  updated_at: string
  /** Call forwarding (Phone page): 98XXXXXXXX or null when off. */
  forward_number: string | null
  forward_after_sec: number
  forward_state: CallForwardState
  forward_checked_at: string | null
  delivery_reports: boolean
  /** The SIM's SMS centre number as it last reported it. */
  smsc: string | null
  smsc_checked_at: string | null
  /** Seconds the SIM waits between SMS (and between the parts of a long one). 5..300. */
  send_gap_sec: number
  /** Minutes the SIM stops sending after the network refuses one (CMS 38 etc.). 0 = off. */
  network_pause_min: number
}

export type CallForwardState = 'off' | 'pending' | 'on' | 'failed'

export type DeviceCommandKind =
  | 'restart_sim'
  | 'restart_device'
  | 'check_balance'
  | 'test_sms'
  | 'set_call_forward'
  | 'clear_call_forward'
  | 'check_call_forward'
  | 'check_smsc'
  | 'set_smsc'
export type DeviceCommandStatus = 'queued' | 'picked' | 'done' | 'failed' | 'expired'

export type DeviceCommandView = {
  id: string
  command: DeviceCommandKind
  status: DeviceCommandStatus
  result: string | null
  created_at: string
  picked_at: string | null
  done_at: string | null
}

/** The heartbeat is every 60 s; three missed ones is offline. */
export const MODEM_ONLINE_WINDOW_MS = 3 * 60_000

/**
 * The contract's online rule, verbatim: enabled, not paused, seen in the last
 * three minutes, SIM ready and registered at home or roaming. `now` is passed
 * in so a server render and a client tick agree on the same instant.
 */
export function smsModemOnline(modem: SmsModemStatus | null, now: number = Date.now()) {
  if (!modem) return false
  if (!modem.enabled || modem.paused) return false
  if (!modem.last_seen_at) return false
  if (now - new Date(modem.last_seen_at).getTime() > MODEM_ONLINE_WINDOW_MS) return false
  if (modem.sim_state !== 'READY') return false
  return modem.reg_state === 'home' || modem.reg_state === 'roaming'
}

/** Why a modem is not online, in one short phrase; null when it is. */
export function smsModemOfflineReason(modem: SmsModemStatus | null, now: number = Date.now()) {
  if (!modem) return 'Never reported in'
  if (!modem.enabled) return 'Turned off here'
  if (modem.paused) return 'Paused on the device'
  if (!modem.last_seen_at) return 'Never reported in'
  if (now - new Date(modem.last_seen_at).getTime() > MODEM_ONLINE_WINDOW_MS) {
    return 'Not heard from in over 3 minutes'
  }
  if (modem.sim_state !== 'READY') return `SIM: ${modem.sim_state ?? 'unknown'}`
  if (modem.reg_state !== 'home' && modem.reg_state !== 'roaming') {
    return `Network: ${modem.reg_state ?? 'unknown'}`
  }
  return null
}

/**
 * CSQ 0..31 → 0..4 bars, by the usual GSM thresholds (≈ -113, -103, -93, -83
 * dBm). 99 is "unknown" and draws no bars.
 */
export function signalBars(csq: number | null) {
  if (csq == null || csq === 99 || csq < 0) return 0
  if (csq >= 20) return 4
  if (csq >= 15) return 3
  if (csq >= 10) return 2
  if (csq >= 2) return 1
  return 0
}

/** dBm = -113 + 2·csq, null when the modem does not know. */
export function signalDbm(csq: number | null) {
  if (csq == null || csq === 99 || csq < 0) return null
  return -113 + 2 * csq
}

/**
 * Parts sent on the gym's current day. `sent_today` is only rolled over by the
 * next heartbeat, so a counter left over from yesterday reads as 0 here rather
 * than as yesterday's total.
 */
export function sentTodayFor(modem: SmsModemStatus, today: string) {
  return modem.sent_day === today ? modem.sent_today : 0
}

export const DEVICE_COMMAND_LABELS: Record<DeviceCommandKind, string> = {
  restart_sim: 'Restart SIM',
  restart_device: 'Restart device',
  check_balance: 'Check balance',
  test_sms: 'Test SMS',
  set_call_forward: 'Turn on call forwarding',
  clear_call_forward: 'Turn off call forwarding',
  check_call_forward: 'Check forwarding with the operator',
  check_smsc: 'Read the SMS centre number',
  set_smsc: 'Change the SMS centre number',
}

export const DEVICE_COMMAND_STATUS_LABELS: Record<DeviceCommandStatus, string> = {
  queued: 'Waiting for the device',
  picked: 'Device is on it',
  done: 'Done',
  failed: 'Failed',
  expired: 'Expired (device never picked it up)',
}

export function commandFinished(status: DeviceCommandStatus) {
  return status === 'done' || status === 'failed' || status === 'expired'
}

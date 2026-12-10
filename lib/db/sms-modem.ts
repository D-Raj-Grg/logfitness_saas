import { createClient } from '@/lib/supabase/server'
import { DEFAULT_TIMEZONE, todayInTimezone } from '@/lib/format'
import type {
  DeviceCommandKind,
  DeviceCommandView,
  SmsModemStatus,
} from '@/lib/notifications/sms-modem'
import { sentTodayFor, smsModemOnline } from '@/lib/notifications/sms-modem'
import type { Json } from '@/lib/types/database'

function unwrap<T>(result: { data: unknown; error: { message: string; code?: string } | null }) {
  if (result.error) throw result.error
  return result.data as T
}

/** A device flagged as carrying a SIM, with its modem row once it has reported. */
export type SmsModemDevice = {
  id: string
  name: string
  branch_id: string
  status: 'active' | 'disabled'
  last_seen_at: string | null
  modem: SmsModemStatus | null
}

const MODEM_COLUMNS =
  'device_id, enabled, paused, daily_limit, balance_ussd, ' +
  'last_seen_at, fw, csq, operator, sim_state, reg_state, balance_text, balance_at, sent_today, ' +
  'sent_day, last_error, updated_at, forward_number, forward_after_sec, forward_state, ' +
  'smsc, smsc_checked_at, ' +
  'forward_checked_at, delivery_reports, send_gap_sec, network_pause_min'

/**
 * Every device with `sms_modem` on, and its live status. RLS shows staff their
 * own org's rows; the `sms_modems` row is absent until the first heartbeat.
 */
export async function listSmsModemDevices(): Promise<SmsModemDevice[]> {
  const supabase = await createClient()

  const [devices, modems] = await Promise.all([
    supabase
      .from('devices')
      .select('id, name, branch_id, status, last_seen_at')
      .eq('sms_modem', true)
      .order('name'),
    supabase.from('sms_modems').select(MODEM_COLUMNS),
  ])

  const deviceRows = unwrap<Omit<SmsModemDevice, 'modem'>[]>(devices) ?? []
  const modemRows = unwrap<SmsModemStatus[]>(modems) ?? []
  const byDevice = new Map(modemRows.map((row) => [row.device_id, row]))

  return deviceRows.map((device) => ({ ...device, modem: byDevice.get(device.id) ?? null }))
}

/**
 * How many SMS parts the SIM can still send today, or null when no modem is
 * online. An estimate for the announcement composer, not a promise: the SIM
 * may go offline before the batch is sent.
 */
export async function smsModemRemainingToday(): Promise<number | null> {
  const devices = await listSmsModemDevices()
  const today = todayInTimezone(DEFAULT_TIMEZONE)
  const now = Date.now()

  const left = devices
    .filter((device) => device.status === 'active' && smsModemOnline(device.modem, now))
    .map((device) =>
      device.modem ? Math.max(0, device.modem.daily_limit - sentTodayFor(device.modem, today)) : 0
    )
  // sms_modem_online() prefers a modem still under its limit, so the best one
  // is the one that sends.
  return left.length ? Math.max(...left) : null
}

export async function setDeviceSmsModem(deviceId: string, on: boolean) {
  const supabase = await createClient()
  return unwrap<Json>(
    await supabase.rpc('set_device_sms_modem', { p_device_id: deviceId, p_on: on })
  )
}

/**
 * Only the fields given are written: the RPC coalesces every null to the
 * stored value, so the on/off switch and the settings form never overwrite
 * each other. The SIM no longer hands over to a gateway (one route per org,
 * org setting `sms_route`), so the old fallback fields are not sent.
 */
export async function updateSmsModemSettings(args: {
  deviceId: string
  enabled?: boolean
  dailyLimit?: number
  balanceUssd?: string | null
  sendGapSec?: number
  networkPauseMin?: number
}) {
  const supabase = await createClient()
  return unwrap<Json>(
    await supabase.rpc('update_sms_modem_settings', {
      p_device_id: args.deviceId,
      p_enabled: args.enabled,
      p_daily_limit: args.dailyLimit,
      // A blank field clears the code: sent as '' (the RPC stores
      // nullif(p_balance_ussd, '')); undefined leaves it alone. See Console
      // notes in docs/sms-modem.md.
      p_balance_ussd: args.balanceUssd === undefined ? undefined : (args.balanceUssd ?? ''),
      p_send_gap_sec: args.sendGapSec,
      p_network_pause_min: args.networkPauseMin,
    })
  )
}

const COMMAND_COLUMNS = 'id, command, status, result, created_at, picked_at, done_at'

export async function queueDeviceCommand(
  deviceId: string,
  command: DeviceCommandKind,
  args: Json = {}
): Promise<DeviceCommandView> {
  const supabase = await createClient()
  const row = unwrap<DeviceCommandView>(
    await supabase.rpc('queue_device_command', {
      p_device_id: deviceId,
      p_command: command,
      p_args: args,
    })
  )
  return {
    id: row.id,
    command: row.command,
    status: row.status,
    result: row.result,
    created_at: row.created_at,
    picked_at: row.picked_at,
    done_at: row.done_at,
  }
}

/**
 * One command's progress. A command never picked is only marked `expired`
 * lazily (in the heartbeat and in reads), so the 10-minute rule is applied
 * here as well rather than leaving the console spinning on a dead device.
 */
export async function readDeviceCommand(commandId: string): Promise<DeviceCommandView | null> {
  const supabase = await createClient()
  const row = unwrap<DeviceCommandView | null>(
    await supabase.from('device_commands').select(COMMAND_COLUMNS).eq('id', commandId).maybeSingle()
  )
  if (!row) return null

  if (row.status === 'queued' && Date.now() - new Date(row.created_at).getTime() > 10 * 60_000) {
    return { ...row, status: 'expired' }
  }
  return row
}

/**
 * The latest SMS centre command per device, so a failure (old firmware, SIM not
 * ready) is shown instead of leaving "not read yet" with no reason.
 */
export async function lastSmscTries(deviceIds: string[]) {
  const supabase = await createClient()
  const tries: Record<string, { status: string; result: string | null }> = {}
  await Promise.all(
    deviceIds.map(async (deviceId) => {
      const { data, error } = await supabase
        .from('device_commands')
        .select('status, result')
        .eq('device_id', deviceId)
        .in('command', ['check_smsc', 'set_smsc'])
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (error) throw error
      if (data) tries[deviceId] = data
    })
  )
  return tries
}

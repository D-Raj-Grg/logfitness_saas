import { createClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/types/database'

export type DeviceStatus = Database['public']['Enums']['device_status']

/**
 * What the console may see of a reader. The *_hash columns are deliberately
 * absent: the select below names its columns, so no hash ever leaves the database even
 * though RLS would let staff read it.
 */
export type DeviceListRow = {
  id: string
  branch_id: string
  name: string
  key_prefix: string
  status: DeviceStatus
  last_seen_at: string | null
  created_at: string
  /** Carries a SIM800L: sends SMS as well as answering the door. */
  sms_modem: boolean
  /** Address on the gym WiFi, as the reader last reported it. */
  lan_ip: string | null
  /** The current key was issued to an owner, which SMS needs. */
  key_owner_only: boolean
  /** A new key waits until the reader first connects with it. Null = none. */
  pending_key_prefix: string | null
  pending_owner_only: boolean | null
  pending_for: 'rotate' | 'sms' | null
  pending_since: string | null
  /** When a reader was last refused for sending a replaced key. */
  old_key_seen_at: string | null
}

/** register_device() hands back the plaintext key exactly once. */
export type RegisteredDevice = { device_id: string; name: string; key: string }

/** rotate_device_key() and replace_device_key_now() likewise: the new key, once. */
export type RotatedDeviceKey = { device_id: string; key: string }

function unwrap<T>(result: {
  data: unknown
  error: { message: string; code?: string } | null
}) {
  if (result.error) throw result.error
  return result.data as T
}

/**
 * Readers the caller can manage. RLS shows every reader in the org to any
 * staff member, but the write RPCs refuse a manager outside their branches, so
 * a manager's list is narrowed to match what they can actually change.
 */
export async function listDevices(branchIds?: string[] | null): Promise<DeviceListRow[]> {
  const supabase = await createClient()

  let request = supabase
    .from('devices')
    .select(
      'id, branch_id, name, key_prefix, status, last_seen_at, created_at, sms_modem, lan_ip, ' +
        'key_owner_only, pending_key_prefix, pending_owner_only, pending_for, pending_since, ' +
        'old_key_seen_at'
    )
    .order('name')

  if (branchIds) request = request.in('branch_id', branchIds)

  return unwrap<DeviceListRow[]>(await request) ?? []
}

export async function registerDevice(args: { branchId: string; name: string }) {
  const supabase = await createClient()
  return unwrap<RegisteredDevice>(
    await supabase.rpc('register_device', {
      p_branch_id: args.branchId,
      p_name: args.name,
    })
  )
}

/** The new key waits: the old one works until the reader connects with the new one. */
export async function rotateDeviceKey(deviceId: string) {
  const supabase = await createClient()
  return unwrap<RotatedDeviceKey>(
    await supabase.rpc('rotate_device_key', { p_device_id: deviceId })
  )
}

/** The old key stops now: the door refuses cards until the reader is flashed. */
export async function replaceDeviceKeyNow(deviceId: string) {
  const supabase = await createClient()
  return unwrap<RotatedDeviceKey>(
    await supabase.rpc('replace_device_key_now', { p_device_id: deviceId })
  )
}

/** Drop the waiting key. One that waited for the SIM turns the SIM modem off too. */
export async function cancelPendingDeviceKey(deviceId: string) {
  const supabase = await createClient()
  return unwrap<{ device_id: string; sms_modem: boolean }>(
    await supabase.rpc('cancel_pending_device_key', { p_device_id: deviceId })
  )
}

/** Rename and/or enable/disable. Undefined leaves that field as it is. */
export async function updateDevice(args: {
  deviceId: string
  name?: string
  status?: DeviceStatus
}) {
  const supabase = await createClient()
  return unwrap<
    Omit<
      Database['public']['Tables']['devices']['Row'],
      'key_hash' | 'pending_key_hash' | 'previous_key_hash'
    >
  >(
    await supabase.rpc('update_device', {
      p_device_id: args.deviceId,
      p_name: args.name,
      p_status: args.status,
    })
  )
}

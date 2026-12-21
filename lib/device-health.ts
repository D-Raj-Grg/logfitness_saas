/**
 * Whether a door reader needs someone to look at it. Pure, with no server
 * imports: the devices table, the dashboard alert and the test all call it.
 */

/** A reader calls in at least every few minutes; this long without one is not a blip. */
export const DEVICE_OFFLINE_AFTER_MS = 15 * 60_000

export type DeviceHealthInput = {
  status: 'active' | 'disabled'
  last_seen_at: string | null
  /** When a reader was last refused for sending a key that was replaced. */
  old_key_seen_at: string | null
}

export type DeviceHealth = {
  kind: 'ok' | 'disabled' | 'never' | 'offline' | 'old_key'
  /** When the reader last worked; absent if it never has. */
  since?: string
}

/** `now` is passed in so a server render and the client agree on one instant. */
export function deviceHealth(device: DeviceHealthInput, now: number): DeviceHealth {
  if (device.status !== 'active') return { kind: 'disabled' }

  const seen = device.last_seen_at
  const since = seen ? { since: seen } : {}

  if (
    device.old_key_seen_at &&
    (!seen || Date.parse(device.old_key_seen_at) > Date.parse(seen))
  ) {
    return { kind: 'old_key', ...since }
  }
  if (!seen) return { kind: 'never' }
  if (now - Date.parse(seen) > DEVICE_OFFLINE_AFTER_MS) return { kind: 'offline', ...since }
  return { kind: 'ok' }
}

/** What is wrong and what to do about it. Null when nobody has to act. */
export function deviceProblem(health: DeviceHealth): { label: string; advice: string } | null {
  switch (health.kind) {
    case 'old_key':
      return {
        label: 'Old key',
        advice: 'This reader still uses a key that was replaced. Flash it with the new key.',
      }
    case 'offline':
      return { label: 'Offline', advice: 'Check its power and the gym WiFi.' }
    default:
      return null
  }
}

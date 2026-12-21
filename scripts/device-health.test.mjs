// Run: node --test scripts/device-health.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { deviceHealth, deviceProblem } from '../lib/device-health.ts'

const now = Date.parse('2026-12-21T12:00:00Z')
const minutesAgo = (minutes) => new Date(now - minutes * 60_000).toISOString()
const device = (extra = {}) => ({
  status: 'active',
  last_seen_at: minutesAgo(1),
  old_key_seen_at: null,
  ...extra,
})

test('a reader seen in the last 15 minutes is ok', () => {
  assert.deepEqual(deviceHealth(device(), now), { kind: 'ok' })
  assert.equal(deviceHealth(device({ last_seen_at: minutesAgo(15) }), now).kind, 'ok')
})

test('a reader not seen for over 15 minutes is offline since it was last seen', () => {
  const last_seen_at = minutesAgo(16)
  assert.deepEqual(deviceHealth(device({ last_seen_at }), now), {
    kind: 'offline',
    since: last_seen_at,
  })
})

test('a refused old key wins over ok, offline and never', () => {
  const old_key_seen_at = minutesAgo(0.5)
  for (const last_seen_at of [minutesAgo(1), minutesAgo(60)]) {
    assert.deepEqual(deviceHealth(device({ last_seen_at, old_key_seen_at }), now), {
      kind: 'old_key',
      since: last_seen_at,
    })
  }
  assert.deepEqual(deviceHealth(device({ last_seen_at: null, old_key_seen_at }), now), {
    kind: 'old_key',
  })
})

test('an old key seen before the last good contact is over', () => {
  assert.equal(deviceHealth(device({ old_key_seen_at: minutesAgo(5) }), now).kind, 'ok')
})

test('disabled and never connected readers raise no alarm', () => {
  const disabled = deviceHealth(
    device({ status: 'disabled', last_seen_at: minutesAgo(60), old_key_seen_at: minutesAgo(1) }),
    now
  )
  const never = deviceHealth(device({ last_seen_at: null }), now)
  assert.equal(disabled.kind, 'disabled')
  assert.equal(never.kind, 'never')
  assert.equal(deviceProblem(disabled), null)
  assert.equal(deviceProblem(never), null)
})

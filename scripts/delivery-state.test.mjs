// Run: node --test scripts/delivery-state.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { deliveryState, roughly } from '../lib/notifications/delivery-state.ts'

const now = new Date('2026-12-11T06:00:00Z').getTime()
const at = (value) => value.slice(11, 16)
const queue = {
  route: 'sim',
  gapSec: 61,
  maxTries: 4,
  giveUpHours: 24,
  hold: null,
  positions: { a: 12 },
}
const row = (extra = {}) => ({
  id: 'a',
  status: 'queued',
  channel: 'sms',
  attempts: 0,
  next_attempt_at: '2026-12-11T05:00:00Z',
  scheduled_for: '2026-12-11T05:00:00Z',
  retry_window_started_at: '2026-12-11T05:00:00Z',
  sent_at: null,
  delivered_at: null,
  delivery_status: null,
  last_error: null,
  ...extra,
})
const state = (extra, q = queue) => deliveryState(row(extra), q, at, now)

test('a due SMS shows its place and a rough wait', () => {
  assert.deepEqual(state(), { label: 'Queued · #12', tone: 'queued', lines: ['about 13 min'] })
  assert.equal(roughly(59 * 61), 'about 60 min')
  assert.equal(roughly(240 * 61), 'about 4 h')
})

test('a later one is scheduled, a tried one is retrying', () => {
  assert.deepEqual(state({ scheduled_for: '2026-12-11T09:00:00Z' }).lines, ['goes 09:00'])
  assert.deepEqual(state({ attempts: 1, next_attempt_at: '2026-12-11T06:05:00Z' }).lines, [
    'try 2 of 4 · not before 06:05',
  ])
})

test('a message the SIM handed back is not "Scheduled"', () => {
  const back = { next_attempt_at: '2026-12-11T06:01:00Z', last_error: 'SIM paused after' }
  assert.equal(state(back, { ...queue, hold: 'network refusing SMS' }).label, 'On hold')
})

test('a held SIM gives no estimate, only when it gives up', () => {
  const held = state({}, { ...queue, hold: 'network refusing SMS' })
  assert.equal(held.label, 'On hold')
  assert.deepEqual(held.lines, ['network refusing SMS', 'gives up 05:00'])
})

test('sent and delivered carry their times', () => {
  const sent = { status: 'sent', sent_at: '2026-12-11T05:42:00Z' }
  assert.deepEqual(state({ ...sent, delivery_status: 'pending' }).lines, [
    'sent 05:42',
    'no delivery report yet',
  ])
  assert.deepEqual(
    state({ ...sent, delivery_status: 'delivered', delivered_at: '2026-12-11T05:43:00Z' }).lines,
    ['sent 05:42', 'delivered 05:43 (1 min)']
  )
})

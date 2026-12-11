// Run: node --test scripts/bulk-retry.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  defaultTicks,
  isSettled,
  planBulkRetry,
  stillSendable,
} from '../lib/notifications/bulk-retry.ts'

const now = new Date('2026-12-11T00:00:00Z')
const row = (id, event, created_at, extra = {}) => ({
  id,
  event,
  created_at,
  status: 'failed',
  member_id: 'm1',
  channel: 'sms',
  ...extra,
})

test('plain failed, cancelled and skipped rows are re-queued; others are not', () => {
  const plan = planBulkRetry(
    [
      row('a', 'dues_reminder', '2026-12-10T00:00:00Z'),
      row('b', 'dues_reminder', '2026-11-10T00:00:00Z', { status: 'cancelled' }),
      row('c', 'payment_received', '2026-12-10T00:00:00Z', { status: 'sent' }),
    ],
    [],
    [],
    now
  )
  assert.deepEqual(plan.resend.map((r) => r.id), ['a', 'b'])
  assert.equal(plan.old, 1)
  assert.equal(plan.newPin.length, 0)
})

test('one new PIN per member, from the newest failed row', () => {
  const rows = [
    row('old', 'app_invite_ios', '2026-12-09T01:00:00Z'),
    row('new', 'app_invite_android', '2026-12-09T02:00:00Z'),
  ]
  const plan = planBulkRetry(rows, rows, [], now)
  assert.deepEqual(plan.newPin.map((r) => r.id), ['new'])
  assert.equal(plan.superseded, 1)
})

test('no new PIN when a newer PIN message already exists or is waiting', () => {
  const failed = row('a', 'app_invite', '2026-12-09T01:00:00Z')
  const sentLater = row('b', 'app_invite', '2026-12-09T05:00:00Z', { status: 'sent' })
  assert.equal(planBulkRetry([failed], [failed, sentLater], [], now).newPin.length, 0)

  const waiting = planBulkRetry([failed], [failed], ['m1'], now)
  assert.equal(waiting.newPin.length, 0)
  assert.equal(waiting.superseded, 1)
})

test('a PIN row with no member cannot be sent again', () => {
  const orphan = row('a', 'pin_reset', '2026-12-09T01:00:00Z', { member_id: null })
  const plan = planBulkRetry([orphan], [], [], now)
  assert.equal(plan.newPin.length, 0)
  assert.equal(plan.resend.length, 0)
})

test('a repeated reminder goes once; separate receipts all go', () => {
  const to = { to_address: '9800000000' }
  const plan = planBulkRetry(
    [
      row('due1', 'dues_reminder', '2026-12-01T00:00:00Z', { ...to, body: 'owe 500' }),
      row('due2', 'dues_reminder', '2026-12-03T00:00:00Z', { ...to, body: 'owe 700' }),
      row('pay1', 'payment_received', '2026-12-01T00:00:00Z', { ...to, body: 'got 500' }),
      row('pay2', 'payment_received', '2026-12-02T00:00:00Z', { ...to, body: 'got 700' }),
      row('pay3', 'payment_received', '2026-12-02T01:00:00Z', { ...to, body: 'got 700' }),
    ],
    [],
    [],
    now
  )
  assert.deepEqual(plan.resend.map((r) => r.id).sort(), ['due2', 'pay1', 'pay3'])
  assert.equal(plan.repeats, 2)
})

test('an older text is left out once a newer one exists, in any status', () => {
  const to = { to_address: '9800000000' }
  const older = row('due1', 'dues_reminder', '2026-12-01T00:00:00Z', { ...to, body: 'owe 500' })
  const newer = row('due2', 'dues_reminder', '2026-12-03T00:00:00Z', {
    ...to,
    body: 'owe 700',
    status: 'sent',
  })
  const receipt = row('pay1', 'payment_received', '2026-12-01T00:00:00Z', { ...to, body: 'got 500' })
  const otherReceipt = row('pay2', 'payment_received', '2026-12-02T00:00:00Z', {
    ...to,
    body: 'got 700',
    status: 'sent',
  })
  const plan = planBulkRetry([older, receipt], [], [], now, [older, newer, receipt, otherReceipt])
  assert.deepEqual(plan.resend.map((r) => r.id), ['pay1'])
  assert.equal(plan.repeats, 1)
})

const item = (id, createdAt, extra = {}) => ({
  id,
  event: 'dues_reminder',
  createdAt,
  old: false,
  pin: false,
  settled: false,
  left: false,
  ...extra,
})

test('old, paid and left messages start unticked', () => {
  const items = [
    item('new', '2026-12-10'),
    item('old', '2026-11-01', { old: true }),
    item('oldPin', '2026-11-02', { old: true, pin: true, event: 'app_invite' }),
    item('paid', '2026-12-09', { settled: true }),
    item('gone', '2026-12-08', { left: true }),
  ]
  assert.deepEqual(defaultTicks(items), ['new', 'oldPin'])
})

test('only the newest batch starts ticked', () => {
  const items = Array.from({ length: 40 }, (_, i) =>
    item(`m${i}`, `2026-12-10T00:${String(i).padStart(2, '0')}:00Z`)
  )
  const ticks = defaultTicks(items)
  assert.equal(ticks.length, 25)
  assert.equal(ticks[0], 'm39')
})

test('only ticked messages go, and a newly paid one is dropped', () => {
  const items = [
    item('a', '2026-12-10'),
    item('b', '2026-12-10'),
    item('paidSince', '2026-12-09', { settled: true }),
    item('paidTicked', '2026-12-09', { settled: true }),
  ]
  const sent = stillSendable(items, ['a', 'paidSince', 'paidTicked'], ['paidTicked'])
  assert.deepEqual(sent.map((i) => i.id), ['a', 'paidTicked'])
})

test('a reminder is settled once paid or renewed', () => {
  assert.equal(isSettled('dues_reminder', '2026-12-01', 0, []), true)
  assert.equal(isSettled('dues_reminder', '2026-12-01', 500, []), false)
  assert.equal(isSettled('renewal_reminder', '2026-12-01', 0, ['2026-12-05']), true)
  assert.equal(isSettled('renewal_reminder', '2026-12-01', 0, ['2026-11-01']), false)
  assert.equal(isSettled('payment_received', '2026-12-01', 0, []), false)
})

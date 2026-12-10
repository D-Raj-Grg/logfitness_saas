// Run: node --test scripts/latest-only.test.mjs
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { latestOnly } from '../lib/search/latest-only.ts'

function deferredSearch() {
  const calls = []
  const run = (term) => new Promise((resolve, reject) => calls.push({ term, resolve, reject }))
  return { calls, run }
}
const tick = () => new Promise((r) => setImmediate(r))

test('one request at a time; terms typed meanwhile collapse to the newest', async () => {
  const { calls, run } = deferredSearch()
  const seen = []
  const send = latestOnly(run, (term, outcome) => seen.push([term, outcome]))
  send('ra')
  send('ram')
  send('rame')
  assert.deepEqual(calls.map((c) => c.term), ['ra'])
  calls[0].resolve(1)
  await tick()
  assert.deepEqual(calls.map((c) => c.term), ['ra', 'rame'])
  calls[1].resolve(2)
  await tick()
  assert.deepEqual(seen.map(([t]) => t), ['ra', 'rame'])
})

test('a failed request is reported and does not block the next', async () => {
  const { calls, run } = deferredSearch()
  const seen = []
  const send = latestOnly(run, (term, outcome) => seen.push([term, outcome.ok]))
  send('a1')
  calls[0].reject(new Error('offline'))
  await tick()
  send('a2')
  calls[1].resolve([])
  await tick()
  assert.deepEqual(seen, [['a1', false], ['a2', true]])
})

test('the term already in flight is not requested twice', async () => {
  const { calls, run } = deferredSearch()
  const send = latestOnly(run, () => {})
  send('sita')
  send('sit')
  send('sita')
  calls[0].resolve(1)
  await tick()
  assert.equal(calls.length, 1)
})

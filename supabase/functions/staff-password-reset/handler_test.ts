// Run:  DENO_NO_PACKAGE_JSON=1 deno test --no-lock supabase/functions/staff-password-reset/
// (the repo-root package.json makes Deno look for node_modules otherwise.)
//
// Exercises the decisions in handler.ts against fake ports: who may call, the
// console's refusals and their exact sentences, and which account a password is
// ever written to. The real Supabase clients in index.ts are not under test
// here; they are thin and are checked by the deploy-time smoke in the report.

import { assert, assertEquals, assertFalse, assertStringIncludes } from 'jsr:@std/assert@1'

import {
  type Actor,
  type Deps,
  handle,
  MSG,
  type PortError,
  type Ports,
  type Result,
  type StaffRole,
  type Target,
} from './handler.ts'

const ORG = '11111111-1111-4111-8111-111111111111'
const ACTOR_ID = '22222222-2222-4222-8222-222222222222'
const TARGET_ID = '33333333-3333-4333-8333-333333333333'
const AUTH_USER = '44444444-4444-4444-8444-444444444444'
const PASSWORD = 'correct-horse-battery'
const CONSOLE = 'https://console.example'

const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const err = (error: PortError): Result<never> => ({ ok: false, error })

interface World {
  actor?: Result<Actor | null>
  target?: Result<Target | null>
  link?: Result<string | null>[] // answers to successive link calls
  createUser?: Result<string>
  setPassword?: Result<null>
  activate?: Result<null>
  recovery?: Result<null>
  hasAdmin?: boolean
}

const target = (over: Partial<Target> = {}): Target => ({
  id: TARGET_ID,
  role: 'front_desk',
  status: 'active',
  authUserId: AUTH_USER,
  email: 'desk@gym.test',
  fullName: 'Dipa Desk',
  ...over,
})

const actor = (role: StaffRole = 'owner'): Result<Actor> =>
  ok({ staffId: ACTOR_ID, orgId: ORG, role })

function setup(world: World = {}) {
  const calls: string[] = []
  const log: unknown[][] = []
  const links = [...(world.link ?? [ok(null)])]

  const ports: Ports = {
    currentStaff: () => {
      calls.push('currentStaff')
      return Promise.resolve(world.actor ?? actor())
    },
    findStaff: (staffId, orgId) => {
      calls.push(`findStaff ${staffId} ${orgId}`)
      return Promise.resolve(world.target ?? ok(target()))
    },
    linkStaffAccountByEmail: (staffId) => {
      calls.push(`link ${staffId}`)
      return Promise.resolve(links.shift() ?? ok(null))
    },
    activateStaff: (staffId, orgId) => {
      calls.push(`activate ${staffId} ${orgId}`)
      return Promise.resolve(world.activate ?? ok(null))
    },
    sendRecoveryEmail: (email, redirectTo) => {
      calls.push(`recovery ${email} ${redirectTo}`)
      return Promise.resolve(world.recovery ?? ok(null))
    },
    admin: () => {
      calls.push('admin')
      if (world.hasAdmin === false) return null
      return {
        createUser: (input) => {
          calls.push(
            `createUser ${input.email} ${input.fullName} pw=${input.password === PASSWORD}`,
          )
          return Promise.resolve(world.createUser ?? ok(AUTH_USER))
        },
        setPassword: (userId, password) => {
          calls.push(`setPassword ${userId} pw=${password === PASSWORD}`)
          return Promise.resolve(world.setPassword ?? ok(null))
        },
      }
    },
  }

  const deps: Deps = { ports: () => ports, consoleUrl: CONSOLE }

  const post = async (
    body: unknown,
    headers: Record<string, string> = { Authorization: 'Bearer jwt' },
  ) => {
    const original = console.error
    console.error = (...args: unknown[]) => void log.push(args)
    try {
      const res = await handle(
        new Request('https://fn.test/staff-password-reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: typeof body === 'string' ? body : JSON.stringify(body),
        }),
        deps,
      )
      const text = await res.text()
      return { res, text, json: text ? JSON.parse(text) : null }
    } finally {
      console.error = original
    }
  }

  return { calls, log, post, deps }
}

const valid = { staff_id: TARGET_ID, password: PASSWORD }

// --- Transport and caller -----------------------------------------------------

Deno.test('OPTIONS answers 204 and other methods 405 with Allow', async () => {
  const { deps } = setup()
  const options = await handle(new Request('https://fn.test/', { method: 'OPTIONS' }), deps)
  assertEquals(options.status, 204)
  assertEquals(options.headers.get('access-control-allow-origin'), null)

  const get = await handle(new Request('https://fn.test/', { method: 'GET' }), deps)
  assertEquals(get.status, 405)
  assertEquals(get.headers.get('allow'), 'POST, OPTIONS')
  await get.body?.cancel()
})

Deno.test('every answer is JSON and not cacheable', async () => {
  const { post } = setup()
  const { res } = await post(valid)
  assertEquals(res.headers.get('content-type'), 'application/json')
  assertEquals(res.headers.get('cache-control'), 'no-store')
})

Deno.test('no bearer token is 401 and touches nothing', async () => {
  for (
    const headers of [{}, { Authorization: '' }, { Authorization: 'Basic abc' }, {
      Authorization: 'Bearer',
    }] as Record<string, string>[]
  ) {
    const { post, calls } = setup()
    const { res, json } = await post(valid, headers)
    assertEquals(res.status, 401)
    assertEquals(json, { error: MSG.signIn })
    assertEquals(calls, [])
  }
})

Deno.test('a token Postgres rejects is 401', async () => {
  const { post, calls } = setup({
    actor: err({ message: 'JWT expired', code: 'PGRST301', status: 401 }),
  })
  const { res, json } = await post(valid)
  assertEquals(res.status, 401)
  assertEquals(json, { error: MSG.signIn })
  assertEquals(calls, ['currentStaff'])
})

Deno.test('another failure verifying the caller is a generic 500 that leaks nothing', async () => {
  const { post, log } = setup({
    actor: err({ message: 'connection to server at "10.0.0.1" failed', status: 503 }),
  })
  const { res, json, text } = await post(valid)
  assertEquals(res.status, 500)
  assertEquals(json, { error: MSG.failed })
  assertFalse(text.includes('10.0.0.1'))
  assertFalse(JSON.stringify(log).includes('10.0.0.1'))
})

Deno.test('someone who is not active staff is refused before the body is even read', async () => {
  const { post, calls } = setup({ actor: ok(null) })
  const { res, json } = await post('not json at all')
  assertEquals(res.status, 403)
  assertEquals(json, { error: MSG.notAllowed })
  assertEquals(calls, ['currentStaff'])
})

Deno.test('front desk and trainer callers are refused', async () => {
  for (const role of ['front_desk', 'trainer'] as StaffRole[]) {
    const { post, calls } = setup({ actor: actor(role) })
    const { res, json } = await post(valid)
    assertEquals(res.status, 403)
    assertEquals(json, { error: MSG.notAllowed })
    assertEquals(calls, ['currentStaff'])
  }
})

// --- The body -------------------------------------------------------------------

Deno.test('malformed bodies are 400', async () => {
  for (
    const [body, error] of [
      ['{nope', 'Invalid JSON body'],
      ['[]', 'Body must be a JSON object'],
      ['null', 'Body must be a JSON object'],
      ['"x"', 'Body must be a JSON object'],
      [
        JSON.stringify({ staff_id: TARGET_ID, password: PASSWORD, pad: 'x'.repeat(5000) }),
        'Body too large',
      ],
    ] as const
  ) {
    const { post, calls } = setup()
    const { res, json } = await post(body)
    assertEquals(res.status, 400, body.slice(0, 20))
    assertEquals(json, { error })
    assertEquals(calls, ['currentStaff'])
  }
})

Deno.test('field errors follow the console rules and name the field', async () => {
  const cases: [unknown, Record<string, string[]>][] = [
    [{ password: PASSWORD }, { staff_id: ['Invalid UUID'] }],
    [{ staff_id: 'nope', password: PASSWORD }, { staff_id: ['Invalid UUID'] }],
    [{ staff_id: 42, password: PASSWORD }, { staff_id: ['Invalid UUID'] }],
    // z.uuid() is strict: right shape, wrong version / variant nibbles.
    [{ staff_id: '11111111-1111-1111-c111-111111111111', password: PASSWORD }, {
      staff_id: ['Invalid UUID'],
    }],
    [{ staff_id: '11111111-1111-9111-8111-111111111111', password: PASSWORD }, {
      staff_id: ['Invalid UUID'],
    }],
    [{ staff_id: TARGET_ID }, { password: ['Password is required'] }],
    [{ staff_id: TARGET_ID, password: 12345678 }, { password: ['Password is required'] }],
    [{ staff_id: TARGET_ID, password: '' }, {
      password: ['Password must be at least 8 characters'],
    }],
    [{ staff_id: TARGET_ID, password: '1234567' }, {
      password: ['Password must be at least 8 characters'],
    }],
    // 4 emoji are 8 UTF-16 units but 4 characters.
    [{ staff_id: TARGET_ID, password: '😀'.repeat(4) }, {
      password: ['Password must be at least 8 characters'],
    }],
    [{ staff_id: 'FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF', password: PASSWORD }, {
      staff_id: ['Invalid UUID'],
    }],
    [{ staff_id: TARGET_ID, password: 'a'.repeat(73) }, {
      password: ['Password must be 72 characters or fewer'],
    }],
    [
      { staff_id: 'nope', password: 'short' },
      { staff_id: ['Invalid UUID'], password: ['Password must be at least 8 characters'] },
    ],
  ]
  for (const [body, fieldErrors] of cases) {
    const { post, calls } = setup()
    const { res, json } = await post(body)
    assertEquals(res.status, 400, JSON.stringify(body))
    assertEquals(json.field_errors, fieldErrors)
    assertEquals(json.error, fieldErrors.staff_id?.[0] ?? fieldErrors.password[0])
    assertEquals(calls, ['currentStaff'])
  }
})

Deno.test('the password is held to 8 and 72 characters inclusive and is not trimmed', async () => {
  // Length counts characters, as zod does: 37 emoji are 37 long (74 UTF-16 units).
  for (
    const password of ['12345678', 'a'.repeat(72), '        ', '😀'.repeat(8), '😀'.repeat(37)]
  ) {
    const { post } = setup()
    const { res } = await post({ staff_id: TARGET_ID, password })
    assertEquals(res.status, 200, `length ${password.length}`)
  }
})

// --- Who may be reset -------------------------------------------------------------

Deno.test('you cannot reset yourself, however you spell your id', async () => {
  for (const id of [ACTOR_ID, ACTOR_ID.toUpperCase()]) {
    const { post, calls } = setup()
    const { res, json } = await post({ staff_id: id, password: PASSWORD })
    assertEquals(res.status, 400)
    assertEquals(json, { error: 'Change your own password from the sign-in page instead.' })
    assertEquals(calls, ['currentStaff'])
  }
})

Deno.test('an unknown or invisible staff id is 404 and never reaches Auth', async () => {
  const { post, calls } = setup({ target: ok(null) })
  const { res, json } = await post(valid)
  assertEquals(res.status, 404)
  assertEquals(json, { error: 'That staff member could not be found.' })
  assertEquals(calls, ['currentStaff', `findStaff ${TARGET_ID} ${ORG}`])
})

Deno.test('the lookup is scoped to the caller org taken from current_staff, and the id is lower-cased', async () => {
  const { post, calls } = setup()
  await post({ staff_id: TARGET_ID.toUpperCase(), password: PASSWORD })
  assert(calls.includes(`findStaff ${TARGET_ID} ${ORG}`))
})

Deno.test('a failed lookup is a generic 500, not "could not be found"', async () => {
  const { post } = setup({
    target: err({ message: 'permission denied for table staff', code: '42501' }),
  })
  const { res, json } = await post(valid)
  assertEquals(res.status, 500)
  assertEquals(json, { error: MSG.failed })
})

Deno.test('the role ceiling: managers reset front desk and trainers only, owners anyone', async () => {
  const matrix: [StaffRole, StaffRole, number][] = [
    ['manager', 'front_desk', 200],
    ['manager', 'trainer', 200],
    ['manager', 'manager', 403],
    ['manager', 'owner', 403],
    ['owner', 'owner', 200],
    ['owner', 'manager', 200],
    ['owner', 'front_desk', 200],
    ['owner', 'trainer', 200],
  ]
  for (const [callerRole, targetRole, status] of matrix) {
    const { post, calls } = setup({
      actor: actor(callerRole),
      target: ok(target({ role: targetRole })),
    })
    const { res, json } = await post(valid)
    assertEquals(res.status, status, `${callerRole} -> ${targetRole}`)
    if (status === 403) {
      assertEquals(json, { error: "You cannot reset that person's password." })
      assertFalse(calls.includes('admin'), 'no service-role client for a refused target')
    }
  }
})

Deno.test('no service-role key is a 503 with the console sentence, after authorisation', async () => {
  const { post, calls } = setup({ hasAdmin: false })
  const { res, json } = await post(valid)
  assertEquals(res.status, 503)
  assertEquals(json, { error: 'Password resets are not configured on this server yet.' })
  assertEquals(calls.at(-1), 'admin')
})

// --- The three outcomes -----------------------------------------------------------

Deno.test('a linked account gets its password set and nothing else', async () => {
  const { post, calls } = setup()
  const { res, json } = await post(valid)
  assertEquals(res.status, 200)
  assertEquals(json, {
    ok: true,
    outcome: 'password_changed',
    message: 'Password changed. They can sign in with it straight away.',
  })
  assertEquals(calls, [
    'currentStaff',
    `findStaff ${TARGET_ID} ${ORG}`,
    'admin',
    `setPassword ${AUTH_USER} pw=true`,
  ])
})

Deno.test('a linked row still marked invited is activated, then the password is set', async () => {
  const { post, calls } = setup({ target: ok(target({ status: 'invited' })) })
  const { res, json } = await post(valid)
  assertEquals(res.status, 200)
  assertEquals(json.outcome, 'password_changed')
  assertEquals(calls.slice(-2), [
    `activate ${TARGET_ID} ${ORG}`,
    `setPassword ${AUTH_USER} pw=true`,
  ])
})

Deno.test('an unlinked row with no account at all gets one created with this password, then is linked', async () => {
  const { post, calls } = setup({
    target: ok(target({ authUserId: null, status: 'invited' })),
    link: [ok(null), ok(AUTH_USER)],
  })
  const { res, json } = await post(valid)
  assertEquals(res.status, 200)
  assertEquals(json, {
    ok: true,
    outcome: 'account_created',
    message: 'Account created. Dipa Desk can sign in with desk@gym.test and this password.',
  })
  assertEquals(calls, [
    'currentStaff',
    `findStaff ${TARGET_ID} ${ORG}`,
    'admin',
    `link ${TARGET_ID}`,
    'createUser desk@gym.test Dipa Desk pw=true',
    `link ${TARGET_ID}`,
    `activate ${TARGET_ID} ${ORG}`,
  ])
  // A created account already has this password: no second write.
  assertFalse(calls.some((c) => c.startsWith('setPassword')))
})

Deno.test('an existing account adopted by email is NOT given the password: a reset email goes instead', async () => {
  const { post, calls } = setup({
    target: ok(target({ authUserId: null })),
    link: [ok(AUTH_USER)],
  })
  const { res, json } = await post(valid)
  assertEquals(res.status, 200)
  assertEquals(json, {
    ok: true,
    outcome: 'linked_reset_email_sent',
    message:
      'Dipa Desk already had an account with desk@gym.test, so it was linked and a password reset email was sent to them instead.',
  })
  assertEquals(calls.slice(3), [
    `link ${TARGET_ID}`,
    `recovery desk@gym.test ${CONSOLE}/auth/callback?next=/reset-password`,
  ])
  assertFalse(calls.some((c) => c.startsWith('setPassword') || c.startsWith('createUser')))
})

Deno.test('an adopted invited row is activated before the email goes', async () => {
  const { post, calls } = setup({
    target: ok(target({ authUserId: null, status: 'invited' })),
    link: [ok(AUTH_USER)],
  })
  await post(valid)
  assertEquals(calls.slice(3).map((c) => c.split(' ')[0]), ['link', 'activate', 'recovery'])
})

Deno.test('a mail failure on the adopted path is logged by code and does not undo the link', async () => {
  const { post, log } = setup({
    target: ok(target({ authUserId: null })),
    link: [ok(AUTH_USER)],
    recovery: err({
      message: 'desk@gym.test rate limit',
      code: 'over_email_send_rate_limit',
      status: 429,
    }),
  })
  const { res, json, text } = await post(valid)
  assertEquals(res.status, 200)
  assertEquals(json.outcome, 'linked_reset_email_sent')
  assertFalse(text.includes('rate limit'))
  assertEquals(log, [['staff-password-reset recovery email failed', 'over_email_send_rate_limit']])
})

Deno.test('a failed invited -> active update is logged by code and the reset still happens', async () => {
  const { post, log, calls } = setup({
    target: ok(target({ status: 'invited' })),
    activate: err({ message: 'row-level security', code: '42501', status: 403 }),
  })
  const { res } = await post(valid)
  assertEquals(res.status, 200)
  assert(calls.some((c) => c.startsWith('setPassword')))
  assertEquals(log, [['staff-password-reset activate failed', '42501']])
})

// --- Failures along the way -------------------------------------------------------

Deno.test('the link RPC refusals reach the app in the database own words', async () => {
  const cases: [PortError, number][] = [
    [
      { message: 'A manager cannot link an owner or another manager', code: '42501', status: 403 },
      403,
    ],
    [{ message: 'Staff member not found', code: 'P0002', status: 404 }, 404],
    [
      {
        message:
          'That email already signs in as staff somewhere else. They can link it themselves by signing in.',
        code: '23514',
        status: 400,
      },
      409,
    ],
  ]
  for (const [error, status] of cases) {
    const { post, calls } = setup({ target: ok(target({ authUserId: null })), link: [err(error)] })
    const { res, json } = await post(valid)
    assertEquals(res.status, status)
    assertEquals(json, { error: error.message })
    assertFalse(calls.some((c) => c.startsWith('createUser') || c.startsWith('setPassword')))
  }
})

Deno.test('an unexpected link RPC failure is generic and logged by code', async () => {
  const { post, log } = setup({
    target: ok(target({ authUserId: null })),
    link: [err({ message: 'relation "auth.users" does not exist', code: '42P01', status: 404 })],
  })
  const { res, json, text } = await post(valid)
  assertEquals(res.status, 500)
  assertEquals(json, { error: MSG.failed })
  assertFalse(text.includes('auth.users'))
  assertEquals(log, [['staff-password-reset link_staff_account_by_email failed', '42P01']])
})

Deno.test('Auth 4xx sentences from createUser / updateUserById reach the app; 5xx do not', async () => {
  const taken = {
    message: 'A user with this email address has already been registered',
    code: 'email_exists',
    status: 422,
  }
  {
    const { post } = setup({
      target: ok(target({ authUserId: null })),
      link: [ok(null)],
      createUser: err(taken),
    })
    const { res, json } = await post(valid)
    assertEquals(res.status, 422)
    assertEquals(json, { error: taken.message })
  }
  {
    const { post } = setup({
      setPassword: err({
        message: 'Password is known to be weak',
        code: 'weak_password',
        status: 422,
      }),
    })
    const { res, json } = await post(valid)
    assertEquals(res.status, 422)
    assertEquals(json, { error: 'Password is known to be weak' })
  }
  {
    const { post, log } = setup({
      setPassword: err({ message: 'upstream said: boom', status: 502 }),
    })
    const { res, json, text } = await post(valid)
    assertEquals(res.status, 500)
    assertEquals(json, { error: MSG.failed })
    assertFalse(text.includes('boom'))
    assertEquals(log, [['staff-password-reset updateUserById failed', 502]])
  }
})

Deno.test('a failed relink after creating the account is reported, not swallowed', async () => {
  const { post, calls } = setup({
    target: ok(target({ authUserId: null })),
    link: [
      ok(null),
      err({
        message: 'Only an owner or manager can link a staff account',
        code: '42501',
        status: 403,
      }),
    ],
  })
  const { res, json } = await post(valid)
  assertEquals(res.status, 403)
  assertEquals(json, { error: 'Only an owner or manager can link a staff account' })
  assert(calls.some((c) => c.startsWith('createUser')))
})

// --- The password never leaves ----------------------------------------------------

Deno.test('the password is in no response and no log line, even when a dependency throws it back', async () => {
  const secret = 'S3cret-Pa55word!'
  const body = { staff_id: TARGET_ID, password: secret }

  // Success, refusal and bad-field answers.
  for (
    const world of [
      {},
      { target: ok(null) },
      { actor: actor('manager'), target: ok(target({ role: 'owner' })) },
      { target: ok(target({ authUserId: null })), link: [ok(null), ok(AUTH_USER)] },
    ] as World[]
  ) {
    const { post, log } = setup(world)
    const { text } = await post(body)
    assertFalse(text.includes(secret))
    assertFalse(JSON.stringify(log).includes(secret))
  }
  {
    const { post, log } = setup()
    const { text } = await post({ staff_id: 'x', password: secret.slice(0, 7) })
    assertFalse(text.includes(secret.slice(0, 7)))
    assertFalse(JSON.stringify(log).includes(secret.slice(0, 7)))
  }

  // A port that fails with the password in its message, and one that throws.
  {
    const { post, log } = setup({
      setPassword: err({ message: `bad password ${secret}`, status: 500 }),
    })
    const { res, text } = await post(body)
    assertEquals(res.status, 500)
    assertFalse(text.includes(secret))
    assertFalse(JSON.stringify(log).includes(secret))
  }
  {
    const { deps } = setup()
    const throwing: Deps = {
      ...deps,
      ports: () => ({
        ...deps.ports('x'),
        findStaff: () => Promise.reject(new Error(`boom ${secret}`)),
      }),
    }
    const logged: unknown[][] = []
    const original = console.error
    console.error = (...args: unknown[]) => void logged.push(args)
    try {
      const res = await handle(
        new Request('https://fn.test/', {
          method: 'POST',
          headers: { Authorization: 'Bearer jwt' },
          body: JSON.stringify(body),
        }),
        throwing,
      )
      const text = await res.text()
      assertEquals(res.status, 500)
      assertStringIncludes(text, MSG.failed)
      assertFalse(text.includes(secret))
      assertEquals(logged, [['staff-password-reset unexpected', 'Error']])
    } finally {
      console.error = original
    }
  }
})

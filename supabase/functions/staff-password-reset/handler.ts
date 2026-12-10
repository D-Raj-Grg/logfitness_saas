// The decisions behind `staff-password-reset`, with every database / Auth call
// behind a `Ports` interface so `handler_test.ts` can run them without a
// Supabase project. `index.ts` wires the real clients. See `index.ts` for the
// contract and the auth model.
//
// THIS IS A PORT OF `resetStaffPassword` in `app/(app)/staff/actions.ts`.
// The repo does not share code between the Next.js console and Deno Edge
// Functions (no function imports anything outside its own directory), so the
// small rule set is duplicated here rather than extracted. When one side
// changes, change the other:
//
//   rule                     console source
//   -----------------------  -------------------------------------------------
//   password 8..72 chars     lib/validation/auth.ts       passwordSchema
//   staff id is a UUID       lib/validation/staff.ts      resetStaffPasswordSchema
//   who may be reset         lib/roles.ts                 assignableRoles, coversBranches
//   the account is theirs    lib/staff-account.ts         staffAccountIsExclusive
//   how it got linked        supabase/migrations/20261210083338_staff_account_provenance.sql
//   the whole sequence       app/(app)/staff/actions.ts   resetStaffPassword
//   reset-email redirect     lib/site-origin.ts           siteOrigin  (+ /forgot-password)
//
// The console's `confirm` field has no counterpart: confirming a password is
// the caller's UI job, and the app does it before it ever calls this function.
//
// Never log the password, never put it in a response, never let it into an
// error string: every log line below is a status or an error code.

// --- Types ------------------------------------------------------------------

export type StaffRole = 'owner' | 'manager' | 'front_desk' | 'trainer'
export type StaffStatus = 'invited' | 'active' | 'inactive'

/** The caller, as `current_staff()` knows them from their own JWT. */
export interface Actor {
  staffId: string
  orgId: string
  role: StaffRole
  /** An owner's is every branch in the org; a manager's is the branches they cover. */
  branchIds: string[]
  /**
   * Whether their role carries the `staff.edit` permission (`has_permission`,
   * migration 20261210100000). A custom role can take it away from a manager.
   */
  canEditStaff: boolean
}

/** The staff row being reset, read through the caller's RLS. */
export interface Target {
  id: string
  role: StaffRole
  status: StaffStatus
  authUserId: string | null
  email: string
  fullName: string
  branchIds: string[]
  /**
   * `staff.account_link`: how the row came to be linked to its auth user.
   * 'self' (the account holder linked themselves) and 'created' (this flow made
   * the account for this row) are the only provenances a password may be written
   * to. 'adopted' (a pre-existing account attached by email), null (not linked,
   * or unknown) and anything else are never written to: they get a reset email.
   * Only the database sets it; no signed-in user can write the column.
   */
  accountLink: string | null
}

/** What the service role can see about an auth account and who else claims it. */
export interface AccountBinding {
  /** The auth user's email, or null when it has none. */
  email: string | null
  /** Staff rows OTHER than the target that carry this auth user. */
  otherStaff: number
  /** Members that carry this auth user. */
  members: number
}

export interface PortError {
  message: string
  /** Postgres SQLSTATE, PostgREST or GoTrue error code, when there is one. */
  code?: string
  /** HTTP status of the failed call, when there is one. */
  status?: number
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: PortError }

/** Service-role calls. Only reachable after the caller has been authorised. */
export interface AdminPorts {
  /** The auth user plus the staff / member rows that reference it, across all orgs. */
  inspectAccount(userId: string, staffId: string): Promise<Result<AccountBinding>>
  createUser(input: { email: string; password: string; fullName: string }): Promise<Result<string>>
  /**
   * Labels the account this flow just created as `created`. Guarded in the
   * database by the row id, that auth user AND the current label 'adopted', so a
   * row that was re-pointed in the meantime stays 'adopted' (= email only).
   * A failure (or no row updated) is an error result, never a silent success.
   */
  markAccountCreated(staffId: string, authUserId: string): Promise<Result<null>>
  setPassword(userId: string, password: string): Promise<Result<null>>
}

export interface Ports {
  /** `current_staff()` through the caller's own JWT: null when not active staff. */
  currentStaff(): Promise<Result<Actor | null>>
  /** The staff row, through the caller's own JWT, so RLS decides what is visible. */
  findStaff(staffId: string, orgId: string): Promise<Result<Target | null>>
  /** `link_staff_account_by_email` through the caller's own JWT. */
  linkStaffAccountByEmail(staffId: string): Promise<Result<string | null>>
  /** Marks an `invited` row `active`, through the caller's own JWT. */
  activateStaff(staffId: string, orgId: string): Promise<Result<null>>
  /** Sends the standard recovery email. No caller session is involved. */
  sendRecoveryEmail(email: string, redirectTo: string): Promise<Result<null>>
  /** The service-role client, or null when this server has no key. */
  admin(): AdminPorts | null
}

export interface Deps {
  /** Builds the ports for one request from its (already shape-checked) Authorization header. */
  ports: (authHeader: string) => Ports
  /** Console origin for the reset email's link. Never read from the request. */
  consoleUrl: string
}

// --- Copy -------------------------------------------------------------------
//
// The sentences below are the console's, word for word. They are what a person
// reads in the app, so they are asserted verbatim in handler_test.ts.

export const MSG = {
  signIn: 'Sign in again to continue.',
  notAllowed: 'Only an owner or manager can reset a staff password.',
  noPermission: 'Your role does not allow resetting staff passwords.',
  self: 'Change your own password from the sign-in page instead.',
  notFound: 'That staff member could not be found.',
  cannotReset: "You cannot reset that person's password.",
  notConfigured: 'Password resets are not configured on this server yet.',
  changed: 'Password changed. They can sign in with it straight away.',
  failed: 'Something went wrong',
} as const

const created = (fullName: string, email: string) =>
  `Account created. ${fullName} can sign in with ${email} and this password.`

// The email's link cannot finish a reset on its own (it lands on /forgot-password,
// where the person asks for a link from their own browser), so the sentence says so.
const linked = (fullName: string, email: string) =>
  `${fullName} already had an account with ${email}, so it was linked and a password reset email was sent to them instead. They can also use "Forgot your password?" on the sign-in page.`

// --- Rules (copied from the console; see the header) --------------------------

const BODY_MAX_BYTES = 4 * 1024

// zod 4's `z.uuid()`: RFC 4122/9562 versions 1-8 and variant bits, plus the
// nil and max UUIDs. Anything else is 'Invalid UUID'.
const UUID_RE =
  /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/

// What zod 4's default message says for a value that is not a string, so a
// missing or mistyped field reads exactly as it does in the console
// ("Invalid input: expected string, received undefined").
function notAString(value: unknown): string {
  const received = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
  return `Invalid input: expected string, received ${received}`
}

// zod 4 counts a string's length in characters (code points), not UTF-16 units,
// so a password of 37 emoji is 37 long here as it is in the console.
const characters = (value: string) => Array.from(value).length

/** Mirrors `assignableRoles()` in lib/roles.ts. */
function assignableRoles(actorRole: StaffRole): StaffRole[] {
  return actorRole === 'owner'
    ? ['owner', 'manager', 'front_desk', 'trainer']
    : actorRole === 'manager'
    ? ['front_desk', 'trainer']
    : []
}

/**
 * Mirrors `coversBranches()` in lib/roles.ts: an owner reaches every staff row;
 * a manager only staff whose branches are ALL branches the manager covers (the
 * same rule as the "staff update permitted rows" RLS policy).
 */
function coversBranches(actor: Actor, branchIds: string[]): boolean {
  return actor.role === 'owner' || branchIds.every((id) => actor.branchIds.includes(id))
}

const sameEmail = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** Mirrors `staffAccountIsExclusive()` in lib/staff-account.ts. Null = fine; otherwise why not. */
function accountRefusal(account: AccountBinding, staffEmail: string): string | null {
  if (account.email === null || !sameEmail(account.email, staffEmail)) return 'email_mismatch'
  if (account.otherStaff > 0) return 'other_staff'
  if (account.members > 0) return 'member'
  return null
}

interface Input {
  staffId: string
  password: string
}

type FieldErrors = { staff_id?: string[]; password?: string[] }

/**
 * The body's two fields, held to the console's rules: a UUID, and a password
 * of 8 to 72 characters (not trimmed). The id is lower-cased so the
 * "not yourself" comparison below cannot be dodged with an upper-case copy of
 * your own id.
 */
function validate(
  body: Record<string, unknown>,
): { ok: true; input: Input } | { ok: false; fieldErrors: FieldErrors } {
  const fieldErrors: FieldErrors = {}

  const staffId = body.staff_id
  if (typeof staffId !== 'string') {
    fieldErrors.staff_id = [notAString(staffId)]
  } else if (!UUID_RE.test(staffId)) {
    fieldErrors.staff_id = ['Invalid UUID']
  }

  const password = body.password
  if (typeof password !== 'string') {
    fieldErrors.password = [notAString(password)]
  } else if (characters(password) < 8) {
    fieldErrors.password = ['Password must be at least 8 characters']
  } else if (characters(password) > 72) {
    fieldErrors.password = ['Password must be 72 characters or fewer']
  }

  if (fieldErrors.staff_id || fieldErrors.password) return { ok: false, fieldErrors }
  return {
    ok: true,
    input: { staffId: (staffId as string).toLowerCase(), password: password as string },
  }
}

// --- Responses --------------------------------------------------------------

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  })
}

const refuse = (status: number, error: string, fieldErrors?: FieldErrors) =>
  json(fieldErrors ? { error, field_errors: fieldErrors } : { error }, status)

const failed = () => refuse(500, MSG.failed)

/**
 * A failed call becomes the console's behaviour of showing `error.message` --
 * but only where that message is written for a person:
 *
 *   'link'  the three `link_staff_account_by_email` refusals, told apart by
 *           SQLSTATE: insufficient_privilege, no_data_found, check_violation
 *   'auth'  Supabase Auth's own 4xx sentences ("A user with this email address
 *           has already been registered")
 *
 * Anything else is logged by code only and answered with a generic 500, so a
 * database or network error string never reaches the app.
 */
type Source = 'link' | 'auth' | 'internal'

function refusePort(where: string, error: PortError, source: Source = 'internal'): Response {
  const status = userFacingStatus(error, source)
  if (status === null) {
    console.error(`staff-password-reset ${where} failed`, error.code || error.status || 'unknown')
    return failed()
  }
  return refuse(status, error.message)
}

// The Auth statuses that describe the REQUEST (bad input, already exists, rate
// limited). A 401 or 403 from a service-role call means this function's own key
// is wrong, which is nothing the person at the app can act on or should hear.
const AUTH_PASSTHROUGH = new Set([400, 404, 409, 422, 429])

function userFacingStatus(error: PortError, source: Source): number | null {
  if (source === 'link') {
    if (error.code === '42501') return 403
    if (error.code === 'P0002') return 404
    if (error.code === '23514') return 409
  }
  if (source === 'auth' && error.status !== undefined && AUTH_PASSTHROUGH.has(error.status)) {
    return error.status
  }
  return null
}

// --- Input ------------------------------------------------------------------

// The request body as text, or null once it passes `max` bytes. Reads the stream
// and stops at the cap, so a body with no Content-Length (chunked) cannot be
// buffered whole.
async function readCapped(req: Request, max: number): Promise<string | null> {
  if (!req.body) return ''
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > max) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const all = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    all.set(chunk, at)
    at += chunk.byteLength
  }
  return new TextDecoder().decode(all)
}

// --- Handler ----------------------------------------------------------------

export async function handle(req: Request, deps: Deps): Promise<Response> {
  try {
    return await run(req, deps)
  } catch (e) {
    // The error name only: a message could carry part of the request.
    console.error('staff-password-reset unexpected', e instanceof Error ? e.name : 'unknown')
    return failed()
  }
}

async function run(req: Request, deps: Deps): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 })
  if (req.method !== 'POST') {
    return json({ error: 'POST only' }, 405, { Allow: 'POST, OPTIONS' })
  }

  // The gateway (`verify_jwt: true`) has already checked the signature; the
  // real proof of who is calling is `current_staff()` below. This only makes
  // sure there is a bearer token to hand to it.
  const authHeader = (req.headers.get('Authorization') ?? '').trim()
  if (!/^Bearer\s+\S+$/i.test(authHeader)) return refuse(401, MSG.signIn)

  const ports = deps.ports(authHeader)

  // --- Who is calling, from their own token. Nothing in the body is trusted for this.
  const who = await ports.currentStaff()
  if (!who.ok) {
    if (who.error.status === 401) return refuse(401, MSG.signIn)
    return refusePort('current_staff', who.error)
  }
  const actor = who.value
  // `requirePermission('staff.edit')` in the console: the base role is the
  // ceiling, and a custom role may narrow it.
  if (!actor || (actor.role !== 'owner' && actor.role !== 'manager')) {
    return refuse(403, MSG.notAllowed)
  }
  if (!actor.canEditStaff) return refuse(403, MSG.noPermission)

  // --- The body.
  const declared = req.headers.get('content-length')
  if (declared !== null && Number(declared) > BODY_MAX_BYTES) return refuse(400, 'Body too large')
  const raw = await readCapped(req, BODY_MAX_BYTES)
  if (raw === null) return refuse(400, 'Body too large')

  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return refuse(400, 'Invalid JSON body')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return refuse(400, 'Body must be a JSON object')
  }

  const parsed = validate(body as Record<string, unknown>)
  if (!parsed.ok) {
    const first = parsed.fieldErrors.staff_id?.[0] ?? parsed.fieldErrors.password?.[0] ??
      'Invalid input'
    return refuse(400, first, parsed.fieldErrors)
  }
  const { staffId, password } = parsed.input

  if (staffId === actor.staffId) return refuse(400, MSG.self)

  // The RLS-bound read is the authorisation step: it only returns a row from
  // the actor's own org. Everything below trusts auth_user_id because it came
  // from here, not from the request.
  const found = await ports.findStaff(staffId, actor.orgId)
  if (!found.ok) return refusePort('staff lookup', found.error)
  const target = found.value
  if (!target) return refuse(404, MSG.notFound)

  // Same ceiling as reassignment: a manager staffs their own floor.
  if (!assignableRoles(actor.role).includes(target.role)) {
    return refuse(403, MSG.cannotReset)
  }

  // ...and only on their own branches: every branch of the target must be one
  // the manager covers. Owners are unrestricted.
  if (!coversBranches(actor, target.branchIds)) {
    return refuse(403, MSG.cannotReset)
  }

  const admin = ports.admin()
  if (!admin) return refuse(503, MSG.notConfigured)

  let authUserId = target.authUserId

  // A password is only ever written to an account that is demonstrably this
  // person's own, and that has two halves.
  //
  // PROVENANCE (staff.account_link, set only by the database): the row's login
  // was linked by the account holder themselves ('self') or created by this very
  // flow ('created'). An 'adopted' link (a pre-existing auth user attached by
  // email on a manager's say-so), a missing label or an unknown one is NEVER a
  // password write, however clean the account looks afterwards: the email on a
  // row is editable by managers, so "adopt, then reset again" would otherwise
  // turn any unreferenced login into one the manager can set the password of.
  // Those rows get the reset email instead and the mailbox owner stays in control.
  //
  // EXCLUSIVITY (below): same email as the staff row, and no other staff row or
  // member pointing at it. auth_user_id is not writable by signed-in users
  // (migration 20261210060000), so this is the second wall, not the first.
  //
  // Both are checked BEFORE any side effect.
  const passwordWritable = target.accountLink === 'self' || target.accountLink === 'created'
  let resetEmailOnly = false

  if (authUserId) {
    if (passwordWritable) {
      const account = await admin.inspectAccount(authUserId, target.id)
      if (!account.ok) return refusePort('account inspect', account.error)
      const refusal = accountRefusal(account.value, target.email)
      if (refusal) {
        console.error('staff-password-reset account refused', refusal)
        return refuse(403, MSG.cannotReset)
      }
    } else {
      // The label is one of a fixed set (or null), so it is safe to log.
      console.error('staff-password-reset reset email only', target.accountLink ?? 'unlabelled')
      resetEmailOnly = true
    }
  }

  // An unlinked row means one of two things: they signed up but the link never
  // happened, or they never signed up at all. The RPC adopts an existing
  // account by email and returns null when there is none -- in which case the
  // account is created here, with this password, so "reset" doubles as "set
  // up". Either way the row ends up linked.
  //
  // The password is only ever written to an account this flow created inside
  // this call (or one already labelled self/created, above). An account merely
  // adopted here by email was created by someone else for their own purposes,
  // and overwriting its password would take it from them. They get a reset
  // email instead, so the mailbox owner stays in control.
  let wasCreated = false
  if (!authUserId) {
    const link = await ports.linkStaffAccountByEmail(target.id)
    if (!link.ok) return refusePort('link_staff_account_by_email', link.error, 'link')
    authUserId = link.value
    resetEmailOnly = Boolean(link.value)

    if (!authUserId) {
      const account = await admin.createUser({
        email: target.email,
        password,
        fullName: target.fullName,
      })
      if (!account.ok) return refusePort('createUser', account.error, 'auth')
      wasCreated = true
      authUserId = account.value

      const relink = await ports.linkStaffAccountByEmail(target.id)
      if (!relink.ok) {
        return refusePort('link_staff_account_by_email (relink)', relink.error, 'link')
      }
      // The row's email can be edited between the create and the relink (it is
      // unlinked, so managers may). If the relink found a DIFFERENT account, the
      // row is now linked to that one as 'adopted' and the account made here is
      // not its login: say so rather than "Account created".
      if (relink.value !== authUserId) {
        console.error('staff-password-reset relink mismatch')
        return failed()
      }

      // The database labelled that link 'adopted' (it found an existing user by
      // email); this flow made the account, so promote it. A failure leaves the
      // label 'adopted' -- the safe side: the next reset sends an email instead
      // of writing a password -- and is logged by code.
      const marked = await admin.markAccountCreated(target.id, authUserId)
      if (!marked.ok) {
        console.error(
          'staff-password-reset mark created failed',
          marked.error.code || marked.error.status || 'unknown',
        )
      }
    }
  }

  // A row still marked "awaiting signup" is now signed up. The console does not
  // check the outcome either; a failure is logged by code and the reset goes on.
  if (target.status === 'invited') {
    const activated = await ports.activateStaff(target.id, actor.orgId)
    if (!activated.ok) {
      console.error(
        'staff-password-reset activate failed',
        activated.error.code || activated.error.status || 'unknown',
      )
    }
  }

  if (resetEmailOnly) {
    const sent = await ports.sendRecoveryEmail(
      target.email,
      `${deps.consoleUrl}/forgot-password`,
    )
    if (!sent.ok) {
      // The console reports "sent" regardless; the account is linked either
      // way. Log the code so a mail outage is visible in the function logs.
      console.error(
        'staff-password-reset recovery email failed',
        sent.error.code || sent.error.status || 'unknown',
      )
    }
    return json({
      ok: true,
      outcome: 'linked_reset_email_sent',
      message: linked(target.fullName, target.email),
    })
  }

  if (!wasCreated) {
    // Unreachable in practice (every path above leaves an id), but a missing
    // one must never become a write to the wrong account.
    if (!authUserId) return failed()

    const set = await admin.setPassword(authUserId, password)
    if (!set.ok) return refusePort('updateUserById', set.error, 'auth')
  }

  return json({
    ok: true,
    outcome: wasCreated ? 'account_created' : 'password_changed',
    message: wasCreated ? created(target.fullName, target.email) : MSG.changed,
  })
}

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
//   who may be reset         lib/roles.ts                 assignableRoles
//   the whole sequence       app/(app)/staff/actions.ts   resetStaffPassword
//   reset-email redirect     lib/site-origin.ts           siteOrigin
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
}

/** The staff row being reset, read through the caller's RLS. */
export interface Target {
  id: string
  role: StaffRole
  status: StaffStatus
  authUserId: string | null
  email: string
  fullName: string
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
  createUser(input: { email: string; password: string; fullName: string }): Promise<Result<string>>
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
  self: 'Change your own password from the sign-in page instead.',
  notFound: 'That staff member could not be found.',
  cannotReset: "You cannot reset that person's password.",
  notConfigured: 'Password resets are not configured on this server yet.',
  changed: 'Password changed. They can sign in with it straight away.',
  failed: 'Something went wrong',
} as const

const created = (fullName: string, email: string) =>
  `Account created. ${fullName} can sign in with ${email} and this password.`

const linked = (fullName: string, email: string) =>
  `${fullName} already had an account with ${email}, so it was linked and a password reset email was sent to them instead.`

// --- Rules (copied from the console; see the header) --------------------------

const BODY_MAX_BYTES = 4 * 1024

// zod 4's `z.uuid()`: RFC 4122/9562 versions 1-8 and variant bits, plus the
// nil and max UUIDs. Anything else is 'Invalid UUID'.
const UUID_RE =
  /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/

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
  if (typeof staffId !== 'string' || !UUID_RE.test(staffId)) {
    fieldErrors.staff_id = ['Invalid UUID']
  }

  const password = body.password
  if (typeof password !== 'string') {
    fieldErrors.password = ['Password is required']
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

function userFacingStatus(error: PortError, source: Source): number | null {
  if (source === 'link') {
    if (error.code === '42501') return 403
    if (error.code === 'P0002') return 404
    if (error.code === '23514') return 409
  }
  if (
    source === 'auth' && error.status !== undefined && error.status >= 400 && error.status < 500
  ) {
    return error.status
  }
  return null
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
  // `requireRole('owner', 'manager')` in the console.
  if (!actor || (actor.role !== 'owner' && actor.role !== 'manager')) {
    return refuse(403, MSG.notAllowed)
  }

  // --- The body.
  const declared = req.headers.get('content-length')
  if (declared !== null && Number(declared) > BODY_MAX_BYTES) return refuse(400, 'Body too large')
  const raw = await req.text()
  if (raw.length > BODY_MAX_BYTES) return refuse(400, 'Body too large')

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

  const admin = ports.admin()
  if (!admin) return refuse(503, MSG.notConfigured)

  let authUserId = target.authUserId

  // An unlinked row means one of two things: they signed up but the link never
  // happened, or they never signed up at all. The RPC adopts an existing
  // account by email and returns null when there is none -- in which case the
  // account is created here, with this password, so "reset" doubles as "set
  // up". Either way the row ends up linked.
  //
  // The password is only ever written to an account this org already holds:
  // one linked before this call, or one created inside it. An account merely
  // adopted here by email was created by someone else for their own purposes,
  // and overwriting its password would take it from them. They get a reset
  // email instead, so the mailbox owner stays in control.
  let wasCreated = false
  let adopted = false
  if (!authUserId) {
    const link = await ports.linkStaffAccountByEmail(target.id)
    if (!link.ok) return refusePort('link_staff_account_by_email', link.error, 'link')
    authUserId = link.value
    adopted = Boolean(link.value)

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

  if (adopted) {
    const sent = await ports.sendRecoveryEmail(
      target.email,
      `${deps.consoleUrl}/auth/callback?next=/reset-password`,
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

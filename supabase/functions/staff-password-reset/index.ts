// staff-password-reset -- lets an owner or manager set another staff member's
// password from the Gym Tross app. It is the Edge Function twin of the console's
// `resetStaffPassword` Server Action (app/(app)/staff/actions.ts): same checks,
// same sentences, same create-or-update-or-adopt logic. The app cannot hold the
// service-role key, so this is the only place it is used on the app's behalf.
// The decisions live in handler.ts (unit-tested); this file wires the clients.
//
//   POST    /staff-password-reset  { staff_id, password }
//   OPTIONS                        -> 204 (no Access-Control-Allow-Origin:
//                                     native app only, like member-login)
//
//   staff_id   the target's staff.id (uuid)
//   password   8-72 characters, not trimmed. Confirming it is the app's job.
//
// Responses (all JSON, Cache-Control: no-store; the password is never echoed):
//   200 { ok: true, outcome, message }
//         outcome 'password_changed'         the linked account's password was set
//                 'account_created'          no account existed; one was created with this password
//                 'linked_reset_email_sent'  an existing account was linked to the row and a
//                                            reset email sent INSTEAD (its password is not written)
//   400 { error, field_errors? }   bad JSON / body, bad fields, or resetting yourself.
//                                  field_errors: { staff_id?: string[], password?: string[] }
//   401 { error }                  no / unusable bearer token. A token the gateway itself rejects
//                                  (verify_jwt) never reaches this code and its body is Supabase's
//                                  `{ code, message }`, not `{ error }`: key on the STATUS, and
//                                  read `error` only when it is present.
//   403 { error }                  caller is not an owner or manager, may not reset that role, may
//                                  not reach all of that person's branches (managers), or the
//                                  target's login is not exclusively theirs (see below)
//   404 { error }                  no such staff member in the caller's org
//   405 { error } (Allow: POST, OPTIONS)
//   409/422 { error }              Postgres / Auth refused with a sentence meant for a person
//   500 { error: 'Something went wrong' }
//   503 { error }                  no service-role key on this server
//
// Auth model (two layers, as push-fanout):
//   1. `verify_jwt: true`: the gateway rejects anything without a valid
//      Supabase JWT. That only proves *someone* is signed in.
//   2. A client built with the caller's own JWT calls `current_staff()` (RLS-
//      scoped, security definer, driven by `auth.uid()` from the token): that is
//      who is calling, and their role. The body names a target only; it is never
//      trusted for the caller. The target row, the `link_staff_account_by_email`
//      RPC and the `invited -> active` update all run through that same client,
//      so Postgres decides what the caller can see and do (the RPC re-checks
//      role and org itself).
//   The service-role client is created only after every check passes, and does
//   exactly: `auth.admin.getUserById` + two row counts (the account check),
//   `auth.admin.createUser` and `auth.admin.updateUserById`.
//
// Who may be reset, like the console: a role ceiling (a manager may reset a front
// desk or trainer; an owner anyone) AND branch scope (a manager only staff whose
// branches are all branches the manager covers; owners are unrestricted).
//
// Before a password is written to an existing, already-linked account the function
// also checks, with the service role, that the account is demonstrably that
// person's alone: its Auth email equals the staff row's email, and no other staff
// row and no member references the same auth user. Any failure answers 403 with the
// generic "You cannot reset that person's password." and logs only a reason code.
// (staff.auth_user_id is no longer writable by signed-in users either; the check
// is the second wall.) That makes the service role's reads: auth.admin.getUserById
// plus two head-only counts on staff and members.
//
// Env: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY (all injected by
// the platform). Optional CONSOLE_URL (default https://app.lordofgyms.com): the
// origin of the reset-email link in the "linked, email sent" case, the same
// value as the console's NEXT_PUBLIC_SITE_URL. It is never read from the request.
//
// Privacy: nothing from the request is logged; failures log a status or error
// code only.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'

import {
  type AccountBinding,
  type Actor,
  type AdminPorts,
  handle,
  type Ports,
  type Result,
  type Target,
} from './handler.ts'

const DEFAULT_CONSOLE_URL = 'https://app.lordofgyms.com'

const ok = <T>(value: T): Result<T> => ({ ok: true, value })
const fail = (
  error: { message: string; code?: string; status?: number } | null,
): Result<never> => ({
  ok: false,
  error: { message: error?.message ?? 'Unknown error', code: error?.code, status: error?.status },
})

// PostgREST puts the HTTP status on the response, not the error object.
const failHttp = (
  error: { message: string; code?: string },
  status: number,
): Result<never> => fail({ message: error.message, code: error.code, status })

function buildPorts(authHeader: string): Ports {
  const url = Deno.env.get('SUPABASE_URL')!
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
  const noSession = { persistSession: false, autoRefreshToken: false }

  // The caller's own JWT, RLS-scoped. Never the service role.
  const caller = createClient(url, anonKey, {
    global: { headers: { Authorization: authHeader } },
    auth: noSession,
  })

  return {
    async currentStaff(): Promise<Result<Actor | null>> {
      const { data, error, status } = await caller.rpc('current_staff')
      if (error) return failHttp(error, status)
      const row = Array.isArray(data) ? data[0] : data
      if (!row) return ok(null)
      return ok({
        staffId: row.staff_id,
        orgId: row.org_id,
        role: row.role,
        branchIds: row.branch_ids ?? [],
      })
    },

    async findStaff(staffId, orgId): Promise<Result<Target | null>> {
      const { data, error, status } = await caller
        .from('staff')
        .select('id, role, status, auth_user_id, email, full_name, branch_ids')
        .eq('id', staffId)
        .eq('org_id', orgId)
        .maybeSingle()
      if (error) return failHttp(error, status)
      if (!data) return ok(null)
      return ok({
        id: data.id,
        role: data.role,
        status: data.status,
        authUserId: data.auth_user_id,
        email: data.email,
        fullName: data.full_name,
        branchIds: data.branch_ids ?? [],
      })
    },

    async linkStaffAccountByEmail(staffId): Promise<Result<string | null>> {
      const { data, error, status } = await caller.rpc('link_staff_account_by_email', {
        p_staff_id: staffId,
      })
      if (error) return failHttp(error, status)
      return ok((data as string | null) ?? null)
    },

    async activateStaff(staffId, orgId): Promise<Result<null>> {
      const { error, status } = await caller
        .from('staff')
        .update({ status: 'active' })
        .eq('id', staffId)
        .eq('org_id', orgId)
      if (error) return failHttp(error, status)
      return ok(null)
    },

    async sendRecoveryEmail(email, redirectTo): Promise<Result<null>> {
      // A plain anon client: the email goes to the target, and no caller
      // session has any business in it. PKCE, so the link in the email carries
      // a one-time `code` that is useless without this request's verifier,
      // instead of the implicit flow's access and refresh tokens in the URL
      // fragment (which would land in the target's browser history).
      const anon = createClient(url, anonKey, { auth: { ...noSession, flowType: 'pkce' } })
      const { error } = await anon.auth.resetPasswordForEmail(email, { redirectTo })
      if (error) return fail(error)
      return ok(null)
    },

    admin(): AdminPorts | null {
      const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
      if (!serviceKey) return null
      const admin = createClient(url, serviceKey, { auth: noSession })
      return {
        async inspectAccount(userId, staffId): Promise<Result<AccountBinding>> {
          const user = await admin.auth.admin.getUserById(userId)
          if (user.error) return fail(user.error)

          // Counts only (head: true): which rows is nothing the caller needs.
          const [others, members] = await Promise.all([
            admin
              .from('staff')
              .select('id', { count: 'exact', head: true })
              .eq('auth_user_id', userId)
              .neq('id', staffId),
            admin
              .from('members')
              .select('id', { count: 'exact', head: true })
              .eq('auth_user_id', userId),
          ])
          if (others.error) return failHttp(others.error, others.status)
          if (members.error) return failHttp(members.error, members.status)
          // A missing count must never read as "nobody else".
          if (others.count === null || members.count === null) {
            return fail({ message: 'Row count unavailable' })
          }
          return ok({
            email: user.data.user?.email ?? null,
            otherStaff: others.count,
            members: members.count,
          })
        },

        async createUser({ email, password, fullName }): Promise<Result<string>> {
          // email_confirm: true is deliberate and matches the console. The owner
          // or manager is creating a login with a password they chose, for a
          // staff email inside their own org, so there is no mailbox
          // verification step to wait for. createUser fails if the email already
          // has an account, so this can never take over an existing login.
          const { data, error } = await admin.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: { full_name: fullName },
          })
          if (error) return fail(error)
          return ok(data.user.id)
        },
        async setPassword(userId, password): Promise<Result<null>> {
          const { error } = await admin.auth.admin.updateUserById(userId, { password })
          if (error) return fail(error)
          return ok(null)
        },
      }
    },
  }
}

Deno.serve((req: Request) =>
  handle(req, {
    ports: buildPorts,
    consoleUrl: (Deno.env.get('CONSOLE_URL') ?? DEFAULT_CONSOLE_URL).replace(/\/+$/, ''),
  })
)

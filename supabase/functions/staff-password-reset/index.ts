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
//   401 { error }                  no / unusable bearer token
//   403 { error }                  caller is not an owner or manager, or may not reset that role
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
//   exactly two things: `auth.admin.createUser` and `auth.admin.updateUserById`.
//
// Like the console, this enforces a role ceiling (a manager may reset a front
// desk or trainer; an owner anyone), not a shared-branch rule: staff rows are
// readable org-wide under RLS, and `resetStaffPassword` has never checked branches.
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
      return ok({ staffId: row.staff_id, orgId: row.org_id, role: row.role })
    },

    async findStaff(staffId, orgId): Promise<Result<Target | null>> {
      const { data, error, status } = await caller
        .from('staff')
        .select('id, role, status, auth_user_id, email, full_name')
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
      // session has any business in it.
      const anon = createClient(url, anonKey, { auth: noSession })
      const { error } = await anon.auth.resetPasswordForEmail(email, { redirectTo })
      if (error) return fail(error)
      return ok(null)
    },

    admin(): AdminPorts | null {
      const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
      if (!serviceKey) return null
      const admin = createClient(url, serviceKey, { auth: noSession })
      return {
        async createUser({ email, password, fullName }): Promise<Result<string>> {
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

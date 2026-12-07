// visit-request -- the public "book a visit" API behind the guest home of the
// members' app. A signed-out visitor sees which days the gym is open and asks
// to visit on one; the booking lands on the front desk's visitor list as a row
// with source = 'app' (no SMS until the desk marks it Arrived). Nobody signs in.
//
//   GET     /visit-request?org=<slug>                      -> public_visit_days
//   POST    /visit-request  { action: "days", org_slug }   -> public_visit_days
//   POST    /visit-request  { action?: "book", org_slug, full_name, phone,
//                             visit_on, interest?, note? } -> public_visit_request
//   OPTIONS                                                -> 204 CORS preflight
//
// The POST "days" form exists because supabase.functions.invoke in the Flutter
// client cannot send a GET with query parameters. It returns exactly what the
// GET does and is counted against the same read window. A POST with no
// `action` (or "book") is a booking.
//
// Auth model:
//   - `verify_jwt: false` is deliberate. The caller is an app with no session
//     (a guest); it sends the publishable key, which is public by nature, so
//     there is nothing for a JWT check to protect.
//   - The service-role key is used solely to call the two RPCs above, which are
//     security definer and executable by service_role only. The rules that
//     matter (bookable days, phone shape, duplicate and per-org caps) live in
//     Postgres, not here; this layer only checks shape and counts per IP.
//   - The org is resolved by slug inside Postgres. Nothing in the request is
//     trusted for identity.
//
// Status codes: every business answer (ok, invalid, and the org-wide
// rate_limited from the database) is 200 with the RPC's jsonb verbatim -- they
// are answers, not errors, and supabase.functions.invoke throws on non-2xx.
// 429 {"result":"rate_limited"} is only this function's per-IP window.
// 400 {"result":"invalid"} for a malformed body, 404 unknown path, 405 wrong
// method (Allow: GET, POST, OPTIONS), 500 anything unexpected (generic; the
// error code stays in the logs).
//
// Privacy: request bodies carry a name and a phone number. Nothing from the
// request is ever logged; failures log the Postgres error code only.
//
// CORS: VISIT_ALLOWED_ORIGINS (optional function secret, comma-separated) lists
// browser origins that may call this; unset, every origin is allowed. The
// native app does not use CORS at all -- this is the same harmless pattern as
// public-balance.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'

const ORG_SLUG_RE = /^[a-z0-9-]{1,60}$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const BODY_MAX_BYTES = 8 * 1024
// Caps applied before the RPC. The RPC enforces the real rules (name 1-120,
// phone = a Nepali mobile); these only stop absurd payloads and trim the note.
const NAME_CAP = 200
const PHONE_CAP = 40
const INTEREST_CAP = 80
const NOTE_CAP = 200

// --- CORS -------------------------------------------------------------------

const allowedOrigins = (Deno.env.get('VISIT_ALLOWED_ORIGINS') ?? '')
  .split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter((s) => s.length > 0)

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin')?.replace(/\/$/, '') ?? ''
  let allow: string
  if (allowedOrigins.length === 0) {
    allow = '*'
  } else if (origin && allowedOrigins.includes(origin)) {
    allow = origin
  } else {
    allow = allowedOrigins[0]
  }
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    // content-type for plain fetch; the rest so supabase.functions.invoke works too.
    'Access-Control-Allow-Headers': 'content-type, authorization, apikey, x-client-info',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
    'Cache-Control': 'no-store',
  }
}

function jsonResponse(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json' },
  })
}

const invalid = (req: Request, status = 200) => jsonResponse(req, { result: 'invalid' }, status)

// --- Rate limiting ----------------------------------------------------------
//
// Best-effort sliding window per client IP, one window for reads (days) and a
// tighter one for bookings. It lives in this instance's memory only: a cold
// start resets it and parallel instances do not share it, so it slows a careless
// loop rather than stopping a determined one. The real backstop for bookings is
// the database: one open app booking per phone per 24 h and 30 app bookings per
// org per hour, both inside public_visit_request.

const WINDOW_MS = 60 * 60_000
const READ_LIMIT = 60
const BOOK_LIMIT = 5

class Window {
  private hits = new Map<string, number[]>()
  constructor(private limit: number) {}

  // Records a hit and says whether this IP is now over the limit.
  tripped(ip: string): boolean {
    const now = Date.now()
    const recent = (this.hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS)
    recent.push(now)
    this.hits.set(ip, recent)
    // Keep the map from growing without bound on a long-lived instance.
    if (this.hits.size > 5000) {
      for (const [key, times] of this.hits) {
        if (times.every((t) => now - t >= WINDOW_MS)) this.hits.delete(key)
      }
    }
    return recent.length > this.limit
  }
}

const readWindow = new Window(READ_LIMIT)
const bookWindow = new Window(BOOK_LIMIT)

// Who is calling. Supabase's gateway sets `sb-forwarded-for` to the caller's
// address and overwrites anything the client sends there; probed on 2026-12-07,
// a spoofed sb-forwarded-for, x-forwarded-for or x-real-ip never reaches the
// function, and a client-sent cf-connecting-ip is refused with a 403 before it
// does. That makes it (then cf-connecting-ip) the key. The old rule "the LAST
// x-forwarded-for entry" no longer names the caller on its own: the chain now
// ends in a rotating proxy address (13.248.105.40-46) -- the caller's own IP is
// the two entries before it -- so a window keyed on it would be split ~7 ways
// and never trip. It stays only as a last resort, still the last hop (the first
// entries are the ones a client may try to choose).
function clientIp(req: Request): string {
  for (const name of ['sb-forwarded-for', 'cf-connecting-ip']) {
    const v = req.headers.get(name)?.split(',').pop()?.trim()
    if (v) return v
  }
  const fwd = req.headers.get('x-forwarded-for')
  if (fwd) {
    const parts = fwd.split(',').map((s) => s.trim()).filter(Boolean)
    if (parts.length > 0) return parts[parts.length - 1]
  }
  return 'unknown'
}

const tooMany = (req: Request) => jsonResponse(req, { result: 'rate_limited' }, 429)

// --- Input ------------------------------------------------------------------

function parseOrgSlug(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const slug = value.trim()
  return ORG_SLUG_RE.test(slug) ? slug : null
}

// A text field as a trimmed string capped at `max`. Absent -> ''. Numbers are
// stringified; anything else (object, array, boolean) is not text -> null.
function text(value: unknown, max: number): string | null {
  if (value === undefined || value === null) return ''
  if (typeof value === 'number' && Number.isFinite(value)) return String(value).trim().slice(0, max)
  if (typeof value !== 'string') return null
  return value.trim().slice(0, max)
}

// "YYYY-MM-DD" naming a real calendar day, or null. Postgres would raise on
// 2026-02-31, so it is turned away here instead of surfacing as a 500.
function parseDate(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const s = value.trim()
  if (!DATE_RE.test(s)) return null
  const d = new Date(`${s}T00:00:00Z`)
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) return null
  return s
}

function adminClient() {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  })
}

// --- RPC wrappers -----------------------------------------------------------

async function visitDays(req: Request, orgValue: unknown): Promise<Response> {
  const org = parseOrgSlug(orgValue)
  if (!org) return invalid(req)

  const { data, error } = await adminClient().rpc('public_visit_days', { p_org_slug: org })
  if (error) {
    console.error('public_visit_days failed', error.code)
    return jsonResponse(req, { error: 'Something went wrong' }, 500)
  }
  return jsonResponse(req, data, 200)
}

async function visitBook(req: Request, b: Record<string, unknown>): Promise<Response> {
  const org = parseOrgSlug(b.org_slug)
  const visitOn = parseDate(b.visit_on)
  const fullName = text(b.full_name, NAME_CAP)
  const phone = text(b.phone, PHONE_CAP)
  const interest = text(b.interest, INTEREST_CAP)
  const note = text(b.note, NOTE_CAP)
  if (
    !org || !visitOn || fullName === null || phone === null || interest === null || note === null
  ) {
    return invalid(req)
  }

  const { data, error } = await adminClient().rpc('public_visit_request', {
    p_org_slug: org,
    p_full_name: fullName,
    p_phone: phone,
    p_visit_on: visitOn,
    p_interest: interest === '' ? undefined : interest,
    p_note: note === '' ? undefined : note,
  })
  if (error) {
    console.error('public_visit_request failed', error.code)
    return jsonResponse(req, { error: 'Something went wrong' }, 500)
  }
  return jsonResponse(req, data, 200)
}

// --- Handler ----------------------------------------------------------------

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(req) })
  }

  // Deployed at /functions/v1/visit-request; there is no sub-path.
  const pathname = new URL(req.url).pathname.replace(/\/+$/, '')
  const subPath = pathname.replace(/^.*?\/visit-request/, '')
  if (subPath !== '') return jsonResponse(req, { error: 'Not found' }, 404)

  if (req.method !== 'GET' && req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'GET or POST /visit-request' }), {
      status: 405,
      headers: {
        ...corsHeaders(req),
        'Content-Type': 'application/json',
        Allow: 'GET, POST, OPTIONS',
      },
    })
  }

  const ip = clientIp(req)

  if (req.method === 'GET') {
    if (readWindow.tripped(ip)) return tooMany(req)
    return visitDays(req, new URL(req.url).searchParams.get('org'))
  }

  // POST: read the body first -- which window it counts against depends on `action`.
  let body: unknown
  try {
    const raw = await req.text()
    if (raw.length > BODY_MAX_BYTES) return invalid(req, 400)
    body = JSON.parse(raw)
  } catch {
    return invalid(req, 400)
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return invalid(req, 400)
  }
  const b = body as Record<string, unknown>

  const action = b.action === undefined || b.action === null ? 'book' : b.action
  if (action === 'days') {
    if (readWindow.tripped(ip)) return tooMany(req)
    return visitDays(req, b.org_slug)
  }
  if (action === 'book') {
    if (bookWindow.tripped(ip)) return tooMany(req)
    return visitBook(req, b)
  }
  return invalid(req, 400)
})

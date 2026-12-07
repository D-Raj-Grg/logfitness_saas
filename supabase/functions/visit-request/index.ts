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
// Rate limits (per client IP, per hour, in memory): reads 60, bookings 5.
//   - A hit is recorded only when it is allowed. A client that keeps retrying
//     after a 429 is not punished further: once its old hits age out it is let in.
//   - A booking takes one of the 5 slots only AFTER its shape checks pass
//     (well-formed JSON object, org slug, real date, a name, a Nepali mobile).
//     Many Nepali phones share one carrier-NAT address, so typos and junk must
//     not burn the slots of the people standing next to them.
//   - Everything that never reaches a booking -- malformed JSON, oversized or
//     non-object bodies, unknown actions, bookings that fail the shape checks --
//     counts against the READ window instead, so a flood of garbage is bounded
//     too. POST {"action":"days"} is a read.
//
// Responses are always {"result": ...}:
//   200 ok / invalid / rate_limited   the RPC's jsonb verbatim (the org-wide
//                                     cap is a business answer, not an error;
//                                     supabase.functions.invoke throws on non-2xx)
//   200 invalid                       a bad org, date, name or phone, caught here
//   400 invalid                       malformed request: bad JSON, not an object,
//                                     over 4 KB, unknown action
//   404 not_found, 405 method_not_allowed (Allow: GET, POST, OPTIONS)
//   429 rate_limited                  this function's per-IP window only
//   500 error                         anything unexpected (generic; only an
//                                     error name or Postgres code is logged)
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
const BODY_MAX_BYTES = 4 * 1024
// Caps applied before the RPC. The RPC enforces the real rules (name 1-120,
// phone = a Nepali mobile); these only stop absurd payloads and trim the note.
const NAME_CAP = 200
const NAME_MAX = 120 // what public_visit_request accepts; checked here so a long name never takes a booking slot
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
// Best-effort sliding window per client IP, one window for reads (days, and any
// request that is not a well-formed booking) and a tighter one for bookings. It
// lives in this instance's memory only: a cold start resets it and parallel
// instances do not share it, so it slows a careless loop rather than stopping a
// determined one. The real backstop for bookings is the database: one open app
// booking per phone per 24 h and 30 app bookings per org per hour, both inside
// public_visit_request.

const WINDOW_MS = 60 * 60_000
const READ_LIMIT = 60
const BOOK_LIMIT = 5

class Window {
  private hits = new Map<string, number[]>()
  constructor(private limit: number) {}

  // Takes one slot for this IP: true, and the hit is recorded, when the window
  // has room; false, and nothing is recorded, when it is full. A rejected
  // retry therefore never pushes the IP's recovery further out.
  take(ip: string): boolean {
    const now = Date.now()
    const recent = (this.hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS)
    const allowed = recent.length < this.limit
    if (allowed) recent.push(now)
    this.hits.set(ip, recent)
    // Keep the map from growing without bound on a long-lived instance.
    if (this.hits.size > 5000) {
      for (const [key, times] of this.hits) {
        if (times.every((t) => now - t >= WINDOW_MS)) this.hits.delete(key)
      }
    }
    return allowed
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

// A request that never became a booking: it spends a READ slot (429 when those
// are gone) and is answered `invalid`. `status` is 400 for a malformed request,
// 200 for a well-formed one whose fields are bad (a business answer).
function refuse(req: Request, ip: string, status: number): Response {
  if (!readWindow.take(ip)) return tooMany(req)
  return invalid(req, status)
}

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

// A Nepali mobile as ten digits starting 9, or null. Mirrors
// public.normalise_msisdn so what passes here passes there: every non-digit
// goes, then 00977 / 977 (when longer than ten digits) is stripped.
function parsePhone(value: string): string | null {
  let v = value.replace(/[^0-9]/g, '')
  if (v.startsWith('00977')) v = v.slice(5)
  else if (v.startsWith('977') && v.length > 10) v = v.slice(3)
  return /^9[0-9]{9}$/.test(v) ? v : null
}

type Booking = {
  org: string
  visitOn: string
  fullName: string
  phone: string
  interest: string | null
  note: string | null
}

// The shape checks a booking must pass before it may take a booking slot. The
// bookable-day rule stays in Postgres: a real date that is not open still takes
// a slot and is answered `invalid` by the RPC.
function parseBooking(b: Record<string, unknown>): Booking | null {
  const org = parseOrgSlug(b.org_slug)
  const visitOn = parseDate(b.visit_on)
  const rawName = text(b.full_name, NAME_CAP)
  const rawPhone = text(b.phone, PHONE_CAP)
  const interest = text(b.interest, INTEREST_CAP)
  const note = text(b.note, NOTE_CAP)
  if (!org || !visitOn || rawName === null || rawPhone === null) return null
  if (interest === null || note === null) return null

  const fullName = rawName.replace(/\s+/g, ' ').trim()
  if (fullName.length < 1 || [...fullName].length > NAME_MAX) return null
  const phone = parsePhone(rawPhone)
  if (!phone) return null

  return {
    org,
    visitOn,
    fullName,
    phone,
    interest: interest === '' ? null : interest,
    note: note === '' ? null : note,
  }
}

// The request body as text, or null once it passes `max` bytes. Reads the stream
// and stops at the cap, so a body with no Content-Length cannot be buffered whole.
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
  for (const c of chunks) {
    all.set(c, at)
    at += c.byteLength
  }
  return new TextDecoder().decode(all)
}

function adminClient() {
  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false },
  })
}

// --- RPC wrappers -----------------------------------------------------------

const failed = (req: Request) => jsonResponse(req, { result: 'error' }, 500)

async function visitDays(req: Request, org: string): Promise<Response> {
  const { data, error } = await adminClient().rpc('public_visit_days', { p_org_slug: org })
  if (error) {
    console.error('public_visit_days failed', error.code)
    return failed(req)
  }
  return jsonResponse(req, data, 200)
}

async function visitBook(req: Request, k: Booking): Promise<Response> {
  const { data, error } = await adminClient().rpc('public_visit_request', {
    p_org_slug: k.org,
    p_full_name: k.fullName,
    p_phone: k.phone,
    p_visit_on: k.visitOn,
    p_interest: k.interest ?? undefined,
    p_note: k.note ?? undefined,
  })
  if (error) {
    console.error('public_visit_request failed', error.code)
    return failed(req)
  }
  return jsonResponse(req, data, 200)
}

// --- Handler ----------------------------------------------------------------

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(req) })
  }

  // Deployed at /functions/v1/visit-request; there is no sub-path.
  const pathname = new URL(req.url).pathname.replace(/\/+$/, '')
  const subPath = pathname.replace(/^.*?\/visit-request/, '')
  if (subPath !== '') return jsonResponse(req, { result: 'not_found' }, 404)

  if (req.method !== 'GET' && req.method !== 'POST') {
    return new Response(JSON.stringify({ result: 'method_not_allowed' }), {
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
    if (!readWindow.take(ip)) return tooMany(req)
    const org = parseOrgSlug(new URL(req.url).searchParams.get('org'))
    return org ? visitDays(req, org) : invalid(req)
  }

  // POST. Which window it counts against depends on what it turns out to be, so
  // the body is read (capped) and checked first.
  const declared = req.headers.get('content-length')
  if (declared !== null && Number(declared) > BODY_MAX_BYTES) return refuse(req, ip, 400)

  const raw = await readCapped(req, BODY_MAX_BYTES)
  if (raw === null) return refuse(req, ip, 400)

  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return refuse(req, ip, 400)
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return refuse(req, ip, 400)
  }
  const b = body as Record<string, unknown>

  const action = b.action === undefined || b.action === null ? 'book' : b.action
  if (action === 'days') {
    if (!readWindow.take(ip)) return tooMany(req)
    const org = parseOrgSlug(b.org_slug)
    return org ? visitDays(req, org) : invalid(req)
  }
  if (action !== 'book') return refuse(req, ip, 400)

  const booking = parseBooking(b)
  if (!booking) return refuse(req, ip, 200)

  // Well-formed: only now does it spend one of the 5 booking slots.
  if (!bookWindow.take(ip)) return tooMany(req)
  return visitBook(req, booking)
}

Deno.serve(async (req: Request) => {
  try {
    return await handle(req)
  } catch (e) {
    // The error name only: a message could carry part of the request.
    console.error('visit-request unexpected', e instanceof Error ? e.name : 'unknown')
    return jsonResponse(req, { result: 'error' }, 500)
  }
})

// pin-reset -- "Forgot your PIN?" for the members' Flutter app. A signed-out
// member types their card number or phone; the gym's front desk gets a request
// (and, when the owner turned on auto-send and the gym can send SMS, a new PIN
// is texted to the phone on the member's record). Nobody signs in.
//
//   POST    /pin-reset  { org_slug, identifier }  -> public_pin_reset_request
//   OPTIONS                                       -> 204 (no Access-Control-Allow-Origin:
//                                                    native app only, like member-login)
//
// identifier is the printed card number or the phone number. Spaces, dashes,
// "+" and brackets are stripped, then it must be 1-15 digits.
//
// Responses (all JSON, Cache-Control: no-store):
//   200 { result: 'ok', mode: 'sms' | 'desk' }   ALWAYS this for a well-formed ask,
//                                                 whether or not the card/phone is a
//                                                 member. `mode` comes from the org
//                                                 setting + SMS capability, never from
//                                                 the member, so it reveals nothing.
//   400 { error }                                 malformed: bad JSON, not an object,
//                                                 over 4 KB, bad org_slug/identifier
//   405 { error } (Allow: POST, OPTIONS)
//   429 { result: 'rate_limited' }                this function's per-IP window only
//   500 { error: 'Something went wrong' }
//
// Auth model:
//   - `verify_jwt: false` is deliberate. The caller is an app with no session;
//     it sends the publishable key, which is public by nature, so there is
//     nothing for a JWT check to protect.
//   - The service-role key is used solely to call public_pin_reset_request,
//     which is security definer and executable by service_role only. Every rule
//     that matters (member lookup, per-org cap of 30 asks/hour, one auto SMS per
//     member per 24 h, SMS only to the phone on record) lives in Postgres; this
//     layer only checks shape and counts per IP.
//   - The org is resolved by slug inside Postgres. Nothing in the request is
//     trusted for identity, and no PIN ever passes through here.
//
// Rate limits (per client IP, per hour, in memory, best effort per instance):
//   - asks 5: a well-formed request takes one slot only AFTER its shape checks
//     pass. Many Nepali phones share one carrier-NAT address, so typos and junk
//     must not burn the slots of the people standing next to them.
//   - junk 60: malformed JSON, oversized or non-object bodies and bad
//     org_slug/identifier count against this separate window, so a flood of
//     garbage is bounded too (429 once it is full, 400 before that).
//   - A hit is recorded only when it is allowed: a client that keeps retrying
//     after a 429 is not punished further; once old hits age out it is let in.
//
// Timing: every well-formed ask is answered no sooner than 1.2-1.5 s, so a
// known member (more database work when auto-send is on) and a stranger's
// number cannot be told apart by response time.
//
// Privacy: the body carries a card number or phone. Nothing from the request
// is ever logged; failures log the Postgres error code or error name only.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'

const ORG_SLUG_RE = /^[a-z0-9-]{1,60}$/
const IDENT_RE = /^[0-9]{1,15}$/
const BODY_MAX_BYTES = 4 * 1024

// --- Responses --------------------------------------------------------------

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra },
  })
}

const tooMany = () => json({ result: 'rate_limited' }, 429)
const failed = () => json({ error: 'Something went wrong' }, 500)

// --- Rate limiting ----------------------------------------------------------
//
// Sliding window per client IP. It lives in this instance's memory only: a
// cold start resets it and parallel instances do not share it, so it slows a
// careless loop rather than stopping a determined one. The real backstop is
// the per-org cap and the 24 h auto-SMS rule inside public_pin_reset_request.

const WINDOW_MS = 60 * 60_000
const ASK_LIMIT = 5
const JUNK_LIMIT = 60

class Window {
  private hits = new Map<string, number[]>()
  constructor(private limit: number) {}

  // Takes one slot for this IP: true, and the hit is recorded, when the window
  // has room; false, and nothing is recorded, when it is full.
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

const askWindow = new Window(ASK_LIMIT)
const junkWindow = new Window(JUNK_LIMIT)

// Who is calling. Same rule as visit-request (probed 2026-12-07): Supabase's
// gateway sets `sb-forwarded-for` to the caller's address and overwrites any
// client-sent value, so it (then cf-connecting-ip) is the key. The last
// x-forwarded-for hop is only a last resort -- it is now a rotating proxy
// address, which would split one caller's window several ways.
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

// A request that never became an ask: spends a JUNK slot (429 when those are
// gone) and is answered 400 with a short reason.
function refuse(ip: string, error: string): Response {
  if (!junkWindow.take(ip)) return tooMany()
  return json({ error }, 400)
}

// --- Input ------------------------------------------------------------------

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

// --- Handler ----------------------------------------------------------------

async function handle(req: Request): Promise<Response> {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204 })
  if (req.method !== 'POST') {
    return json({ error: 'POST only' }, 405, { Allow: 'POST, OPTIONS' })
  }

  const ip = clientIp(req)

  const declared = req.headers.get('content-length')
  if (declared !== null && Number(declared) > BODY_MAX_BYTES) return refuse(ip, 'Body too large')
  const raw = await readCapped(req, BODY_MAX_BYTES)
  if (raw === null) return refuse(ip, 'Body too large')

  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return refuse(ip, 'Invalid JSON body')
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return refuse(ip, 'Body must be a JSON object')
  }
  const b = body as Record<string, unknown>
  const orgSlug = typeof b.org_slug === 'string' ? b.org_slug.trim() : ''
  const identifier = typeof b.identifier === 'string' ? b.identifier.replace(/[\s\-+()]/g, '') : ''
  if (!ORG_SLUG_RE.test(orgSlug)) return refuse(ip, 'org_slug must be a gym code')
  if (!IDENT_RE.test(identifier)) return refuse(ip, 'identifier must be digits')

  // Well-formed: only now does it spend one of the 5 ask slots.
  if (!askWindow.take(ip)) return tooMany()

  // A known member with auto-send on costs the database more work (a bcrypt
  // hash and an SMS row) than a stranger's number. Every answer that reached
  // the database waits until the same floor (+ jitter), so timing does not
  // tell anyone who is a member.
  const floor = sleep(MIN_REPLY_MS + Math.floor(Math.random() * REPLY_JITTER_MS))
  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false },
  })
  const { data, error } = await admin.rpc('public_pin_reset_request', {
    p_org_slug: orgSlug,
    p_identifier: identifier,
  })
  await floor
  if (error) {
    console.error('public_pin_reset_request failed', error.code)
    return failed()
  }
  const mode = (data as { mode?: unknown } | null)?.mode === 'sms' ? 'sms' : 'desk'
  return json({ result: 'ok', mode })
}

const MIN_REPLY_MS = 1200
const REPLY_JITTER_MS = 300

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

Deno.serve(async (req: Request) => {
  try {
    return await handle(req)
  } catch (e) {
    // The error name only: a message could carry part of the request.
    console.error('pin-reset unexpected', e instanceof Error ? e.name : 'unknown')
    return failed()
  }
})

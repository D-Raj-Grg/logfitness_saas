// sms-modem -- the SIM800L SMS gateway's endpoint (docs/sms-modem.md).
//
//   POST { op: 'heartbeat', status: {fw, csq, operator, sim_state, reg_state,
//                                    paused, last_error, balance_text?} }
//          -> sms_modem_heartbeat: settings + queued commands (now picked)
//   POST { op: 'claim', limit: 1..10 }
//          -> sms_modem_claim: { decision, messages: [{ id, to, body }] }
//   POST { op: 'report', results: [{ id, ok, parts?, ref?, error? }] } (max 20)
//          -> sms_modem_report: { decision, updated }
//   POST { op: 'done', id, ok, result? }
//          -> sms_modem_command_done: { decision, updated }
//   POST { op: 'inbound', items: [{k:'sms'|'dlr', at, pdu} | {k:'call', at, end, from, rings}] } (max 10)
//          -> PDUs decoded here (node-pdu) -> sms_modem_inbound: { decision, accepted }
//
// Same auth model as rfid-sync: `verify_jwt: false` on purpose, the board's
// only credential is the `x-device-key` header; the key is hashed here and only
// the hash reaches Postgres. The service-role key is used solely to call the
// five sms_modem_* RPCs, all executable by service_role only. The key is never
// logged.
//
// Status codes: 401 missing/unknown key, 403 disabled device or not a SIM
// modem, 400 malformed request, 405 other methods, 500 anything unexpected.
// 200 returns the RPC's jsonb verbatim.

import 'jsr:@supabase/functions-js/edge-runtime.d.ts'
import { createClient } from 'jsr:@supabase/supabase-js@2'
import * as Pdu from 'npm:node-pdu@2.1.2'
import { decodeItem, itemKey, validateInbound } from './inbound.ts'

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_RESULTS = 20

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

type Call = { fn: string; args: Record<string, unknown> }

// Validates the body and maps it to an RPC call, or returns an error string.
function route(body: Record<string, unknown>, keyHash: string): Call | string {
  switch (body.op) {
    case 'heartbeat': {
      const status = body.status ?? {}
      if (!isObject(status)) return 'status must be an object'
      if (JSON.stringify(status).length > 2000) return 'status is too large'
      return { fn: 'sms_modem_heartbeat', args: { p_key_hash: keyHash, p_status: status } }
    }
    case 'claim': {
      const limit = body.limit ?? 5
      if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > 10) {
        return 'limit must be an integer 1..10'
      }
      return { fn: 'sms_modem_claim', args: { p_key_hash: keyHash, p_limit: limit } }
    }
    case 'report': {
      const results = body.results
      if (!Array.isArray(results) || results.length === 0 || results.length > MAX_RESULTS) {
        return `results must hold 1..${MAX_RESULTS} items`
      }
      for (const r of results) {
        if (!isObject(r)) return 'each result must be an object'
        if (typeof r.id !== 'string' || !UUID_RE.test(r.id)) return 'each result needs an id'
        if (typeof r.ok !== 'boolean') return 'each result needs ok: true|false'
        // A send that failed before its first part reports parts: 0 (fw 8266-1.2.x).
        // Refusing it kept the modem re-sending the same report and claiming nothing.
        if (r.parts !== undefined && (typeof r.parts !== 'number' || !Number.isInteger(r.parts) || r.parts < 0 || r.parts > 10)) {
          return 'parts must be an integer 0..10'
        }
        if (r.ref !== undefined && r.ref !== null && (typeof r.ref !== 'string' || r.ref.length > 100)) {
          return 'ref must be a short string'
        }
        if (r.error !== undefined && r.error !== null && (typeof r.error !== 'string' || r.error.length > 500)) {
          return 'error must be a string of at most 500 characters'
        }
      }
      return { fn: 'sms_modem_report', args: { p_key_hash: keyHash, p_results: results } }
    }
    case 'done': {
      if (typeof body.id !== 'string' || !UUID_RE.test(body.id)) return 'id must be a command id'
      if (typeof body.ok !== 'boolean') return 'ok must be true or false'
      const result = body.result ?? null
      if (result !== null && (typeof result !== 'string' || result.length > 2000)) {
        return 'result must be a string'
      }
      return {
        fn: 'sms_modem_command_done',
        args: { p_key_hash: keyHash, p_id: body.id, p_ok: body.ok, p_result: result },
      }
    }
    default:
      return 'op must be heartbeat, claim, report, done or inbound'
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'POST only' }, 405)
  }

  const deviceKey = req.headers.get('x-device-key')?.trim()
  if (!deviceKey) {
    return jsonResponse({ decision: 'deny', reason: 'device_unknown' }, 401)
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return jsonResponse({ error: 'Invalid JSON body' }, 400)
  }
  if (!isObject(body)) {
    return jsonResponse({ error: 'Body must be a JSON object' }, 400)
  }

  const keyHash = await sha256Hex(deviceKey)
  let call: Call | string
  if (body.op === 'inbound') {
    const bad = validateInbound(body.items)
    if (bad) return jsonResponse({ error: bad }, 400)
    const items = []
    for (const it of body.items as Record<string, unknown>[]) {
      items.push(decodeItem(Pdu, it, await sha256Hex(itemKey(it))))
    }
    call = { fn: 'sms_modem_inbound', args: { p_key_hash: keyHash, p_items: items } }
  } else {
    call = route(body, keyHash)
  }
  if (typeof call === 'string') {
    console.error('400', call)
    return jsonResponse({ error: call }, 400)
  }

  const admin = createClient(
    Deno.env.get('SUPABASE_URL')!,
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    { auth: { persistSession: false } },
  )

  const { data, error } = await admin.rpc(call.fn, call.args)
  if (error) {
    console.error(`${call.fn} failed`, error.code, error.message)
    return jsonResponse({ error: 'Request failed' }, 500)
  }

  const result = data as { decision?: string; reason?: string } | null
  if (result?.reason === 'device_unknown') return jsonResponse(result, 401)
  if (result?.reason === 'device_disabled' || result?.reason === 'not_modem') {
    return jsonResponse(result, 403)
  }
  if (result?.decision !== 'ok') {
    console.error(`${call.fn} unexpected shape`)
    return jsonResponse({ error: 'Request failed' }, 500)
  }
  return jsonResponse(result, 200)
})

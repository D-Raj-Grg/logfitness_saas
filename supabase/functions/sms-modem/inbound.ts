// Inbound items from the SIM modem (docs/sms-modem.md § Phone): the board relays
// raw PDU hex, this decodes it with node-pdu and hands sms_modem_inbound plain
// fields. The node-pdu module is passed in so the decoder can be tested under Node.

// deno-lint-ignore no-explicit-any
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Pdu = any

export type InboundItem =
  | { k: 'sms'; hash: string; at?: number; from: string; alpha: boolean; text: string; concat?: { ref: number; total: number; seq: number } }
  | { k: 'dlr'; hash: string; at?: number; to: string; mr: number; st: number }
  | { k: 'call'; hash: string; at?: number; end?: number; from: string; rings: number }
  | { k: 'bad'; hash: string }

export const MAX_INBOUND = 10
const HEX_RE = /^[0-9A-Fa-f]+$/

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function unixOrUndefined(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : undefined
}

// Checks the request shape; returns an error string or null.
export function validateInbound(items: unknown): string | null {
  if (!Array.isArray(items) || items.length === 0 || items.length > MAX_INBOUND) {
    return `items must hold 1..${MAX_INBOUND} entries`
  }
  for (const it of items) {
    if (!isObject(it)) return 'each item must be an object'
    if (it.k === 'sms' || it.k === 'dlr') {
      if (typeof it.pdu !== 'string' || it.pdu.length < 4 || it.pdu.length > 400 || !HEX_RE.test(it.pdu)) {
        return 'pdu must be hex, at most 400 characters'
      }
    } else if (it.k === 'call') {
      if (it.from !== undefined && it.from !== null && (typeof it.from !== 'string' || it.from.length > 32)) {
        return 'from must be a short string'
      }
      if (it.rings !== undefined && (typeof it.rings !== 'number' || it.rings < 0 || it.rings > 1000)) {
        return 'rings must be 0..1000'
      }
    } else {
      return "k must be 'sms', 'dlr' or 'call'"
    }
    if (it.at !== undefined && typeof it.at !== 'number') return 'at must be unix seconds'
    if (it.end !== undefined && typeof it.end !== 'number') return 'end must be unix seconds'
  }
  return null
}

// One raw item -> what the database takes. Never throws: an undecodable PDU
// becomes {k:'bad'} so the device can drop it.
export function decodeItem(P: Pdu, it: Record<string, unknown>, hash: string): InboundItem {
  const at = unixOrUndefined(it.at)
  if (it.k === 'call') {
    return {
      k: 'call', hash, at, end: unixOrUndefined(it.end),
      from: typeof it.from === 'string' ? it.from : '',
      rings: typeof it.rings === 'number' ? Math.floor(it.rings) : 0,
    }
  }
  try {
    const m = P.parse(String(it.pdu))
    if (it.k === 'dlr' || m instanceof P.Report) {
      if (!(m instanceof P.Report)) return { k: 'bad', hash }
      return {
        k: 'dlr', hash, at,
        to: String(m.address?.phone ?? ''),
        mr: Number(m.reference),
        st: Number(m.status),
      }
    }
    if (!(m instanceof P.Deliver)) return { k: 'bad', hash }
    const text: string = m.data?.getText?.() ?? ''
    const header = m.data?.parts?.[0]?.header
    const total = header?.getSegments?.()
    const seq = header?.getCurrent?.()
    const ref = header?.getPointer?.()
    // Type-of-number 5 is a text sender name ("NTC", or digits a bulk-SMS service
    // chose): never treated as a phone number by the database.
    const alpha = m.address?.type?.type === 5
    const item: InboundItem = { k: 'sms', hash, at, from: String(m.address?.phone ?? ''), alpha, text }
    if (typeof total === 'number' && total > 1 && typeof seq === 'number' && typeof ref === 'number') {
      item.concat = { ref, total, seq }
    }
    return item
  } catch {
    return { k: 'bad', hash }
  }
}

// The dedupe key: the same PDU (or the same call) uploaded twice is taken once.
export function itemKey(it: Record<string, unknown>): string {
  if (it.k === 'call') return `call:${it.from ?? ''}:${it.at ?? ''}`
  return `${it.k}:${String(it.pdu).toUpperCase()}`
}

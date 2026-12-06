/**
 * How long a text is as an SMS: which alphabet it goes in and how many parts
 * the phone network bills. Pure, so the composer can call it on every key.
 *
 * GSM 03.38: a message in the 7-bit alphabet fits 160 characters, or 153 a
 * part once it is split (the rest of each part carries the join header). The
 * extension table (`{ } [ ] ~ \ | ^ €` and form feed) costs two characters
 * each, an escape plus the character. One character outside both tables sends
 * the whole message as UCS-2: 70 a message, 67 a part.
 */

const GSM7_BASIC =
  '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?' +
  '¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà'

const GSM7_EXTENSION = '\f^{}\\[~]|€'

const BASIC = new Set(GSM7_BASIC)
const EXTENSION = new Set(GSM7_EXTENSION)

export type SmsEncoding = 'GSM-7' | 'UCS-2'

export type SmsLength = {
  encoding: SmsEncoding
  /** Characters as the person typed them (code points), what the 1000 cap counts. */
  chars: number
  /** Septets for GSM-7 (extension characters count two), UTF-16 units for UCS-2. */
  units: number
  /** Parts the network sends; 0 for an empty message. */
  parts: number
  /** Room in one part at this encoding: 160/153 or 70/67. */
  perPart: number
  /** Units left before another part is needed. */
  remaining: number
}

export function isGsm7(text: string) {
  for (const char of text) {
    if (!BASIC.has(char) && !EXTENSION.has(char)) return false
  }
  return true
}

export function smsLength(text: string): SmsLength {
  const chars = [...text].length
  const gsm = isGsm7(text)

  let units: number
  if (gsm) {
    units = 0
    for (const char of text) units += EXTENSION.has(char) ? 2 : 1
  } else {
    // UCS-2 counts 16-bit units; a character outside the BMP (an emoji) takes two.
    units = text.length
  }

  const single = gsm ? 160 : 70
  const multi = gsm ? 153 : 67

  if (units === 0) {
    return { encoding: gsm ? 'GSM-7' : 'UCS-2', chars, units, parts: 0, perPart: single, remaining: single }
  }

  const parts = units <= single ? 1 : Math.ceil(units / multi)
  const perPart = parts === 1 ? single : multi
  const remaining = parts * perPart - units

  return { encoding: gsm ? 'GSM-7' : 'UCS-2', chars, units, parts, perPart, remaining }
}

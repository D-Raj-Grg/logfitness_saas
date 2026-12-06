// sms_pdu.h -- SMS-SUBMIT PDU encoder for the SIM800L gateway (door-lock-8266).
//
// Plain C++ (no Arduino calls) so it can be unit-tested on a PC:
//   c++ -std=c++17 -x c++ -DPDU_HOST_TEST test.cpp
//
// - The number is international digits ("9779812345678"): type-of-address 0x91.
// - GSM-7 (DCS 0x00) when every character is in the GSM 03.38 basic set or its
//   extension table (^ { } \ [ ~ ] | EUR take two septets). Otherwise UCS2 (DCS 0x08)
//   from UTF-8, Basic Multilingual Plane only (Devanagari is fine; emoji become U+FFFD).
// - Long texts are split with an 8-bit-reference concatenation UDH (05 00 03 ref total seq):
//   153 septets (GSM-7, one fill bit after the UDH) or 67 UCS2 characters a part.
//   An escape pair is never split across two parts.
// - No validity period (first octet 0x01, or 0x41 with a UDH), SMSC from the SIM ("00").
//   With `srr` (fw 8266-1.2.0) TP-SRR asks for a delivery report: 0x21, or 0x61 with a UDH.

#ifndef SMS_PDU_H
#define SMS_PDU_H

#include <stdint.h>
#include <stddef.h>
#include <string.h>

#ifndef PROGMEM
#define PROGMEM
#endif
#ifndef pgm_read_word
#define pgm_read_word(addr) (*(const uint16_t *)(addr))
#endif

namespace pdu {

enum Enc : uint8_t { ENC_GSM7 = 0, ENC_UCS2 = 1 };

struct Plan {
  Enc enc;
  uint16_t units;   // septets (GSM-7) or UCS2 characters in the whole text
  uint8_t parts;    // 0 = empty text or more than maxParts
};

// Hex PDU of one part: "00" SMSC + at most 15 header octets (15-digit number) + 140 user data.
static const size_t PDU_HEX_MAX = 2 * (1 + 15 + 140) + 1;

// GSM 03.38 basic character set, index = septet value. 0xFFFF = ESC (0x1B).
static const uint16_t GSM7_BASIC[128] PROGMEM = {
  0x0040, 0x00A3, 0x0024, 0x00A5, 0x00E8, 0x00E9, 0x00F9, 0x00EC,
  0x00F2, 0x00C7, 0x000A, 0x00D8, 0x00F8, 0x000D, 0x00C5, 0x00E5,
  0x0394, 0x005F, 0x03A6, 0x0393, 0x039B, 0x03A9, 0x03A0, 0x03A8,
  0x03A3, 0x0398, 0x039E, 0xFFFF, 0x00C6, 0x00E6, 0x00DF, 0x00C9,
  0x0020, 0x0021, 0x0022, 0x0023, 0x00A4, 0x0025, 0x0026, 0x0027,
  0x0028, 0x0029, 0x002A, 0x002B, 0x002C, 0x002D, 0x002E, 0x002F,
  0x0030, 0x0031, 0x0032, 0x0033, 0x0034, 0x0035, 0x0036, 0x0037,
  0x0038, 0x0039, 0x003A, 0x003B, 0x003C, 0x003D, 0x003E, 0x003F,
  0x00A1, 0x0041, 0x0042, 0x0043, 0x0044, 0x0045, 0x0046, 0x0047,
  0x0048, 0x0049, 0x004A, 0x004B, 0x004C, 0x004D, 0x004E, 0x004F,
  0x0050, 0x0051, 0x0052, 0x0053, 0x0054, 0x0055, 0x0056, 0x0057,
  0x0058, 0x0059, 0x005A, 0x00C4, 0x00D6, 0x00D1, 0x00DC, 0x00A7,
  0x00BF, 0x0061, 0x0062, 0x0063, 0x0064, 0x0065, 0x0066, 0x0067,
  0x0068, 0x0069, 0x006A, 0x006B, 0x006C, 0x006D, 0x006E, 0x006F,
  0x0070, 0x0071, 0x0072, 0x0073, 0x0074, 0x0075, 0x0076, 0x0077,
  0x0078, 0x0079, 0x007A, 0x00E4, 0x00F6, 0x00F1, 0x00FC, 0x00E0,
};

// Next code point from UTF-8; 0 at the end. Bad bytes and non-BMP become U+FFFD.
inline uint16_t nextCp(const char *&s) {
  uint8_t c = (uint8_t)*s;
  if (c == 0) return 0;
  s++;
  if (c < 0x80) return c;
  uint8_t extra;
  uint32_t cp;
  if ((c & 0xE0) == 0xC0) { extra = 1; cp = c & 0x1F; }
  else if ((c & 0xF0) == 0xE0) { extra = 2; cp = c & 0x0F; }
  else if ((c & 0xF8) == 0xF0) { extra = 3; cp = c & 0x07; }
  else return 0xFFFD;
  for (uint8_t i = 0; i < extra; i++) {
    uint8_t d = (uint8_t)*s;
    if ((d & 0xC0) != 0x80) return 0xFFFD;
    s++;
    cp = (cp << 6) | (d & 0x3F);
  }
  if (cp > 0xFFFF || (cp >= 0xD800 && cp <= 0xDFFF)) return 0xFFFD;
  return (uint16_t)cp;
}

// GSM-7 code: 0..127 basic, 0x100|code for the extension table, -1 if not in GSM-7.
inline int gsmCode(uint16_t cp) {
  if ((cp >= 0x20 && cp <= 0x23) || (cp >= 0x25 && cp <= 0x3F) ||
      (cp >= 0x41 && cp <= 0x5A) || (cp >= 0x61 && cp <= 0x7A)) return cp;
  switch (cp) {
    case '@': return 0x00;
    case '$': return 0x02;
    case '_': return 0x11;
    case '\n': return 0x0A;
    case '\r': return 0x0D;
    case '^': return 0x114;
    case '{': return 0x128;
    case '}': return 0x129;
    case '\\': return 0x12F;
    case '[': return 0x13C;
    case '~': return 0x13D;
    case ']': return 0x13E;
    case '|': return 0x140;
    case 0x20AC: return 0x165;  // euro sign
    default: break;
  }
  if (cp < 0x80) return -1;  // ` and control characters
  for (int i = 0; i < 128; i++) {
    if (i != 0x1B && pgm_read_word(&GSM7_BASIC[i]) == cp) return i;
  }
  return -1;
}

inline uint8_t unitsOf(Enc enc, uint16_t cp) {
  if (enc == ENC_UCS2) return 1;
  return (gsmCode(cp) & 0x100) ? 2 : 1;
}

// Walks the text and calls f(cp, part) for each character, with part numbers that
// respect the per-part capacity. Returns the number of parts used.
template <typename F>
uint8_t walkParts(const char *text, Enc enc, bool multi, F f) {
  const uint16_t cap = enc == ENC_GSM7 ? (multi ? 153 : 160) : (multi ? 67 : 70);
  uint8_t part = 0;
  uint16_t used = 0;
  bool any = false;
  const char *s = text;
  for (uint16_t cp = nextCp(s); cp != 0; cp = nextCp(s)) {
    uint8_t u = unitsOf(enc, cp);
    if (used + u > cap) {
      if (part == 255) return 0;
      part++;
      used = 0;
    }
    used += u;
    any = true;
    f(cp, part);
  }
  return any ? (uint8_t)(part + 1) : 0;
}

inline Plan plan(const char *text, uint8_t maxParts) {
  Plan p;
  p.enc = ENC_GSM7;
  p.units = 0;
  p.parts = 0;
  const char *s = text;
  for (uint16_t cp = nextCp(s); cp != 0; cp = nextCp(s)) {
    if (gsmCode(cp) < 0) { p.enc = ENC_UCS2; break; }
  }
  s = text;
  for (uint16_t cp = nextCp(s); cp != 0; cp = nextCp(s)) p.units += unitsOf(p.enc, cp);
  if (p.units == 0) return p;
  uint16_t single = p.enc == ENC_GSM7 ? 160 : 70;
  uint8_t n = p.units <= single ? 1 : walkParts(text, p.enc, true, [](uint16_t, uint8_t) {});
  p.parts = (n >= 1 && n <= maxParts) ? n : 0;
  return p;
}

struct HexOut {
  char *out;
  size_t size, pos;
  bool ok;
  void byte(uint8_t b) {
    static const char H[] = "0123456789ABCDEF";
    if (pos + 3 > size) { ok = false; return; }
    out[pos++] = H[b >> 4];
    out[pos++] = H[b & 0x0F];
    out[pos] = '\0';
  }
};

// LSB-first bit packer for GSM-7 user data (UDH octets, fill bits, septets).
struct BitPack {
  uint8_t buf[140];
  uint16_t nbytes;
  uint32_t acc;
  uint8_t bits;
  bool ok;
  void put(uint32_t v, uint8_t n) {
    acc |= v << bits;
    bits += n;
    while (bits >= 8) {
      if (nbytes >= sizeof(buf)) { ok = false; return; }
      buf[nbytes++] = (uint8_t)(acc & 0xFF);
      acc >>= 8;
      bits -= 8;
    }
  }
  void flush() {
    if (bits > 0) {
      if (nbytes >= sizeof(buf)) { ok = false; return; }
      buf[nbytes++] = (uint8_t)(acc & 0xFF);
      acc = 0;
      bits = 0;
    }
  }
};

// Builds part `part` (0-based) as a hex PDU in `out`. Returns the TPDU length for
// AT+CMGS (octets after the SMSC field), 0 on error. `to` = digits only.
// `srr` sets TP-SRR (status report request).
inline int buildPart(const char *to, const char *text, const Plan &p, uint8_t part,
                     uint8_t ref, char *out, size_t outSize, bool srr = false) {
  if (p.parts == 0 || part >= p.parts || outSize < 4) return 0;
  size_t digits = strlen(to);
  if (digits < 3 || digits > 15) return 0;
  for (size_t i = 0; i < digits; i++) if (to[i] < '0' || to[i] > '9') return 0;
  bool multi = p.parts > 1;

  HexOut h = { out, outSize, 0, true };
  out[0] = '\0';
  h.byte(0x00);                      // SMSC: use the one stored on the SIM
  h.byte((uint8_t)((multi ? 0x41 : 0x01) | (srr ? 0x20 : 0x00)));  // SMS-SUBMIT, UDHI if multipart, SRR, no VP
  h.byte(0x00);                      // message reference (set by the phone)
  h.byte((uint8_t)digits);           // destination length in digits
  h.byte(0x91);                      // international, ISDN
  for (size_t i = 0; i < digits; i += 2) {
    uint8_t lo = (uint8_t)(to[i] - '0');
    uint8_t hi = (i + 1 < digits) ? (uint8_t)(to[i + 1] - '0') : 0x0F;
    h.byte((uint8_t)((hi << 4) | lo));
  }
  h.byte(0x00);                                     // PID
  h.byte(p.enc == ENC_GSM7 ? 0x00 : 0x08);          // DCS

  uint8_t udh[6] = { 0x05, 0x00, 0x03, ref, p.parts, (uint8_t)(part + 1) };
  if (p.enc == ENC_GSM7) {
    BitPack bp;
    memset(&bp, 0, sizeof(bp));
    bp.ok = true;
    uint16_t septets = 0;
    if (multi) {
      for (uint8_t i = 0; i < 6; i++) bp.put(udh[i], 8);
      bp.put(0, 1);  // fill bit: the text starts on a septet boundary (49 bits = 7 septets)
      septets = 7;
    }
    if (multi) {
      walkParts(text, p.enc, true, [&](uint16_t cp, uint8_t pt) {
        if (pt != part) return;
        int g = gsmCode(cp);
        if (g & 0x100) { bp.put(0x1B, 7); septets++; }
        bp.put((uint32_t)(g & 0x7F), 7);
        septets++;
      });
    } else {
      const char *s = text;
      for (uint16_t cp = nextCp(s); cp != 0; cp = nextCp(s)) {
        int g = gsmCode(cp);
        if (g & 0x100) { bp.put(0x1B, 7); septets++; }
        bp.put((uint32_t)(g & 0x7F), 7);
        septets++;
      }
    }
    bp.flush();
    if (!bp.ok || septets > 160) return 0;
    h.byte((uint8_t)septets);
    for (uint16_t i = 0; i < bp.nbytes; i++) h.byte(bp.buf[i]);
  } else {
    uint16_t n = 0;
    if (multi) {
      walkParts(text, p.enc, true, [&](uint16_t, uint8_t pt) { if (pt == part) n++; });
    } else {
      n = p.units;
    }
    uint16_t udl = (uint16_t)(n * 2 + (multi ? 6 : 0));
    if (udl > 140) return 0;
    h.byte((uint8_t)udl);
    if (multi) for (uint8_t i = 0; i < 6; i++) h.byte(udh[i]);
    walkParts(text, p.enc, multi, [&](uint16_t cp, uint8_t pt) {
      if (pt != part) return;
      h.byte((uint8_t)(cp >> 8));
      h.byte((uint8_t)(cp & 0xFF));
    });
  }
  if (!h.ok) return 0;
  return (int)(h.pos / 2) - 1;  // minus the SMSC octet
}

}  // namespace pdu

#endif  // SMS_PDU_H

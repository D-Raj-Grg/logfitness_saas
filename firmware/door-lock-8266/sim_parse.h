// sim_parse.h -- pure parsers for the SIM800L phone features (door-lock-8266 fw 8266-1.2.0).
//
// Plain C++ (no Arduino calls) so it can be unit-tested on a PC. Covers:
//   - +CMGL / +CMGR / +CMTI / +CDS / +CLIP / +CCFC / +CSCA result lines
//   - PDU sanity checks (hex, length vs. the header's TPDU length)
//   - the sender / status-report fields the local web page shows
//   - the /inbox.q record lines (one compact JSON object a line)
// The firmware never decodes message text: the server does (docs/sms-modem.md).

#ifndef SIM_PARSE_H
#define SIM_PARSE_H

#include <stdint.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#include <stdio.h>

#ifdef ARDUINO
#include <pgmspace.h>
#define SIMP_SNPRINTF(out, size, fmt, ...) snprintf_P(out, size, PSTR(fmt), ##__VA_ARGS__)
#else
#define SIMP_SNPRINTF(out, size, fmt, ...) snprintf(out, size, fmt, ##__VA_ARGS__)
#endif

namespace simp {

static const size_t PDU_HEX_LIMIT = 400;   // contract: pdu <= 400 hex chars

inline int hexNib(char c) {
  if (c >= '0' && c <= '9') return c - '0';
  if (c >= 'A' && c <= 'F') return c - 'A' + 10;
  if (c >= 'a' && c <= 'f') return c - 'a' + 10;
  return -1;
}

inline int hexByte(const char *hex, size_t i) {  // octet i, -1 if out of range / bad
  int a = hexNib(hex[2 * i]);
  if (a < 0) return -1;
  int b = hexNib(hex[2 * i + 1]);
  if (b < 0) return -1;
  return (a << 4) | b;
}

// Non-empty, hex only, even length, at most PDU_HEX_LIMIT chars.
inline bool isHexPdu(const char *s) {
  size_t n = 0;
  for (; s[n]; n++) {
    if (hexNib(s[n]) < 0) return false;
    if (n >= PDU_HEX_LIMIT) return false;
  }
  return n >= 4 && n % 2 == 0;
}

// The PDU carries the SMSC field (length octet + that many octets) before the TPDU.
// True when the octet count matches 1 + sca + tpduLen (bytes lost on the UART fail this).
inline bool pduLengthOk(const char *hex, int tpduLen) {
  if (!isHexPdu(hex) || tpduLen <= 0) return false;
  int sca = hexByte(hex, 0);
  if (sca < 0) return false;
  return strlen(hex) / 2 == (size_t)(1 + sca + tpduLen);
}

// "+CMGL: <idx>,<stat>,[<alpha>],<len>"
inline bool parseCmgl(const char *line, int &idx, int &stat, int &len) {
  if (strncmp(line, "+CMGL:", 6) != 0) return false;
  const char *p = line + 6;
  idx = atoi(p);
  const char *c1 = strchr(p, ',');
  if (!c1) return false;
  stat = atoi(c1 + 1);
  const char *last = strrchr(p, ',');
  len = (last && last != c1) ? atoi(last + 1) : 0;
  return idx >= 0;
}

// "+CMGR: <stat>,[<alpha>],<len>"
inline bool parseCmgr(const char *line, int &stat, int &len) {
  if (strncmp(line, "+CMGR:", 6) != 0) return false;
  const char *p = line + 6;
  stat = atoi(p);
  const char *last = strrchr(p, ',');
  len = last ? atoi(last + 1) : 0;
  return true;
}

// "+CMTI: "SM",<idx>" -> idx, -1 if malformed.
inline int parseCmti(const char *line) {
  if (strncmp(line, "+CMTI:", 6) != 0) return -1;
  const char *c = strrchr(line, ',');
  if (!c) return -1;
  const char *d = c + 1;
  while (*d == ' ') d++;
  if (*d < '0' || *d > '9') return -1;
  return atoi(d);
}

// "+CDS: <len>" or "+CMT: [<alpha>],<len>" -> len, -1 if malformed.
inline int parseLenTail(const char *line) {
  const char *c = strrchr(line, ',');
  const char *d = c ? c + 1 : strchr(line, ':');
  if (!d) return -1;
  if (*d == ':') d++;
  while (*d == ' ') d++;
  if (*d < '0' || *d > '9') return -1;
  return atoi(d);
}

// Keeps 0-9 + * # only (CLIP numbers, forwarded numbers).
inline void cleanNumber(const char *in, size_t n, char *out, size_t outSize) {
  size_t o = 0;
  for (size_t i = 0; i < n && in[i] && o + 1 < outSize; i++) {
    char c = in[i];
    if ((c >= '0' && c <= '9') || c == '+' || c == '*' || c == '#') out[o++] = c;
  }
  if (outSize) out[o] = '\0';
}

// "+CLIP: "<num>",<type>,..." -> number (may be empty: withheld).
inline bool parseClip(const char *line, char *out, size_t outSize) {
  if (strncmp(line, "+CLIP:", 6) != 0) return false;
  if (outSize) out[0] = '\0';
  const char *q = strchr(line, '"');
  if (!q) return true;
  const char *e = strchr(q + 1, '"');
  cleanNumber(q + 1, e ? (size_t)(e - q - 1) : strlen(q + 1), out, outSize);
  return true;
}

// set_smsc argument: digits only, 977 first, 12 or 13 digits.
inline bool validSmsc(const char *s) {
  size_t n = 0;
  for (; s[n]; n++)
    if (s[n] < '0' || s[n] > '9' || n >= 13) return false;
  return n >= 12 && strncmp(s, "977", 3) == 0;
}

// "+CSCA: "<sca>",<tosca>" -> sca, unchanged. Empty if absent or longer than out.
inline bool parseCsca(const char *line, char *out, size_t outSize) {
  if (outSize) out[0] = '\0';
  if (strncmp(line, "+CSCA:", 6) != 0) return false;
  const char *q = strchr(line, '"');
  const char *e = q ? strchr(q + 1, '"') : nullptr;
  if (!e || (size_t)(e - q - 1) >= outSize) return false;
  memcpy(out, q + 1, (size_t)(e - q - 1));
  out[e - q - 1] = '\0';
  return e > q + 1;
}

// "+CCFC: <status>,<class>[,"<num>",<type>[,<subaddr>,<satype>[,<time>]]]"
struct CcfcLine {
  int status, cls, time;   // time -1 when absent
  char num[24];
};

inline bool parseCcfc(const char *line, CcfcLine &r) {
  if (strncmp(line, "+CCFC:", 6) != 0) return false;
  memset(&r, 0, sizeof(r));
  r.time = -1;
  const char *p = line + 6;
  while (*p == ' ') p++;
  if (*p < '0' || *p > '9') return false;
  r.status = atoi(p);
  int field = 0;
  bool inQ = false;
  const char *numStart = nullptr;
  for (const char *s = p; *s; s++) {
    if (*s == '"') {
      if (!inQ && field == 2) numStart = s + 1;
      else if (inQ && numStart) { cleanNumber(numStart, (size_t)(s - numStart), r.num, sizeof(r.num)); numStart = nullptr; }
      inQ = !inQ;
      continue;
    }
    if (inQ || *s != ',') continue;
    field++;
    const char *v = s + 1;
    while (*v == ' ') v++;
    if (field == 1) r.cls = atoi(v);
    else if (field == 6 && *v >= '0' && *v <= '9') r.time = atoi(v);
  }
  return field >= 1;
}

// Collects the +CCFC lines of one query; voice is class bit 1.
struct CcfcAgg {
  bool any, on;
  int time;
  char num[24];
  void reset() { any = false; on = false; time = -1; num[0] = '\0'; }
  void add(const CcfcLine &l) {
    any = true;
    if ((l.cls & 1) && l.status == 1 && !on) {
      on = true;
      time = l.time;
      memcpy(num, l.num, sizeof(num));
    }
  }
  // "on +9779812345678/15", "on +9779812345678" (no time) or "off".
  void text(char *out, size_t outSize) const {
    if (!on) { SIMP_SNPRINTF(out, outSize, "off"); return; }
    if (time >= 0) SIMP_SNPRINTF(out, outSize, "on %s/%d", num, time);
    else SIMP_SNPRINTF(out, outSize, "on %s", num);
  }
};

// Skips the SMSC field. Returns the octet index of the TPDU first octet, -1 if bad.
inline int tpduStart(const char *hex) {
  int sca = hexByte(hex, 0);
  if (sca < 0 || strlen(hex) / 2 < (size_t)(sca + 2)) return -1;
  return 1 + sca;
}

// TP-MTI of the PDU: 0 SMS-DELIVER, 1 SMS-SUBMIT, 2 SMS-STATUS-REPORT, -1 bad.
inline int pduMti(const char *hex) {
  int s = tpduStart(hex);
  if (s < 0) return -1;
  int fo = hexByte(hex, (size_t)s);
  return fo < 0 ? -1 : (fo & 0x03);
}

// Address field at octet `at` (length in digits, type, BCD). Writes digits (or
// "alpha" for an alphanumeric sender). Returns the octet after the field, -1 if bad.
inline int readAddress(const char *hex, int at, char *out, size_t outSize) {
  size_t octets = strlen(hex) / 2;
  int digits = hexByte(hex, (size_t)at);
  if (digits < 0 || digits > 20) return -1;
  int toa = hexByte(hex, (size_t)at + 1);
  if (toa < 0) return -1;
  int n = (digits + 1) / 2;
  if ((size_t)(at + 2 + n) > octets) return -1;
  size_t o = 0;
  if ((toa & 0x70) == 0x50) {
    SIMP_SNPRINTF(out, outSize, "alpha");
  } else {
    for (int i = 0; i < n && o + 1 < outSize; i++) {
      int b = hexByte(hex, (size_t)(at + 2 + i));
      if (b < 0) return -1;
      int lo = b & 0x0F, hi = b >> 4;
      if (lo <= 9 && o + 1 < outSize) out[o++] = (char)('0' + lo);
      if (hi <= 9 && o + 1 < outSize) out[o++] = (char)('0' + hi);
    }
    if (outSize) out[o] = '\0';
  }
  return at + 2 + n;
}

// Sender of an SMS-DELIVER (digits as sent, e.g. "9779812345678"). False if not a DELIVER.
inline bool pduSender(const char *hex, char *out, size_t outSize) {
  if (outSize) out[0] = '\0';
  int s = tpduStart(hex);
  if (s < 0) return false;
  int fo = hexByte(hex, (size_t)s);
  if (fo < 0 || (fo & 0x03) != 0) return false;
  return readAddress(hex, s + 1, out, outSize) > 0;
}

// SMS-STATUS-REPORT: message reference, recipient and TP-ST. False if not one.
inline bool pduStatusReport(const char *hex, int &mr, int &st, char *out, size_t outSize) {
  if (outSize) out[0] = '\0';
  int s = tpduStart(hex);
  if (s < 0) return false;
  int fo = hexByte(hex, (size_t)s);
  if (fo < 0 || (fo & 0x03) != 2) return false;
  mr = hexByte(hex, (size_t)s + 1);
  if (mr < 0) return false;
  int next = readAddress(hex, s + 2, out, outSize);
  if (next < 0) return false;
  st = hexByte(hex, (size_t)(next + 14));  // after SCTS (7) and DT (7)
  return st >= 0;
}

// ---- /inbox.q records: one JSON object a line, sent verbatim as an `items` entry ----
inline int encodePduItem(char *out, size_t outSize, bool dlr, uint32_t at, const char *pduHex) {
  int n = SIMP_SNPRINTF(out, outSize, "{\"k\":\"%s\",\"at\":%lu,\"pdu\":\"%s\"}", dlr ? "dlr" : "sms",
                   (unsigned long)at, pduHex);
  return (n > 0 && (size_t)n < outSize) ? n : 0;
}

inline int encodeCallItem(char *out, size_t outSize, uint32_t at, uint32_t end, const char *from,
                          unsigned rings) {
  char clean[24];
  cleanNumber(from, strlen(from), clean, sizeof(clean));
  int n = SIMP_SNPRINTF(out, outSize, "{\"k\":\"call\",\"at\":%lu,\"end\":%lu,\"from\":\"%s\",\"rings\":%u}",
                   (unsigned long)at, (unsigned long)end, clean, rings);
  return (n > 0 && (size_t)n < outSize) ? n : 0;
}

// A stored line is sent only if it looks whole (a crash mid-append leaves a stub).
inline bool itemLineValid(const char *line) {
  size_t n = strlen(line);
  return n >= 10 && line[0] == '{' && line[n - 1] == '}' && strncmp(line, "{\"k\":\"", 6) == 0;
}

}  // namespace simp

#endif  // SIM_PARSE_H

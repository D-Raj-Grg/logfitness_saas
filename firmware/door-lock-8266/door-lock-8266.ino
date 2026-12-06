// door-lock-8266.ino -- Lord of Gyms door lock for a second gate (ESP8266).
//
// A small, screenless sibling of firmware/rfid-check-in (ESP32). Same server
// protocol, same decisions, so the backend treats it as just another reader:
//   - POST rfid-check  { uid, ts, fw }           online allow/deny + visit
//   - GET  rfid-sync?after=&limit=               the card list (text, paged)
//   - POST rfid-sync   { events: [{uid, ts}] }   taps let in from the cache
// Logic ported from rfid-check-in fw 1.4.2: cache-first taps (a list synced
// within CACHE_TRUST_DAYS opens the door with no server wait), offline fallback,
// queued taps, sync backoff, RC522 health check, daily reboot, OTA, web page.
//
// Hardware: NodeMCU ESP-12E (ESP8266, 4 MB), RC522, 1-channel 5 V relay,
// Tiny RTC (DS1307, optional), optional exit button and buzzer. No display:
// the relay click (and the buzzer, if fitted) is the member's answer.
// Wiring + setup: README.md in this folder.
//
// Board: "NodeMCU 1.0 (ESP-12E Module)", CPU 160 MHz, Flash 4MB (FS:2MB OTA:~1019KB).

#include <ESP8266WiFi.h>
#include <ESP8266HTTPClient.h>
#include <WiFiClientSecureBearSSL.h>
#include <ESP8266WebServer.h>
#include <ESP8266mDNS.h>
#include <ArduinoOTA.h>
#include <LittleFS.h>
#include <SPI.h>
#include <Wire.h>
#include <MFRC522.h>
#include <RTClib.h>
#include <ArduinoJson.h>
#include <time.h>
#include <coredecls.h>  // settimeofday_cb

#include "config.h"

// ---------------------------------------------------------------------------
// Defaults for anything config.h leaves out
// ---------------------------------------------------------------------------
#ifndef RC522_SS_PIN
#define RC522_SS_PIN      15   // D8
#endif
#ifndef RC522_RST_PIN
#define RC522_RST_PIN     0    // D3
#endif
#ifndef RELAY_PIN
#define RELAY_PIN         5    // D1: LOW at boot, so the door cannot open while booting
#endif
#ifndef RELAY_ACTIVE_HIGH
#define RELAY_ACTIVE_HIGH 1
#endif
#ifndef I2C_SDA_PIN
#define I2C_SDA_PIN       4    // D2
#endif
#ifndef I2C_SCL_PIN
#define I2C_SCL_PIN       2    // D4
#endif
#ifndef EXIT_BTN_PIN
#define EXIT_BTN_PIN      16   // D0, button to 3V3 (GPIO16 has a pull-down only)
#endif
#ifndef BUZZER_PIN
#define BUZZER_PIN        -1   // none fitted
#endif
#ifndef BUZZER_ACTIVE_HIGH
#define BUZZER_ACTIVE_HIGH 1
#endif
#ifndef RELAY_OPEN_MS
#define RELAY_OPEN_MS     3000
#endif
#ifndef EXIT_OPEN_MS
#define EXIT_OPEN_MS      5000
#endif
#ifndef WEB_USER
#define WEB_USER          "admin"
#endif
#ifndef WEB_PASSWORD
#define WEB_PASSWORD      ""
#endif
#ifndef HOSTNAME
#define HOSTNAME          "women-gate"
#endif

// ---------------------------------------------------------------------------
// Behaviour (same values as rfid-check-in 1.4.2 unless noted)
// ---------------------------------------------------------------------------
#define FW_VERSION            "8266-1.0.0"
#define TZ_OFFSET_SEC         (5 * 3600 + 45 * 60)  // Nepal, UTC+5:45, no DST
#define TZ_POSIX              "<+0545>-5:45"
#define HTTP_TIMEOUT_MS       8000
#define HTTP_TIMEOUT_DOWN_MS  5000UL
#define SERVER_DOWN_WINDOW_MS 60000UL

#define CARDS_FILE            "/cards.bin"
#define CARDS_TMP_FILE        "/cards.new"
#define META_FILE             "/meta.bin"
#define EVENTS_FILE           "/events.bin"
#define EVENTS_TMP_FILE       "/events.new"
#define SETTINGS_FILE         "/settings.bin"
#define UID_HEX_MAX           20
#define EVENTS_MAX            2000
#define UPLOAD_BATCH          50
#define SYNC_PAGE_LIMIT       100   // ESP8266: a page is read into RAM whole (ESP32 uses 300)
#define SYNC_INTERVAL_SMALL_MS (3UL * 60UL * 1000UL)
#define SYNC_INTERVAL_MID_MS   (8UL * 60UL * 1000UL)
#define SYNC_INTERVAL_LARGE_MS (15UL * 60UL * 1000UL)
#define SYNC_SMALL_MAX         500UL
#define SYNC_MID_MAX           2000UL
#define CACHE_TRUST_DAYS      3
#define SYNC_RETRY_MS         (60UL * 1000UL)
#define SYNC_RETRY_MAX_MS     (10UL * 60UL * 1000UL)
#define BG_QUIET_AFTER_TAP_MS 15000UL
#define UPLOAD_RETRY_MS       (30UL * 1000UL)
#define UPLOAD_RETRY_BADKEY_MS (5UL * 60UL * 1000UL)
#define SYNC_RETRY_BADKEY_MS  (5UL * 60UL * 1000UL)
#define BG_TIMEOUT_MS         5000UL
#define SYNC_TIMEOUT_MS       10000UL
#define SAME_UID_MS           1500UL   // the same card held on the reader is one tap
#define WIFI_BOOT_WAIT_MS     20000UL
#define WIFI_RETRY_MS         15000UL
#define NTP_WAIT_MS           15000UL
#define NTP_RETRY_MS          (10UL * 60UL * 1000UL)
#define NTP_RESYNC_MS         (24UL * 60UL * 60UL * 1000UL)
#define RC522_CHECK_MS        10000UL
#define RC522_REFRESH_MS      (5UL * 60UL * 1000UL)
#define RC522_QUIET_MS        3000UL
#define REBOOT_HOUR           4        // daily, 04:00 local
#define REBOOT_MIN_UPTIME_MS  (30UL * 60UL * 1000UL)
#define REBOOT_QUIET_MS       15000UL
#define OTA_PORT              8266
#define MIN_VALID_YEAR        2024
#define BTN_DEBOUNCE_MS       40UL
#define EXIT_LOCKOUT_MS       1000UL
#define WEB_MAX_FAILS         5
#define WEB_LOCKOUT_MS        60000UL
#define TAP_LOG_N             10
#define NAME_MAX_CHARS        20
#define STAFF_REPEAT_SEC      60UL
#define SETTINGS_MAGIC        0x4C384731UL  // "L8G1"
#define META_MAGIC            0x4C4F4733UL  // same record format as the ESP32 reader
#define META_FLAG_SORTED      1UL

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------
enum ResultKind { RES_ALLOW, RES_DENY, RES_KEY_BAD, RES_DISABLED, RES_OFFLINE, RES_OFFLINE_ALLOW };

enum CacheVerdict {
  CV_NO_CACHE, CV_UNKNOWN, CV_ALLOW, CV_EXPIRED, CV_FROZEN, CV_UPCOMING,
  CV_NONE, CV_LEFT, CV_DUES, CV_STAFF
};

// Same 48-byte record as rfid-check-in: uid hex (NUL-padded), last day, status, name.
struct CardRec {
  char uid[UID_HEX_MAX];
  uint32_t until;
  char st;
  char name[23];
};
static_assert(sizeof(CardRec) == 48, "CardRec must stay 48 bytes");

struct EventRec {
  char uid[UID_HEX_MAX];
  uint32_t ts;  // Unix seconds UTC, 0 = clock unknown
};

struct CacheMeta {
  uint32_t magic;
  uint32_t syncDay;
  uint32_t count;
  uint32_t flags;
};

struct Settings {
  uint32_t magic;
  uint8_t relayOn;
  uint8_t soundOn;
  uint16_t openMs;
  uint16_t exitMs;
  uint16_t lastRebootPad;
  uint32_t lastRebootYmd;  // the local day the scheduled reboot last ran
};

struct TapLog {
  uint32_t localSecs;
  char tail[5];
  char what[16];
};

struct CheckResult {
  ResultKind kind;
  int httpCode;
  char reason[20];
  bool staff;
  bool fast;
  bool notLogged;
  bool alreadyIn;
};

// ---------------------------------------------------------------------------
// Globals
// ---------------------------------------------------------------------------
MFRC522 rfid(RC522_SS_PIN, RC522_RST_PIN);
RTC_DS1307 rtc;
ESP8266WebServer web(80);

Settings settings = { SETTINGS_MAGIC, 1, 1, RELAY_OPEN_MS, EXIT_OPEN_MS, 0, 0 };

bool rtcOk = false, rtcTimeValid = false;
bool ntpPending = false, ntpEverSynced = false;
volatile bool ntpFreshReply = false;
uint32_t ntpStartMs = 0, lastNtpAttemptMs = 0, lastNtpSyncMs = 0;
bool wifiWasConnected = false;
uint32_t lastWifiAttemptMs = 0;

bool fsOk = false;
uint32_t cardsCached = 0, cacheSyncDay = 0, eventsQueued = 0;
bool cacheSorted = false;
bool syncActive = false, syncEverDone = false, syncDue = true, syncBackoffOn = false;
uint32_t syncBackoffUntilMs = 0, lastSyncOkMs = 0;
uint8_t syncFailStreak = 0;
File syncFile;
char syncAfter[UID_HEX_MAX + 1] = "";
uint32_t syncPages = 0, syncCount = 0;
bool syncSorted = true, syncHavePrev = false;
char syncPrevUid[UID_HEX_MAX];
uint32_t lastUploadAttemptMs = 0, uploadRetryMs = UPLOAD_RETRY_MS;
uint8_t serverFailStreak = 0;
uint32_t serverFailAtMs = 0;

bool testOffline = false;
bool relayActive = false;
uint32_t relayUntilMs = 0;

bool exitDown = false, exitEverFired = false;
uint32_t exitChangeMs = 0, lastExitMs = 0;

char lastUid[21] = "";
uint32_t lastUidMs = 0;
byte rc522Version = 0;
uint32_t lastRc522CheckMs = 0, lastRc522InitMs = 0, rc522Repairs = 0, rc522Refreshes = 0;
char rc522LastRepair[48] = "none";

bool webStarted = false, otaStarted = false, webLockOn = false;
uint8_t webFails = 0;
uint32_t webLockUntilMs = 0, rebootAtMs = 0;
char webToken[17] = "";

TapLog tapLog[TAP_LOG_N];
uint8_t tapLogHead = 0, tapLogCount = 0;

// Buzzer patterns (on/off ms, starting with on), same rhythms as the ESP32 reader.
const uint16_t BEEP_SHORT[]   = { 120 };
const uint16_t BEEP_OFFLINE[] = { 120, 100, 350 };
const uint16_t BEEP_TRIPLE[]  = { 120, 100, 120, 100, 120 };
const uint16_t BEEP_DUES[]    = { 400, 150, 400 };
const uint16_t BEEP_LONG[]    = { 800 };
#define PATTERN_LEN(p) ((uint8_t)(sizeof(p) / sizeof((p)[0])))
const uint16_t *beepPattern = nullptr;
uint8_t beepLen = 0, beepIdx = 0;
uint32_t beepStepMs = 0;

// ---------------------------------------------------------------------------
// Buzzer (optional)
// ---------------------------------------------------------------------------
void buzzerWrite(bool on) {
  if (BUZZER_PIN < 0) return;
  digitalWrite(BUZZER_PIN, (on == (BUZZER_ACTIVE_HIGH != 0)) ? HIGH : LOW);
}

void startBeep(const uint16_t *pattern, uint8_t len) {
  if (BUZZER_PIN < 0 || !settings.soundOn) return;
  beepPattern = pattern;
  beepLen = len;
  beepIdx = 0;
  beepStepMs = millis();
  buzzerWrite(true);
}

void updateBeep() {
  if (beepPattern == nullptr) return;
  if (millis() - beepStepMs < beepPattern[beepIdx]) return;
  beepIdx++;
  beepStepMs = millis();
  if (beepIdx >= beepLen) {
    buzzerWrite(false);
    beepPattern = nullptr;
    return;
  }
  buzzerWrite(beepIdx % 2 == 0);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
bool i2cPresent(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

// ASCII only, one '?' per non-ASCII character, at most maxChars characters.
void copyText(char *dst, size_t dstSize, const char *src, size_t maxChars) {
  size_t n = 0;
  if (dstSize == 0) return;
  if (maxChars > dstSize - 1) maxChars = dstSize - 1;
  for (const char *p = src; p != nullptr && *p != '\0' && n < maxChars; p++) {
    uint8_t c = (uint8_t)*p;
    if (c >= 0x20 && c < 0x7F) dst[n++] = (char)c;
    else if (c >= 0xC0) dst[n++] = '?';
  }
  dst[n] = '\0';
}

void readUidHex(char *out, size_t outSize) {
  size_t pos = 0;
  out[0] = '\0';
  for (byte i = 0; i < rfid.uid.size && pos + 2 < outSize; i++) {
    snprintf(out + pos, outSize - pos, "%02X", rfid.uid.uidByte[i]);
    pos += 2;
  }
}

// ---------------------------------------------------------------------------
// Clock. The RTC (if fitted) holds Nepal local time, like the ESP32 reader.
// Without an RTC the system clock from NTP is used; after a reboot with no
// WiFi there is then no clock until NTP answers.
// ---------------------------------------------------------------------------
bool systemClockValid() {
  return ntpEverSynced && time(nullptr) > 1704067200;  // after 2024-01-01
}

bool clockValid() {
  return (rtcOk && rtcTimeValid) || systemClockValid();
}

// Seconds since 1970 in Nepal local time, 0 if unknown.
uint32_t localSecs() {
  if (rtcOk && rtcTimeValid) return rtc.now().unixtime();
  if (systemClockValid()) return (uint32_t)time(nullptr) + (uint32_t)TZ_OFFSET_SEC;
  return 0;
}

uint32_t nowUtc() {
  uint32_t l = localSecs();
  return l ? l - (uint32_t)TZ_OFFSET_SEC : 0;
}

uint32_t todayYmd() {
  uint32_t l = localSecs();
  if (!l) return 0;
  DateTime t(l);
  return (uint32_t)t.year() * 10000UL + (uint32_t)t.month() * 100UL + (uint32_t)t.day();
}

void formatClock(char *out, size_t outSize) {
  uint32_t l = localSecs();
  if (!l) { snprintf(out, outSize, "clock not set"); return; }
  DateTime t(l);
  snprintf(out, outSize, "%04d-%02d-%02d %02d:%02d:%02d%s", t.year(), t.month(), t.day(),
           t.hour(), t.minute(), t.second(), (rtcOk && rtcTimeValid) ? "" : " (ntp)");
}

// Days since 1970-01-01 for YYYYMMDD (Howard Hinnant).
long ymdToDays(uint32_t ymd) {
  long y = (long)(ymd / 10000UL);
  long m = (long)((ymd / 100UL) % 100UL);
  long d = (long)(ymd % 100UL);
  y -= m <= 2;
  long era = (y >= 0 ? y : y - 399) / 400;
  long yoe = y - era * 400;
  long doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  long doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + doe - 719468;
}

void onTimeSet(bool fromSntp) {
  if (fromSntp) ntpFreshReply = true;
}

void startNtp() {
  Serial.println("[ntp] requesting time");
  ntpFreshReply = false;
  configTime(TZ_POSIX, "pool.ntp.org", "time.google.com");
  ntpPending = true;
  ntpStartMs = millis();
  lastNtpAttemptMs = ntpStartMs;
}

void updateNtp() {
  uint32_t now = millis();
  if (ntpPending) {
    if (ntpFreshReply && time(nullptr) > 1704067200) {
      ntpPending = false;
      ntpEverSynced = true;
      lastNtpSyncMs = now;
      time_t sys = time(nullptr);
      struct tm local;
      localtime_r(&sys, &local);  // TZ_POSIX applied: Nepal local time
      if (rtcOk) {
        rtc.adjust(DateTime(local.tm_year + 1900, local.tm_mon + 1, local.tm_mday,
                            local.tm_hour, local.tm_min, local.tm_sec));
        rtcTimeValid = true;
      }
      Serial.printf("[ntp] synced %04d-%02d-%02d %02d:%02d:%02d (UTC+5:45)%s\n",
                    local.tm_year + 1900, local.tm_mon + 1, local.tm_mday,
                    local.tm_hour, local.tm_min, local.tm_sec, rtcOk ? ", RTC set" : "");
    } else if (now - ntpStartMs > NTP_WAIT_MS) {
      ntpPending = false;
      if (ntpEverSynced) lastNtpSyncMs = now;
      Serial.println("[ntp] no fresh reply");
    }
    return;
  }
  if (WiFi.status() != WL_CONNECTED) return;
  if (!ntpEverSynced && now - lastNtpAttemptMs > NTP_RETRY_MS) startNtp();
  else if (ntpEverSynced && now - lastNtpSyncMs > NTP_RESYNC_MS) startNtp();
}

// ---------------------------------------------------------------------------
// WiFi
// ---------------------------------------------------------------------------
void connectWifi() {
  Serial.printf("[wifi] connecting to %s\n", WIFI_SSID);
  WiFi.persistent(false);
  WiFi.mode(WIFI_STA);
  WiFi.hostname(HOSTNAME);
  WiFi.setSleepMode(WIFI_NONE_SLEEP);  // no modem sleep: faster replies, steadier link
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  lastWifiAttemptMs = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - lastWifiAttemptMs < WIFI_BOOT_WAIT_MS) {
    delay(250);  // boot only
  }
  if (WiFi.status() == WL_CONNECTED) {
    Serial.printf("[wifi] connected, IP %s, RSSI %d dBm\n",
                  WiFi.localIP().toString().c_str(), (int)WiFi.RSSI());
  } else {
    Serial.println("[wifi] not connected yet; retrying in the background");
  }
}

void maintainWifi() {
  if (WiFi.status() == WL_CONNECTED) {
    if (!wifiWasConnected) {
      wifiWasConnected = true;
      Serial.printf("[wifi] up, IP %s, RSSI %d dBm\n",
                    WiFi.localIP().toString().c_str(), (int)WiFi.RSSI());
      if (!ntpEverSynced && !ntpPending) startNtp();
    }
    return;
  }
  if (wifiWasConnected) {
    wifiWasConnected = false;
    Serial.println("[wifi] lost connection");
  }
  if (millis() - lastWifiAttemptMs > WIFI_RETRY_MS) {
    lastWifiAttemptMs = millis();
    Serial.println("[wifi] reconnecting");
    WiFi.disconnect();
    WiFi.begin(WIFI_SSID, WIFI_PASS);
  }
}

// ---------------------------------------------------------------------------
// HTTPS. No certificate check, same as the ESP32 reader (README "Security").
// One TLS session at a time: each call builds its own client and frees it.
// ---------------------------------------------------------------------------
void prepClient(BearSSL::WiFiClientSecure &client, uint32_t timeoutMs) {
  client.setInsecure();
  client.setBufferSizes(16384, 1024);  // Supabase does not negotiate smaller TLS records
  client.setTimeout(timeoutMs);
}

bool serverRecentlyDown() {
  return serverFailStreak > 0 && millis() - serverFailAtMs < SERVER_DOWN_WINDOW_MS;
}
void noteServerFail() {
  if (serverFailStreak < 255) serverFailStreak++;
  serverFailAtMs = millis();
}
void noteServerOk() { serverFailStreak = 0; }

void postCheck(const char *uid, CheckResult &r) {
  memset(&r, 0, sizeof(r));
  r.kind = RES_OFFLINE;
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[http] skipped: no WiFi");
    return;
  }
  StaticJsonDocument<192> req;
  req["uid"] = uid;
  if (clockValid()) req["ts"] = nowUtc();
  req["fw"] = FW_VERSION;
  String body;
  serializeJson(req, body);

  uint32_t timeoutMs = serverRecentlyDown() ? HTTP_TIMEOUT_DOWN_MS : HTTP_TIMEOUT_MS;
  BearSSL::WiFiClientSecure client;
  prepClient(client, timeoutMs);
  HTTPClient http;
  http.setTimeout((uint16_t)timeoutMs);
  if (!http.begin(client, RFID_ENDPOINT)) {
    Serial.println("[http] begin() failed (bad RFID_ENDPOINT?)");
    return;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-device-key", DEVICE_KEY);  // never logged

  uint32_t t0 = millis();
  int code = http.POST(body);
  r.httpCode = code;
  String resp = (code > 0) ? http.getString() : String();
  http.end();
  Serial.printf("[http] POST %s -> %d in %lu ms\n", body.c_str(), code,
                (unsigned long)(millis() - t0));
  if (code <= 0) {
    Serial.printf("[http] error: %s\n", HTTPClient::errorToString(code).c_str());
    return;
  }
  Serial.printf("[http] body: %s\n", resp.c_str());
  if (code == 401) { r.kind = RES_KEY_BAD; return; }
  if (code == 403) { r.kind = RES_DISABLED; return; }
  if (code != 200) return;

  DynamicJsonDocument doc(1024);
  if (deserializeJson(doc, resp)) return;
  const char *decision = doc["decision"] | "";
  if (strcmp(decision, "allow") == 0) r.kind = RES_ALLOW;
  else if (strcmp(decision, "deny") == 0) r.kind = RES_DENY;
  else return;
  copyText(r.reason, sizeof(r.reason), doc["reason"] | "", sizeof(r.reason) - 1);
  r.alreadyIn = doc["already_checked_in_today"] | false;
  r.staff = strcmp(doc["kind"] | "", "staff") == 0;
}

// ---------------------------------------------------------------------------
// Card list cache, tap queue, sync, upload (ported from rfid-check-in 1.4.2)
// ---------------------------------------------------------------------------
uint32_t syncIntervalMs() {
  if (cardsCached <= SYNC_SMALL_MAX) return SYNC_INTERVAL_SMALL_MS;
  if (cardsCached <= SYNC_MID_MAX) return SYNC_INTERVAL_MID_MS;
  return SYNC_INTERVAL_LARGE_MS;
}

bool cacheTrustedForFastPath(uint32_t today) {
  if (cacheSyncDay == 0 || today == 0) return false;
  long age = ymdToDays(today) - ymdToDays(cacheSyncDay);
  return age >= 0 && age <= (long)CACHE_TRUST_DAYS;
}

void loadMeta() {
  cardsCached = 0;
  cacheSorted = false;
  cacheSyncDay = 0;
  if (!fsOk) return;
  File f = LittleFS.open(META_FILE, "r");
  if (!f) return;
  CacheMeta m;
  if (f.read((uint8_t *)&m, sizeof(m)) == sizeof(m) && m.magic == META_MAGIC) {
    cardsCached = m.count;
    cacheSyncDay = m.syncDay;
    cacheSorted = (m.flags & META_FLAG_SORTED) != 0;
  }
  f.close();
}

void saveMeta(uint32_t syncDay, uint32_t count, bool sorted) {
  File f = LittleFS.open(META_FILE, "w");
  if (!f) return;
  CacheMeta m = { META_MAGIC, syncDay, count, sorted ? META_FLAG_SORTED : 0UL };
  f.write((const uint8_t *)&m, sizeof(m));
  f.close();
  cardsCached = count;
  cacheSorted = sorted;
  cacheSyncDay = syncDay;
}

uint32_t countEvents() {
  if (!fsOk) return 0;
  File f = LittleFS.open(EVENTS_FILE, "r");
  if (!f) return 0;
  uint32_t n = (uint32_t)(f.size() / sizeof(EventRec));
  f.close();
  return n;
}

CacheVerdict cacheLookup(const char *uid, uint32_t &until, long &days) {
  until = 0;
  days = 0;
  if (!fsOk || cacheSyncDay == 0) return CV_NO_CACHE;
  File f = LittleFS.open(CARDS_FILE, "r");
  if (!f) return CV_NO_CACHE;
  uint32_t today = todayYmd();
  if (today == 0) today = cacheSyncDay;  // no clock: judge against the last sync day

  char want[UID_HEX_MAX];
  memset(want, 0, sizeof(want));
  strncpy(want, uid, UID_HEX_MAX);

  size_t total = f.size() / sizeof(CardRec);
  CardRec rec;
  bool hit = false;
  bool binary = cacheSorted;
  if (binary) {
    size_t lo = 0, hi = total;
    bool ioOk = true;
    while (lo < hi) {
      size_t mid = lo + (hi - lo) / 2;
      if (!f.seek((uint32_t)(mid * sizeof(CardRec))) ||
          f.read((uint8_t *)&rec, sizeof(rec)) != sizeof(rec)) {
        ioOk = false;
        break;
      }
      int c = memcmp(rec.uid, want, UID_HEX_MAX);
      if (c == 0) { hit = true; break; }
      if (c < 0) lo = mid + 1; else hi = mid;
    }
    if (!ioOk) binary = false;
  }
  if (!binary) {
    f.seek(0);
    CardRec buf[8];
    for (;;) {
      size_t n = f.read((uint8_t *)buf, sizeof(buf)) / sizeof(CardRec);
      if (n == 0) break;
      for (size_t i = 0; i < n && !hit; i++) {
        if (memcmp(buf[i].uid, want, UID_HEX_MAX) == 0) { rec = buf[i]; hit = true; }
      }
      if (hit) break;
    }
  }
  f.close();
  if (!hit) return CV_UNKNOWN;
  switch (rec.st) {
    case 'A':
      until = rec.until;
      days = ymdToDays(until) - ymdToDays(today);
      return days >= 0 ? CV_ALLOW : CV_EXPIRED;
    case 'D': return CV_DUES;
    case 'F': return CV_FROZEN;
    case 'U': return CV_UPCOMING;
    case 'N': return CV_NONE;
    case 'L': return CV_LEFT;
    case 'S': return CV_STAFF;
    default:  until = rec.until; return CV_EXPIRED;  // 'E' and anything unforeseen
  }
}

// One queued tap per member card per day; staff only dedupe a repeat within 60 s.
bool enqueueEvent(const char *uid, bool staff) {
  if (!fsOk) return false;
  EventRec e;
  memset(&e, 0, sizeof(e));
  strncpy(e.uid, uid, UID_HEX_MAX);
  e.ts = clockValid() ? nowUtc() : 0;

  uint32_t n = 0;
  File f = LittleFS.open(EVENTS_FILE, "r");
  if (f) {
    n = (uint32_t)(f.size() / sizeof(EventRec));
    if (e.ts != 0) {
      uint32_t day = (e.ts + (uint32_t)TZ_OFFSET_SEC) / 86400UL;
      EventRec buf[8];
      for (;;) {
        size_t got = f.read((uint8_t *)buf, sizeof(buf)) / sizeof(EventRec);
        if (got == 0) break;
        for (size_t i = 0; i < got; i++) {
          if (buf[i].ts == 0 || memcmp(buf[i].uid, e.uid, UID_HEX_MAX) != 0) continue;
          bool repeat = staff
              ? (e.ts >= buf[i].ts && e.ts - buf[i].ts < STAFF_REPEAT_SEC)
              : ((buf[i].ts + (uint32_t)TZ_OFFSET_SEC) / 86400UL == day);
          if (repeat) { f.close(); return true; }
        }
      }
    }
    f.close();
  }
  if (n >= EVENTS_MAX) {
    Serial.println("[queue] full: tap not queued");
    return false;
  }
  File a = LittleFS.open(EVENTS_FILE, "a");
  if (!a) return false;
  bool ok = a.write((const uint8_t *)&e, sizeof(e)) == sizeof(e);
  a.close();
  if (!ok) return false;
  eventsQueued = n + 1;
  Serial.printf("[queue] %lu tap(s) waiting to upload\n", (unsigned long)eventsQueued);
  return true;
}

void invalidateCache(const char *why) {
  Serial.printf("[cache] invalidated: %s\n", why);
  if (fsOk) {
    LittleFS.remove(CARDS_FILE);
    LittleFS.remove(META_FILE);
  }
  cardsCached = 0;
  cacheSorted = false;
  cacheSyncDay = 0;
  syncEverDone = false;
}

// Server did not answer: decide from the cached list.
void applyOfflineFallback(const char *uid, CheckResult &r) {
  uint32_t until = 0;
  long days = 0;
  CacheVerdict v = cacheLookup(uid, until, days);
  if (v == CV_NO_CACHE) return;  // never synced: stays RES_OFFLINE, door shut
  const char *reason = "expired";
  switch (v) {
    case CV_ALLOW:
      r.kind = RES_OFFLINE_ALLOW;
      r.notLogged = !enqueueEvent(uid, false);
      return;
    case CV_STAFF:
      r.kind = RES_OFFLINE_ALLOW;
      r.staff = true;
      r.notLogged = !clockValid() || !enqueueEvent(uid, true);
      return;
    case CV_FROZEN:   reason = "frozen"; break;
    case CV_UPCOMING: reason = "upcoming"; break;
    case CV_NONE:     reason = "none"; break;
    case CV_LEFT:     reason = "left"; break;
    case CV_DUES:     reason = "dues"; break;
    case CV_UNKNOWN:  reason = "unknown_card"; break;
    default:          break;
  }
  r.kind = RES_DENY;
  copyText(r.reason, sizeof(r.reason), reason, sizeof(r.reason) - 1);
}

// Cache-first: a clean allow from a list synced within CACHE_TRUST_DAYS, with a
// valid clock, opens at once; the tap is queued and uploaded in the background.
bool tryFastAllow(const char *uid, CheckResult &r) {
  if (!fsOk || !clockValid()) return false;
  if (!cacheTrustedForFastPath(todayYmd())) return false;
  uint32_t until = 0;
  long days = 0;
  CacheVerdict v = cacheLookup(uid, until, days);
  if (v != CV_ALLOW && v != CV_STAFF) return false;
  bool staff = (v == CV_STAFF);
  if (!enqueueEvent(uid, staff)) return false;  // queue full: let the server record it
  memset(&r, 0, sizeof(r));
  r.kind = RES_OFFLINE_ALLOW;
  r.fast = true;
  r.staff = staff;
  return true;
}

void abortSyncFor(const char *why, uint32_t retryMs) {
  Serial.printf("[sync] aborted: %s\n", why);
  if (syncFile) syncFile.close();
  LittleFS.remove(CARDS_TMP_FILE);
  syncActive = false;
  syncBackoffOn = true;
  syncBackoffUntilMs = millis() + retryMs;
  syncDue = true;
}

void abortSync(const char *why) {
  if (syncFailStreak < 255) syncFailStreak++;
  uint32_t wait = SYNC_RETRY_MS;
  for (uint8_t i = 1; i < syncFailStreak && wait < SYNC_RETRY_MAX_MS; i++) wait *= 2;
  if (wait > SYNC_RETRY_MAX_MS) wait = SYNC_RETRY_MAX_MS;
  abortSyncFor(why, wait);
}

// One page of the list per call; the new list replaces the old one only after
// the last page arrived intact. Returns true if it used the network.
bool syncStep() {
  if (!fsOk || WiFi.status() != WL_CONNECTED || serverRecentlyDown()) return false;
  uint32_t now = millis();
  if (!syncActive) {
    if (syncEverDone && now - lastSyncOkMs >= syncIntervalMs()) syncDue = true;
    if (syncBackoffOn) {
      if ((int32_t)(now - syncBackoffUntilMs) < 0) return false;
      syncBackoffOn = false;
    }
    if (!syncDue) return false;
    LittleFS.remove(CARDS_TMP_FILE);
    syncFile = LittleFS.open(CARDS_TMP_FILE, "w");
    if (!syncFile) { abortSync("cannot open temp file"); return false; }
    syncAfter[0] = '\0';
    syncPages = 0;
    syncCount = 0;
    syncSorted = true;
    syncHavePrev = false;
    syncActive = true;
    Serial.println("[sync] starting");
  }

  String url = String(RFID_SYNC_ENDPOINT) + "?limit=" + String(SYNC_PAGE_LIMIT);
  if (syncAfter[0] != '\0') url += String("&after=") + syncAfter;

  BearSSL::WiFiClientSecure client;
  prepClient(client, SYNC_TIMEOUT_MS);
  HTTPClient http;
  http.setTimeout((uint16_t)SYNC_TIMEOUT_MS);
  if (!http.begin(client, url)) { abortSync("begin() failed"); return true; }
  http.addHeader("x-device-key", DEVICE_KEY);
  uint32_t t0 = millis();
  int code = http.GET();
  if (code != 200) {
    http.end();
    char why[32];
    snprintf(why, sizeof(why), "HTTP %d", code);
    if (code == 401 || code == 403) {
      invalidateCache(why);
      abortSyncFor(why, SYNC_RETRY_BADKEY_MS);
    } else {
      noteServerFail();
      abortSync(why);
    }
    return true;
  }
  noteServerOk();
  String body = http.getString();
  http.end();
  Serial.printf("[sync] page %lu: %u bytes in %lu ms, heap %lu\n", (unsigned long)(syncPages + 1),
                body.length(), (unsigned long)(millis() - t0), (unsigned long)ESP.getFreeHeap());

  bool writeFailed = false, sawEnd = false, sawMore = false;
  uint32_t orgToday = 0;
  char moreUid[UID_HEX_MAX + 1] = "";
  const char *p = body.c_str();
  while (*p) {
    const char *eol = strchr(p, '\n');
    size_t len = eol ? (size_t)(eol - p) : strlen(p);
    char line[64];
    size_t take = len < sizeof(line) - 1 ? len : sizeof(line) - 1;
    memcpy(line, p, take);
    line[take] = '\0';
    while (take > 0 && (line[take - 1] == '\r' || line[take - 1] == ' ')) line[--take] = '\0';
    p += len + (eol ? 1 : 0);
    if (take == 0) continue;

    if (line[0] == '#') {
      if (strncmp(line, "#END,", 5) == 0) {
        sawEnd = true;
        orgToday = (uint32_t)strtoul(line + 5, nullptr, 10);
      } else if (strncmp(line, "#MORE,", 6) == 0) {
        char *comma = strchr(line + 6, ',');
        if (comma && comma - (line + 6) <= UID_HEX_MAX) {
          sawMore = true;
          memcpy(moreUid, line + 6, (size_t)(comma - (line + 6)));
          moreUid[comma - (line + 6)] = '\0';
          orgToday = (uint32_t)strtoul(comma + 1, nullptr, 10);
        }
      }
      continue;
    }
    char *comma = strchr(line, ',');
    if (!comma) continue;
    size_t uidLen = (size_t)(comma - line);
    if (uidLen < 8 || uidLen > UID_HEX_MAX) continue;
    char *comma2 = strchr(comma + 1, ',');
    if (!comma2 || comma2[1] == '\0') continue;
    CardRec rec;
    memset(&rec, 0, sizeof(rec));
    memcpy(rec.uid, line, uidLen);
    rec.until = (uint32_t)strtoul(comma + 1, nullptr, 10);
    rec.st = comma2[1];
    char *comma3 = strchr(comma2 + 1, ',');
    if (comma3) copyText(rec.name, sizeof(rec.name), comma3 + 1, NAME_MAX_CHARS);
    if (rec.st == 'A' && rec.until < 20240101UL) continue;
    if (syncHavePrev && memcmp(syncPrevUid, rec.uid, UID_HEX_MAX) >= 0) syncSorted = false;
    memcpy(syncPrevUid, rec.uid, UID_HEX_MAX);
    syncHavePrev = true;
    if (syncFile.write((const uint8_t *)&rec, sizeof(rec)) != sizeof(rec)) writeFailed = true;
    syncCount++;
  }
  if (writeFailed) { abortSync("flash write failed"); return true; }

  if (sawMore && moreUid[0] != '\0' && strcmp(moreUid, syncAfter) != 0) {
    strncpy(syncAfter, moreUid, UID_HEX_MAX);
    syncAfter[UID_HEX_MAX] = '\0';
    syncPages++;
    return true;  // next page on the next idle pass
  }
  if (!sawEnd || orgToday < 20240101UL) { abortSync("response not terminated"); return true; }

  syncFile.close();
  File chk = LittleFS.open(CARDS_TMP_FILE, "r");
  bool intact = chk && chk.size() == (size_t)syncCount * sizeof(CardRec);
  if (chk) chk.close();
  if (!intact) { abortSync("temp list incomplete"); return true; }
  // LittleFS on ESP8266 will not rename over an existing file.
  LittleFS.remove(CARDS_FILE);
  if (!LittleFS.rename(CARDS_TMP_FILE, CARDS_FILE)) { abortSync("rename failed"); return true; }
  saveMeta(orgToday, syncCount, syncSorted);
  if (!syncSorted) Serial.println("[sync] WARNING: list not sorted, linear lookups");
  syncActive = false;
  syncEverDone = true;
  syncDue = false;
  syncFailStreak = 0;
  lastSyncOkMs = millis();
  Serial.printf("[sync] done: %lu cards in %lu page(s), org day %lu\n", (unsigned long)syncCount,
                (unsigned long)(syncPages + 1), (unsigned long)orgToday);
  return true;
}

// Upload queued taps, one batch per call; records leave the queue only after a 200.
bool uploadStep() {
  if (!fsOk || eventsQueued == 0 || WiFi.status() != WL_CONNECTED || serverRecentlyDown()) return false;
  uint32_t now = millis();
  if (lastUploadAttemptMs != 0 && now - lastUploadAttemptMs < uploadRetryMs) return false;
  lastUploadAttemptMs = now;

  File f = LittleFS.open(EVENTS_FILE, "r");
  if (!f) { eventsQueued = 0; return false; }
  uint32_t total = (uint32_t)(f.size() / sizeof(EventRec));
  if (total == 0) { f.close(); LittleFS.remove(EVENTS_FILE); eventsQueued = 0; return false; }
  uint32_t take = total < UPLOAD_BATCH ? total : UPLOAD_BATCH;

  String body;
  body.reserve(take * 44 + 16);
  body = "{\"events\":[";
  for (uint32_t i = 0; i < take; i++) {
    EventRec e;
    if (f.read((uint8_t *)&e, sizeof(e)) != sizeof(e)) { take = i; break; }
    char uid[UID_HEX_MAX + 1];
    memcpy(uid, e.uid, UID_HEX_MAX);
    uid[UID_HEX_MAX] = '\0';
    if (i > 0) body += ',';
    body += "{\"uid\":\"";
    body += uid;
    body += '"';
    if (e.ts != 0) { body += ",\"ts\":"; body += String(e.ts); }
    body += '}';
  }
  body += "]}";
  if (take == 0) { f.close(); return false; }

  BearSSL::WiFiClientSecure client;
  prepClient(client, BG_TIMEOUT_MS);
  HTTPClient http;
  http.setTimeout((uint16_t)BG_TIMEOUT_MS);
  if (!http.begin(client, RFID_SYNC_ENDPOINT)) { f.close(); return true; }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-device-key", DEVICE_KEY);
  int code = http.POST(body);
  String resp = (code > 0) ? http.getString() : String();
  http.end();
  Serial.printf("[upload] %lu tap(s) -> HTTP %d %s\n", (unsigned long)take, code, resp.c_str());

  if (code == 401 || code == 403) {
    f.close();
    uploadRetryMs = UPLOAD_RETRY_BADKEY_MS;
    invalidateCache("upload refused");
    return true;
  }
  if (code != 200) {
    f.close();
    noteServerFail();
    uploadRetryMs = UPLOAD_RETRY_MS;
    return true;
  }
  noteServerOk();
  uploadRetryMs = UPLOAD_RETRY_MS;

  uint32_t remaining = total - take;
  if (remaining == 0) {
    f.close();
    LittleFS.remove(EVENTS_FILE);
  } else {
    File out = LittleFS.open(EVENTS_TMP_FILE, "w");
    if (!out) { f.close(); return true; }  // stays queued; the server dedupes
    EventRec buf[8];
    for (;;) {
      size_t got = f.read((uint8_t *)buf, sizeof(buf)) / sizeof(EventRec);
      if (got == 0) break;
      out.write((const uint8_t *)buf, got * sizeof(EventRec));
    }
    out.close();
    f.close();
    LittleFS.remove(EVENTS_FILE);
    LittleFS.rename(EVENTS_TMP_FILE, EVENTS_FILE);
    lastUploadAttemptMs = 0;
  }
  eventsQueued = remaining;
  return true;
}

// ---------------------------------------------------------------------------
// Relay + exit button
// ---------------------------------------------------------------------------
void relayWrite(bool energised) {
  digitalWrite(RELAY_PIN, (energised == (RELAY_ACTIVE_HIGH != 0)) ? HIGH : LOW);
}

void relayOpen(uint16_t ms) {
  relayWrite(true);
  relayActive = true;
  relayUntilMs = millis() + ms;
  Serial.printf("[relay] open for %u ms\n", (unsigned)ms);
}

void updateRelay() {
  if (relayActive && (int32_t)(millis() - relayUntilMs) >= 0) {
    relayWrite(false);
    relayActive = false;
    Serial.println("[relay] closed");
  }
}

// GPIO16 has only a pull-down: the button goes to 3V3 and reads HIGH when pressed.
// Any other pin uses the internal pull-up with the button to GND.
bool exitPressedRaw() {
  if (EXIT_BTN_PIN < 0) return false;
  int v = digitalRead(EXIT_BTN_PIN);
  return EXIT_BTN_PIN == 16 ? v == HIGH : v == LOW;
}

void logLine(const char *tail, const char *what) {
  TapLog &t = tapLog[tapLogHead];
  t.localSecs = localSecs();
  copyText(t.tail, sizeof(t.tail), tail, sizeof(t.tail) - 1);
  copyText(t.what, sizeof(t.what), what, sizeof(t.what) - 1);
  tapLogHead = (tapLogHead + 1) % TAP_LOG_N;
  if (tapLogCount < TAP_LOG_N) tapLogCount++;
}

void pollExitButton() {
  if (EXIT_BTN_PIN < 0) return;
  uint32_t now = millis();
  bool down = exitPressedRaw();
  if (down == exitDown || now - exitChangeMs <= BTN_DEBOUNCE_MS) return;
  exitChangeMs = now;
  exitDown = down;
  if (!down) return;
  if (exitEverFired && now - lastExitMs < EXIT_LOCKOUT_MS) return;
  lastExitMs = now;
  exitEverFired = true;
  if (!settings.relayOn) {
    Serial.println("[exit] pressed, Relay is OFF: ignored");
    return;
  }
  relayOpen(settings.exitMs);
  logLine("EXIT", "EXIT SWITCH");
  startBeep(BEEP_SHORT, PATTERN_LEN(BEEP_SHORT));
  Serial.println("[exit] pressed");
}

// ---------------------------------------------------------------------------
// Card tap
// ---------------------------------------------------------------------------
void logTap(const char *uid, const CheckResult &r) {
  size_t n = strlen(uid);
  const char *tail = uid + (n > 4 ? n - 4 : 0);
  char what[16];
  switch (r.kind) {
    case RES_ALLOW:         snprintf(what, sizeof(what), "%s", r.staff ? "STAFF" : (r.alreadyIn ? "ALREADY IN" : "ALLOW")); break;
    case RES_OFFLINE_ALLOW: snprintf(what, sizeof(what), "%s", r.fast ? (r.staff ? "CACHE STAFF" : "CACHE ALLOW") : (r.notLogged ? "NOT LOGGED" : "OFFLINE ALLOW")); break;
    case RES_DENY:          snprintf(what, sizeof(what), "DENY %.9s", r.reason); break;
    case RES_KEY_BAD:       snprintf(what, sizeof(what), "KEY UNKNOWN"); break;
    case RES_DISABLED:      snprintf(what, sizeof(what), "DISABLED"); break;
    default:                snprintf(what, sizeof(what), "NO REPLY"); break;
  }
  logLine(tail, what);
  Serial.printf("[tap] %s -> %s\n", uid, what);
}

void beepForResult(const CheckResult &r) {
  switch (r.kind) {
    case RES_ALLOW:         startBeep(BEEP_SHORT, PATTERN_LEN(BEEP_SHORT)); break;
    case RES_OFFLINE_ALLOW:
      if (r.fast) startBeep(BEEP_SHORT, PATTERN_LEN(BEEP_SHORT));
      else startBeep(BEEP_OFFLINE, PATTERN_LEN(BEEP_OFFLINE));
      break;
    case RES_DENY:
      if (strcmp(r.reason, "unknown_card") == 0) startBeep(BEEP_TRIPLE, PATTERN_LEN(BEEP_TRIPLE));
      else if (strcmp(r.reason, "dues") == 0) startBeep(BEEP_DUES, PATTERN_LEN(BEEP_DUES));
      else startBeep(BEEP_LONG, PATTERN_LEN(BEEP_LONG));
      break;
    default: startBeep(BEEP_LONG, PATTERN_LEN(BEEP_LONG)); break;
  }
}

void handleCard() {
  if (!rfid.PICC_IsNewCardPresent()) return;
  if (!rfid.PICC_ReadCardSerial()) return;
  char uid[21];
  readUidHex(uid, sizeof(uid));
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();

  uint32_t now = millis();
  // A card left on the reader is woken again by an RC522 re-init: same tap.
  if (strcmp(uid, lastUid) == 0 && now - lastRc522InitMs < 1500UL &&
      (int32_t)(lastRc522InitMs - lastUidMs) > 0) {
    lastUidMs = now;
    return;
  }
  if (strcmp(uid, lastUid) == 0 && now - lastUidMs < SAME_UID_MS) {
    lastUidMs = now;
    return;
  }
  strncpy(lastUid, uid, sizeof(lastUid) - 1);
  lastUid[sizeof(lastUid) - 1] = '\0';
  Serial.printf("[card] UID %s\n", uid);

  CheckResult r;
  if (testOffline) {
    memset(&r, 0, sizeof(r));
    r.kind = RES_OFFLINE;
  } else if (tryFastAllow(uid, r)) {
    Serial.println("[tap] cache-first allow, no server round trip");
  } else {
    postCheck(uid, r);
  }
  if (r.fast) {
    // decided from the cache
  } else if (r.kind == RES_OFFLINE) {
    if (!testOffline && WiFi.status() == WL_CONNECTED) noteServerFail();
    applyOfflineFallback(uid, r);
  } else {
    noteServerOk();
    if (r.kind == RES_KEY_BAD || r.kind == RES_DISABLED) invalidateCache("reader refused by server");
  }
  lastUidMs = millis();
  if ((r.kind == RES_ALLOW || r.kind == RES_OFFLINE_ALLOW) && settings.relayOn) {
    relayOpen(settings.openMs);
  }
  beepForResult(r);
  logTap(uid, r);
}

// ---------------------------------------------------------------------------
// RC522 health (port of rfid-check-in 1.4.1)
// ---------------------------------------------------------------------------
void rc522Init() {
  rfid.PCD_Init();
  rfid.PCD_SetAntennaGain(MFRC522::RxGain_max);
  rfid.PCD_AntennaOn();
  rc522Version = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  lastRc522InitMs = millis();
}

void checkRc522() {
  uint32_t now = millis();
  if (now - lastRc522CheckMs < RC522_CHECK_MS) return;
  lastRc522CheckMs = now;
  byte v = rfid.PCD_ReadRegister(MFRC522::VersionReg);
  byte tx = rfid.PCD_ReadRegister(MFRC522::TxControlReg) & 0x03;
  byte gain = rfid.PCD_GetAntennaGain();
  const char *why = nullptr;
  if (v == 0x00 || v == 0xFF) why = "not answering";
  else if (tx != 0x03) why = "antenna was off";
  else if (gain != MFRC522::RxGain_max) why = "registers had reset";
  if (why) {
    Serial.printf("[rc522] %s (ver 0x%02X tx 0x%02X gain 0x%02X), re-initialising\n", why, v, tx, gain);
    rc522Init();
    rc522Repairs++;
    char clock[32];
    formatClock(clock, sizeof(clock));
    snprintf(rc522LastRepair, sizeof(rc522LastRepair), "%s at %.19s", why, clock);
    return;
  }
  if (now - lastRc522InitMs >= RC522_REFRESH_MS && now - lastUidMs >= RC522_QUIET_MS) {
    rc522Init();
    rc522Refreshes++;
  }
}

// ---------------------------------------------------------------------------
// Settings + reboot
// ---------------------------------------------------------------------------
void loadSettings() {
  if (!fsOk) return;
  File f = LittleFS.open(SETTINGS_FILE, "r");
  if (!f) return;
  Settings s;
  if (f.read((uint8_t *)&s, sizeof(s)) == sizeof(s) && s.magic == SETTINGS_MAGIC &&
      s.openMs >= 1000 && s.openMs <= 10000 && s.exitMs >= 3000 && s.exitMs <= 10000) {
    settings = s;
  }
  f.close();
}

void saveSettings() {
  if (!fsOk) return;
  File f = LittleFS.open(SETTINGS_FILE, "w");
  if (!f) return;
  f.write((const uint8_t *)&settings, sizeof(settings));
  f.close();
}

void rebootNow(const char *why) {
  Serial.printf("[reboot] %s\n", why);
  relayWrite(false);
  delay(200);
  ESP.restart();
}

// Daily at REBOOT_HOUR, once a day, only when idle and with a valid clock.
void checkScheduledReboot() {
  uint32_t now = millis();
  if (!clockValid() || now < REBOOT_MIN_UPTIME_MS || relayActive) return;
  if (lastUidMs != 0 && now - lastUidMs < REBOOT_QUIET_MS) return;
  static uint32_t lastLookMs = 0;
  if (now - lastLookMs < 20000UL) return;
  lastLookMs = now;
  DateTime t(localSecs());
  if (t.hour() != REBOOT_HOUR) return;
  uint32_t ymd = todayYmd();
  if (settings.lastRebootYmd == ymd) return;
  settings.lastRebootYmd = ymd;
  saveSettings();
  rebootNow("daily schedule");
}

// ---------------------------------------------------------------------------
// Web page (plain HTTP on the LAN; password + per-page token). Cannot open the door.
// ---------------------------------------------------------------------------
void newWebToken() {
  snprintf(webToken, sizeof(webToken), "%08lx%08lx", (unsigned long)RANDOM_REG32,
           (unsigned long)RANDOM_REG32);
}

bool webAuthOk() {
  uint32_t now = millis();
  if (webLockOn) {
    if ((int32_t)(now - webLockUntilMs) < 0) {
      web.send(429, "text/plain", "Too many wrong passwords. Wait a minute.");
      return false;
    }
    webLockOn = false;
  }
  if (!web.authenticate(WEB_USER, WEB_PASSWORD)) {
    if (web.hasHeader("Authorization") && ++webFails >= WEB_MAX_FAILS) {
      webFails = 0;
      webLockOn = true;
      webLockUntilMs = now + WEB_LOCKOUT_MS;
      Serial.println("[web] too many wrong passwords: locked for 60 s");
    }
    web.requestAuthentication(BASIC_AUTH, "Door lock");
    return false;
  }
  webFails = 0;
  return true;
}

String fmtYmd(uint32_t ymd) {
  if (ymd == 0) return String("never");
  char b[12];
  snprintf(b, sizeof(b), "%04lu-%02lu-%02lu", (unsigned long)(ymd / 10000UL),
           (unsigned long)((ymd / 100UL) % 100UL), (unsigned long)(ymd % 100UL));
  return String(b);
}

String fmtLocalTime(uint32_t l) {
  if (l == 0) return String("--:--:--");
  uint32_t d = l % 86400UL;
  char b[12];
  snprintf(b, sizeof(b), "%02lu:%02lu:%02lu", (unsigned long)(d / 3600UL),
           (unsigned long)((d / 60UL) % 60UL), (unsigned long)(d % 60UL));
  return String(b);
}

void htmlChoiceRow(String &h, const char *label, const char *arg, const uint16_t *choices,
                   uint8_t n, uint16_t cur, const char *unit) {
  h += "<div class=row><div>"; h += label; h += "</div><form method=post action=/set><input type=hidden name=t value=";
  h += webToken; h += ">";
  for (uint8_t i = 0; i < n; i++) {
    h += "<button name="; h += arg; h += " value="; h += String((unsigned)choices[i]);
    if (choices[i] == cur) h += " class=on";
    h += ">"; h += String((unsigned)(choices[i] / 1000)); h += unit; h += "</button> ";
  }
  h += "</form></div>";
}

void webRoot() {
  if (!webAuthOk()) return;
  newWebToken();
  char clock[32];
  formatClock(clock, sizeof(clock));
  String h;
  h.reserve(4200);
  h += F("<!doctype html><html><head><meta charset=utf-8>"
         "<meta name=viewport content='width=device-width,initial-scale=1'><title>Door lock</title><style>"
         "body{font:15px system-ui,sans-serif;margin:0 auto;padding:16px;max-width:560px;background:#111;color:#eee}"
         "h1{font-size:18px;margin:0 0 4px}h2{font-size:13px;margin:22px 0 6px;color:#9ab;text-transform:uppercase}"
         "table{width:100%;border-collapse:collapse}td{padding:5px 0;border-bottom:1px solid #333}td:last-child{text-align:right}"
         ".row{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:9px 0;border-bottom:1px solid #333}"
         "form{margin:0;white-space:nowrap}button{font:inherit;padding:8px 12px;border-radius:8px;border:1px solid #567;background:#234;color:#eee}"
         "button.on{background:#2a6;border-color:#2a6}small{color:#9ab}.warn{color:#fb4}</style></head><body>");
  h += "<h1>"; h += DEVICE_LABEL; h += "</h1><small>fw " FW_VERSION "</small>";
  if (testOffline) h += "<p class=warn>OFFLINE TEST is on: taps are decided from the cached list and queued.</p>";
  h += "<h2>Status</h2><table>";
  h += "<tr><td>Clock</td><td>"; h += clock; h += "</td></tr>";
  h += "<tr><td>RTC module</td><td>"; h += rtcOk ? (rtcTimeValid ? "ok" : "<span class=warn>found, time not set</span>") : "not fitted"; h += "</td></tr>";
  h += "<tr><td>WiFi</td><td>"; h += WiFi.localIP().toString(); h += " &middot; "; h += String((int)WiFi.RSSI()); h += " dBm</td></tr>";
  h += "<tr><td>Uptime</td><td>"; h += String((unsigned long)(millis() / 60000UL)); h += " min</td></tr>";
  h += "<tr><td>Cards cached</td><td>"; h += String((unsigned long)cardsCached); h += "</td></tr>";
  h += "<tr><td>Last sync (org day)</td><td>"; h += fmtYmd(cacheSyncDay); h += "</td></tr>";
  h += "<tr><td>Last good sync</td><td>";
  if (lastSyncOkMs == 0) h += "not since boot";
  else { h += String((unsigned long)((millis() - lastSyncOkMs) / 60000UL)); h += " min ago"; }
  if (syncFailStreak > 0) { h += " <span class=warn>("; h += String((unsigned)syncFailStreak); h += " failed)</span>"; }
  h += "</td></tr><tr><td>Cache-first taps</td><td>";
  h += cacheTrustedForFastPath(todayYmd()) && clockValid() ? "ON (no server wait)" : "<span class=warn>OFF: list too old or clock not set</span>";
  h += "</td></tr><tr><td>Taps waiting to upload</td><td>"; h += String((unsigned long)eventsQueued); h += "</td></tr>";
  h += "<tr><td>Card reader (RC522)</td><td>";
  h += (rc522Version == 0x00 || rc522Version == 0xFF) ? "<span class=warn>NOT ANSWERING</span>" : "ok";
  h += " &middot; repairs "; h += String((unsigned long)rc522Repairs); h += "</td></tr>";
  h += "<tr><td>Free memory</td><td>"; h += String((unsigned long)ESP.getFreeHeap()); h += " B</td></tr></table>";

  h += "<h2>Settings</h2>";
  h += "<div class=row><div>Door relay <b>"; h += settings.relayOn ? "ON" : "OFF";
  h += "</b><br><small>OFF = cards no longer open the door</small></div><form method=post action=/set><input type=hidden name=t value=";
  h += webToken; h += "><button name=relay value=on"; if (settings.relayOn) h += " class=on";
  h += ">ON</button> <button name=relay value=off"; if (!settings.relayOn) h += " class=on"; h += ">OFF</button></form></div>";
  h += "<div class=row><div>Offline test <b>"; h += testOffline ? "ON" : "OFF";
  h += "</b><br><small>skip the server; not saved, a reboot turns it off</small></div><form method=post action=/set><input type=hidden name=t value=";
  h += webToken; h += "><button name=offline_test value=on"; if (testOffline) h += " class=on";
  h += ">ON</button> <button name=offline_test value=off"; if (!testOffline) h += " class=on"; h += ">OFF</button></form></div>";
  static const uint16_t OPEN_CHOICES[] = { 1000, 3000, 5000, 10000 };
  static const uint16_t EXIT_CHOICES[] = { 3000, 5000, 10000 };
  htmlChoiceRow(h, "Open time (card)", "open_ms", OPEN_CHOICES, 4, settings.openMs, "s");
  htmlChoiceRow(h, "Exit button time", "exit_ms", EXIT_CHOICES, 3, settings.exitMs, "s");
  h += "<div class=row><div>Card list</div><form method=post action=/set><input type=hidden name=t value=";
  h += webToken; h += "><button name=sync value=1>Sync now</button></form></div>";
  h += "<div class=row><div>Reboot<br><small>also daily at 04:00 when idle</small></div><form method=post action=/set onsubmit=\"return confirm('Reboot now?')\"><input type=hidden name=t value=";
  h += webToken; h += "><button name=reboot value=1>Reboot</button></form></div>";

  h += "<h2>Recent taps</h2><table>";
  if (tapLogCount == 0) h += "<tr><td colspan=2><small>none since boot</small></td></tr>";
  for (uint8_t i = 0; i < tapLogCount; i++) {
    const TapLog &t = tapLog[(tapLogHead + TAP_LOG_N - 1 - i) % TAP_LOG_N];
    h += "<tr><td>"; h += fmtLocalTime(t.localSecs); h += " &middot; ..."; h += t.tail;
    h += "</td><td>"; h += t.what; h += "</td></tr>";
  }
  h += "</table><p><small>The door cannot be opened from this page.</small></p></body></html>";
  web.sendHeader("Cache-Control", "no-store");
  web.send(200, "text/html; charset=utf-8", h);
}

void webSet() {
  if (!webAuthOk()) return;
  if (webToken[0] == '\0' || web.arg("t") != webToken) {
    web.send(403, "text/plain", "Stale page. Go back, reload and try again.");
    return;
  }
  String v;
  if ((v = web.arg("relay")) != "") { settings.relayOn = (v == "on"); saveSettings(); }
  if ((v = web.arg("offline_test")) != "") {
    testOffline = (v == "on");
    if (!testOffline) lastUploadAttemptMs = 0;
  }
  if ((v = web.arg("open_ms")) != "") {
    long ms = v.toInt();
    if (ms == 1000 || ms == 3000 || ms == 5000 || ms == 10000) { settings.openMs = (uint16_t)ms; saveSettings(); }
  }
  if ((v = web.arg("exit_ms")) != "") {
    long ms = v.toInt();
    if (ms == 3000 || ms == 5000 || ms == 10000) { settings.exitMs = (uint16_t)ms; saveSettings(); }
  }
  if (web.arg("sync") == "1") { syncDue = true; syncBackoffOn = false; }
  if (web.arg("reboot") == "1") {
    newWebToken();
    web.send(200, "text/html; charset=utf-8",
             "<!doctype html><meta charset=utf-8><meta http-equiv=refresh content='15;url=/'>"
             "<body style='font:16px system-ui;background:#111;color:#eee;padding:24px'>Rebooting&hellip;</body>");
    rebootAtMs = millis() + 800;
    return;
  }
  newWebToken();
  web.sendHeader("Location", "/");
  web.send(303, "text/plain", "");
}

void webStatus() {
  if (!webAuthOk()) return;
  char clock[32];
  formatClock(clock, sizeof(clock));
  String j = "{";
  j += "\"fw\":\"" FW_VERSION "\",\"clock\":\""; j += clock; j += "\",";
  j += "\"rtc\":"; j += rtcOk ? (rtcTimeValid ? "\"ok\"" : "\"not_set\"") : "\"missing\""; j += ",";
  j += "\"uptime_s\":"; j += String((unsigned long)(millis() / 1000UL)); j += ",";
  j += "\"wifi_rssi\":"; j += String((int)WiFi.RSSI()); j += ",";
  j += "\"heap\":"; j += String((unsigned long)ESP.getFreeHeap()); j += ",";
  j += "\"offline_test\":"; j += testOffline ? "true" : "false"; j += ",";
  j += "\"relay_on\":"; j += settings.relayOn ? "true" : "false"; j += ",";
  j += "\"relay_open_ms\":"; j += String((unsigned)settings.openMs); j += ",";
  j += "\"exit_ms\":"; j += String((unsigned)settings.exitMs); j += ",";
  j += "\"cards_cached\":"; j += String((unsigned long)cardsCached); j += ",";
  j += "\"last_sync_day\":"; j += String((unsigned long)cacheSyncDay); j += ",";
  j += "\"last_sync_ok_s_ago\":"; j += lastSyncOkMs ? String((unsigned long)((millis() - lastSyncOkMs) / 1000UL)) : String("null"); j += ",";
  j += "\"sync_fail_streak\":"; j += String((unsigned)syncFailStreak); j += ",";
  j += "\"fast_path\":"; j += (cacheTrustedForFastPath(todayYmd()) && clockValid()) ? "true" : "false"; j += ",";
  j += "\"taps_queued\":"; j += String((unsigned long)eventsQueued); j += ",";
  j += "\"rc522_version\":"; j += String((unsigned)rc522Version); j += ",";
  j += "\"rc522_repairs\":"; j += String((unsigned long)rc522Repairs); j += ",";
  j += "\"rc522_refreshes\":"; j += String((unsigned long)rc522Refreshes);
  j += "}";
  web.sendHeader("Cache-Control", "no-store");
  web.send(200, "application/json", j);
}

void startOta() {
  ArduinoOTA.setHostname(HOSTNAME);
  ArduinoOTA.setPort(OTA_PORT);
  ArduinoOTA.setPassword(WEB_PASSWORD);
  ArduinoOTA.onStart([]() {
    relayWrite(false);
    relayActive = false;
    Serial.println("[ota] update starting");
  });
  ArduinoOTA.onEnd([]() { Serial.println("[ota] done, restarting"); });
  ArduinoOTA.onError([](ota_error_t e) { Serial.printf("[ota] failed (%u), old firmware kept\n", (unsigned)e); });
  ArduinoOTA.begin(true);  // also starts mDNS as HOSTNAME.local
  MDNS.addService("http", "tcp", 80);
  otaStarted = true;
  Serial.printf("[ota] ready on port %u (http://%s.local/)\n", (unsigned)OTA_PORT, HOSTNAME);
}

void maintainWeb() {
  if (sizeof(WEB_PASSWORD) <= 1) return;  // empty password: page and OTA off
  if (!webStarted) {
    if (WiFi.status() != WL_CONNECTED) return;
    // ESP8266WebServer always collects the Authorization header.
    web.on("/", HTTP_GET, webRoot);
    web.on("/set", HTTP_POST, webSet);
    web.on("/status.json", HTTP_GET, webStatus);
    web.onNotFound([]() { web.send(404, "text/plain", "Not found"); });
    web.begin();
    webStarted = true;
    Serial.printf("[web] page at http://%s/\n", WiFi.localIP().toString().c_str());
    startOta();
  }
  web.handleClient();
  if (otaStarted) {
    ArduinoOTA.handle();
    MDNS.update();
  }
  if (rebootAtMs != 0 && (int32_t)(millis() - rebootAtMs) >= 0 && !relayActive) rebootNow("web page");
}

// ---------------------------------------------------------------------------
// Serial: i status, s sync, r relay test, o offline test
// ---------------------------------------------------------------------------
void serialCommands() {
  while (Serial.available() > 0) {
    int c = Serial.read();
    if (c == 'r') {
      Serial.println("[serial] relay test");
      relayOpen(settings.openMs);
    } else if (c == 's') {
      syncDue = true;
      syncBackoffOn = false;
      Serial.println("[serial] sync requested");
    } else if (c == 'o') {
      testOffline = !testOffline;
      if (!testOffline) lastUploadAttemptMs = 0;
      Serial.printf("[serial] offline test %s\n", testOffline ? "ON" : "OFF");
    } else if (c == 'i') {
      char clock[32];
      formatClock(clock, sizeof(clock));
      Serial.printf("[status] fw %s clock=%s rtc=%d/%d wifi=%d rssi=%d cards=%lu syncday=%lu fast=%d queue=%lu relay=%d open=%u exit=%u offlineTest=%d rc522=0x%02X heap=%lu\n",
                    FW_VERSION, clock, rtcOk, rtcTimeValid, WiFi.status() == WL_CONNECTED,
                    (int)WiFi.RSSI(), (unsigned long)cardsCached, (unsigned long)cacheSyncDay,
                    cacheTrustedForFastPath(todayYmd()) && clockValid(), (unsigned long)eventsQueued,
                    settings.relayOn, (unsigned)settings.openMs, (unsigned)settings.exitMs, testOffline,
                    rc522Version, (unsigned long)ESP.getFreeHeap());
    }
  }
}

// ---------------------------------------------------------------------------
// Setup / loop
// ---------------------------------------------------------------------------
void setup() {
  // The relay first: the door must never open by accident.
  pinMode(RELAY_PIN, OUTPUT);
  relayWrite(false);

  Serial.begin(115200);
  delay(100);
  Serial.println();
  Serial.printf("[boot] Lord of Gyms door lock fw %s, label \"%s\"\n", FW_VERSION, DEVICE_LABEL);

  if (BUZZER_PIN >= 0) {
    pinMode(BUZZER_PIN, OUTPUT);
    buzzerWrite(false);
  }
  if (EXIT_BTN_PIN == 16) pinMode(16, INPUT_PULLDOWN_16);
  else if (EXIT_BTN_PIN >= 0) pinMode(EXIT_BTN_PIN, INPUT_PULLUP);

  Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
  bool rtcSeen = i2cPresent(0x68);
  Serial.printf("[i2c] DS1307 0x68 %s\n", rtcSeen ? "found" : "not found (running on NTP time only)");
  if (rtcSeen) {
    rtcOk = rtc.begin();
    if (rtcOk) {
      rtcTimeValid = rtc.isrunning() && rtc.now().year() >= MIN_VALID_YEAR && rtc.now().year() < 2100;
      Serial.printf("[rtc] %s\n", rtcTimeValid ? "time valid" : "time not set (waiting for NTP)");
    }
  }

  SPI.begin();
  rc522Init();
  Serial.printf("[rc522] version 0x%02X %s\n", rc522Version,
                (rc522Version == 0x00 || rc522Version == 0xFF) ? "(NOT FOUND - check wiring/3.3V)" : "");
  lastRc522CheckMs = millis();

  fsOk = LittleFS.begin();
  if (!fsOk) {
    Serial.println("[fs] mount failed, formatting");
    fsOk = LittleFS.format() && LittleFS.begin();
  }
  loadMeta();
  loadSettings();
  eventsQueued = countEvents();
  Serial.printf("[fs] %s, %lu cached card(s) from %lu, %lu tap(s) queued\n", fsOk ? "ok" : "FAILED",
                (unsigned long)cardsCached, (unsigned long)cacheSyncDay, (unsigned long)eventsQueued);
  Serial.printf("[cfg] relay %s, open %u ms, exit %u ms (pin %d), buzzer pin %d\n",
                settings.relayOn ? "on" : "off", (unsigned)settings.openMs,
                (unsigned)settings.exitMs, EXIT_BTN_PIN, BUZZER_PIN);

  settimeofday_cb(onTimeSet);
  connectWifi();
  wifiWasConnected = false;
  maintainWifi();
  startBeep(BEEP_SHORT, PATTERN_LEN(BEEP_SHORT));
}

void loop() {
  uint32_t now = millis();
  updateBeep();
  updateRelay();
  pollExitButton();
  maintainWifi();
  updateNtp();
  serialCommands();
  maintainWeb();
  checkRc522();
  checkScheduledReboot();
  handleCard();
  // Background network work only when idle: not while the door is open, not
  // within 15 s of a tap, not during the offline test. One request per pass.
  if (!relayActive && !testOffline && (lastUidMs == 0 || now - lastUidMs >= BG_QUIET_AFTER_TAP_MS)) {
    if (!uploadStep()) syncStep();
  }
}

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
// fw 8266-1.1.0 adds the SIM800L SMS gateway (docs/sms-modem.md): the gym's own
// SIM sends the SMS the backend leaves for it, pulled over POST sms-modem. The
// door comes first: the AT engine never blocks, and SIM/HTTP work waits while the
// door is open and for 15 s after a tap. The DS1307 is gone (its pins are now the
// SIM UART): the clock is NTP, else GSM network time, else the server's time.
//
// fw 8266-1.2.0 makes the SIM a phone line (docs/sms-modem.md, "Phone"): inbound SMS
// and delivery reports are relayed as raw PDU hex, incoming calls are logged (never
// answered; the network forwards them on no-answer), call forwarding is set from the
// console. Inbound items wait in LittleFS (/inbox.q) until the server takes them.
//
// fw 8266-1.3.0 paces the SIM (docs/sms-modem.md, "Send pacing"): the console's
// send_gap_sec (default 30 s) between SMS and between the parts of a long one, and
// after the network refuses a send (CMS 38 "Network out of order" etc., which Ncell
// gives a SIM it thinks is spamming) no more work for network_pause_min (default 30).
//
// fw 8266-1.3.1 sends the board's LAN address on every rfid-sync request, in the
// x-device-ip header. It adds the console commands check_smsc and set_smsc (the SIM's
// SMS centre number, AT+CSCA).
//
// Hardware: NodeMCU ESP-12E (ESP8266, 4 MB), RC522, 1-channel 5 V relay,
// SIM800L (optional, SIM_ENABLED), optional exit button and buzzer. No display:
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
#include <MFRC522.h>
#include <ArduinoJson.h>
#include <SoftwareSerial.h>
#include <time.h>
#include <sys/time.h>
#include <coredecls.h>  // settimeofday_cb

#include "config.h"
#include "sms_pdu.h"
#include "sim_parse.h"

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
#ifndef SIM_ENABLED
#define SIM_ENABLED       1    // 0 = no SIM800L: Serial keeps its RX and the serial commands
#endif
#ifndef SIM_RX_PIN
#define SIM_RX_PIN        2    // D4 <- SIM TXD
#endif
#ifndef SIM_TX_PIN
#define SIM_TX_PIN        4    // D2 -> SIM RXD (through a 1k/2k divider)
#endif
#ifndef SIM_RST_PIN
#define SIM_RST_PIN       3    // RX0 -> SIM RST (Serial becomes TX-only)
#endif
#ifndef SIM_BALANCE_USSD
#define SIM_BALANCE_USSD  ""   // used until the server sends balance_ussd, e.g. "*400#"
#endif
#ifndef SMS_MODEM_ENDPOINT
#define SMS_MODEM_ENDPOINT "https://hefptanjhwxcuhikuhwd.supabase.co/functions/v1/sms-modem"
#endif
#ifndef SMS_MAX_PARTS
#define SMS_MAX_PARTS     6    // a longer text is refused and goes to the paid gateway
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
// mDNS (HOSTNAME.local) off by default: the responder parses every multicast
// packet on the WiFi in the background, and during a TLS call (~4-6 KB heap
// left) one allocation failing there is an OOM abort and a reboot (seen
// 2026-12-08: crash in MDNSResponder::_readRRAnswer every few minutes).
// Reach the page and OTA by IP; give the board a DHCP reservation.
#ifndef USE_MDNS
#define USE_MDNS          0
#endif

// ---------------------------------------------------------------------------
// Behaviour (same values as rfid-check-in 1.4.2 unless noted)
// ---------------------------------------------------------------------------
#define FW_VERSION            "8266-1.3.2"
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
#define SYNC_PAGE_LIMIT       25    // ESP8266: a page is read into RAM whole; TLS leaves ~6.5 KB heap, 100 cards OOMed (ESP32 uses 300)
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
#define BTN_DEBOUNCE_MS       40UL
#define EXIT_LOCKOUT_MS       1000UL
#define WEB_MAX_FAILS         5
#define WEB_LOCKOUT_MS        60000UL
#define TAP_LOG_N             10
#define NAME_MAX_CHARS        20
#define STAFF_REPEAT_SEC      60UL
#define SETTINGS_MAGIC_V1     0x4C384731UL  // "L8G1": fw 1.0.0, 16 bytes, migrated on load
#define SETTINGS_MAGIC        0x4C384732UL  // "L8G2": + smsPaused
#define META_MAGIC            0x4C4F4733UL  // same record format as the ESP32 reader
#define META_FLAG_SORTED      1UL

// SIM800L + SMS gateway (docs/sms-modem.md)
#define SIM_BAUD              9600
#define SIM_RX_BUF            128      // bytes; the ISR edge buffer (4 B an edge) holds ~40-70 bytes of TLS stall
#define SIM_ISR_BUF           384
#define SIM_LINE_MAX          400      // a PDU line (contract: <= 400 hex chars)
#define SIM_RST_PULSE_MS      200UL
#define SIM_BOOT_WAIT_MS      10000UL  // after a reset, or until "SMS Ready"
#define SIM_PROBE_MS          12000UL  // AT every second until OK
#define SIM_POLL_MS           20000UL  // CPIN/CSQ/CREG/COPS refresh
#define SIM_UNREG_RESTART_MS  (5UL * 60UL * 1000UL)
#define SIM_AUTO_GAP_MS       (5UL * 60UL * 1000UL)   // automatic restarts: 0, 5, 10, 20, 30 min apart
#define SIM_AUTO_GAP_MAX_MS   (30UL * 60UL * 1000UL)
#define SIM_TIMEOUTS_RESTART  3
#define SIM_TX_CHUNK          24       // PDU bytes written per loop pass (~25 ms at 9600)
#define SIM_CUSD_WAIT_MS      30000UL
#define SIM_RESTART_CMD_MS    45000UL  // restart_sim waits this long for READY
#define SMS_HEARTBEAT_MS      60000UL
#define SMS_HTTP_TIMEOUT_MS   8000UL
#define SMS_PACE_MS           4000UL   // web/console test SMS: the least gap after another send
#define SMS_GAP_DEFAULT_S     30       // send_gap_sec until the first heartbeat (= the DB default)
#define SMS_NET_PAUSE_DEFAULT_M 30     // network_pause_min until the first heartbeat
#define SMS_PROMPT_MS         5000UL
#define SMS_PART_MS           60000UL
#define SMS_CLAIM_LIMIT       5
#define SMS_CLAIM_STALE_MS    (8UL * 60UL * 1000UL)   // the server re-queues after 10 min
#define SMS_BADKEY_BACKOFF_MS (5UL * 60UL * 1000UL)
#define SMS_RETRY_MS          30000UL
#define SMS_BODY_MAX          1000     // UTF-8 bytes; SMS_MAX_PARTS bounds the real length
#define SMS_LOG_N             10
#define SMS_PENDING_MAX       8
#define DEV_CMD_MAX           3
// TLS needs its 16.7 KB input buffer in ONE block plus ~9 KB elsewhere. The card
// sync does not check and works at these sizes; 1.3.1 asked for a 20 KB block and,
// with the heap fragmented, skipped every SMS turn silently for 40 min (2026-12-18).
#define SMS_MIN_BLOCK         17500    // bytes: below this the gateway skips its TLS turn...
#define SMS_MIN_FREE          26000    // ...or below this much free heap in all
// fw 8266-1.3.2: a gateway starved of memory this long restarts the board (only when
// idle: door shut, no tap for REBOOT_QUIET_MS, no SMS or USSD in flight). A restart
// is the only thing that defragments the heap.
#define LOWMEM_REBOOT_MS      (10UL * 60UL * 1000UL)
#define LOWMEM_MIN_UPTIME_MS  (15UL * 60UL * 1000UL)  // at most one such restart per ~25 min
#define LOWMEM_RTC_BLOCK      100      // RTC user memory block (eboot uses 0..31)
#define LOWMEM_RTC_MAGIC      0x4C4D454DUL  // "LMEM": set just before a low-memory restart
#define INBOX_FILE            "/inbox.q"
#define INBOX_TMP_FILE        "/inbox.new"
#define INBOX_MAX             100      // items kept; the oldest is dropped beyond this
#define INBOX_BATCH           10       // items per POST (contract: 1..10)
#define INBOX_BATCH_BYTES     2048     // ...and at most this much JSON, for the TLS heap
#define INBOX_LINE_MAX        460      // one stored item: PDU (<= 400 hex) + JSON frame
#define INBOX_BAD_MAX         3        // HTTP 400 this often in a row: the first item is dropped
#define IN_LOG_N              10
#define SIM_SWEEP_MS          (10UL * 60UL * 1000UL)  // AT+CMGL=4 re-sweep of the SIM storage
#define SIM_CMGL_MS           30000UL
#define SIM_CCFC_MS           30000UL  // call forwarding talks to the network
#define SIM_CSCA_MS           6000UL   // AT+CSCA: the manual's maximum is 5 s
#define CALL_IDLE_MS          8000UL   // no RING for this long: the call is over
#define SIM_IDX_MAX           256      // SIM storage indexes tracked (bitmaps)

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
  uint8_t smsPaused;       // 1 = the SIM takes no gateway work (fw 1.1.0)
  uint8_t pad[3];
};
static_assert(sizeof(Settings) == 20, "Settings layout");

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
ESP8266WebServer web(80);

Settings settings = { SETTINGS_MAGIC, 1, 1, RELAY_OPEN_MS, EXIT_OPEN_MS, 0, 0, 0, { 0, 0, 0 } };

enum ClockSource : uint8_t { CLK_NONE, CLK_SERVER, CLK_GSM, CLK_NTP };
ClockSource clockSource = CLK_NONE;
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
// SIM800L + SMS gateway state (docs/sms-modem.md)
// ---------------------------------------------------------------------------
enum SimPhase : uint8_t { SP_OFF, SP_DOWN, SP_RESET, SP_BOOT, SP_PROBE, SP_INIT, SP_READY };
enum AtTag : uint8_t {
  AT_PLAIN, AT_PROBE, AT_INIT_LAST, AT_CPIN, AT_CSQ, AT_CREG, AT_COPS, AT_CCLK, AT_CLTS_Q,
  AT_CUSD, AT_CMGS, AT_CMGL, AT_CMGR, AT_CMGD, AT_CCFC,
  AT_CSCA, AT_CSCA_SET
};
enum SmsOrigin : uint8_t { SO_SERVER, SO_COMMAND, SO_LOCAL };
enum DevCmdKind : uint8_t {
  DC_UNKNOWN, DC_RESTART_SIM, DC_RESTART_DEVICE, DC_CHECK_BALANCE, DC_TEST_SMS,
  DC_SET_CF, DC_CLEAR_CF, DC_CHECK_CF, DC_CHECK_SMSC, DC_SET_SMSC
};

struct AtReq {
  char cmd[40];
  AtTag tag;
  uint16_t timeoutMs;
};
#define AT_QUEUE_N 12

struct SmsMsg {        // one message claimed from the server (or a command/local test)
  char id[37];         // uuid
  char to[16];         // digits, 977XXXXXXXXXX
  char *body;          // malloc'd UTF-8
};

struct SmsJob {
  bool active;
  SmsOrigin origin;
  SmsMsg msg;
  pdu::Plan plan;
  uint8_t part, cref;
  bool partQueued;
  char refs[40];
};

struct SmsResult {     // waiting to be reported to the server
  char id[37];
  bool ok;
  uint8_t parts;
  char ref[40];        // TP-MR per part, comma-separated
  char err[40];
};

struct SmsLog {
  uint32_t localSecs;
  char to[12];         // masked
  uint8_t parts;
  bool ok;
  SmsOrigin origin;
  char err[24];
};

struct DevCmd {
  char id[37];
  DevCmdKind kind;
  uint8_t afterSec;    // set_call_forward
  char to[16];         // test_sms / set_call_forward / set_smsc number, 977XXXXXXXXXX
  char *body;
};

enum InKind : uint8_t { IK_SMS, IK_CALL, IK_DLR };
struct InLog {         // the web page's "Recent inbound"
  uint32_t localSecs;
  char who[12];        // masked
  InKind kind;
  uint8_t a;           // call: rings; dlr: TP-MR
  uint16_t b;          // sms: hex length; dlr: TP-ST
};

enum PduNext : uint8_t { PN_NONE, PN_SKIP, PN_CMGR, PN_CMT, PN_CDS };

#if SIM_ENABLED
SoftwareSerial simSerial;
#endif
SimPhase simPhase = SP_OFF;
uint32_t simPhaseMs = 0, simDownUntilMs = 0, simLastAutoRestartMs = 0;
uint8_t simAutoRestarts = 0, simTimeoutStreak = 0;
uint32_t simRestarts = 0;
bool simProbeOk = false, simSmsReadySeen = false, simCltsNeedSave = false;
bool simClockNeedsSet = false;
uint32_t simLastProbeMs = 0, simLastPollMs = 0, simRegOkMs = 0, simLastCclkMs = 0;
char simLine[SIM_LINE_MAX + 1];
uint16_t simLineLen = 0;
AtReq atQueue[AT_QUEUE_N];
uint8_t atHead = 0, atCount = 0;
bool atBusy = false;
AtReq atCur;
uint32_t atSentMs = 0;
uint8_t cmgsStage = 0;     // 1 waiting for '>', 2 writing the PDU, 3 waiting for +CMGS
uint16_t cmgsPos = 0;
char pduHex[pdu::PDU_HEX_MAX];
int lastCmgsRef = -1;

char simState[16] = "UNKNOWN";   // READY, SIM PIN, NOT INSERTED, ERROR, UNKNOWN
char simReg[12] = "unknown";     // home, roaming, searching, denied, unknown
char simOperator[24] = "";
int simCsq = 99;
char simLastError[64] = "";
char simBalance[164] = "";
uint32_t simBalanceLocal = 0, simBalanceMs = 0;
bool balanceDirty = false;   // a new balance to send with the next heartbeat
bool balPending = false;
SmsOrigin balOrigin = SO_LOCAL;
uint32_t balStartMs = 0;
bool cusdCollecting = false;
char cusdBuf[320];
uint16_t cusdLen = 0;

SmsJob job;
uint8_t smsConcatRef = 0;
uint32_t smsLastDoneMs = 0;
SmsLog smsLog[SMS_LOG_N];
uint8_t smsLogHead = 0, smsLogCount = 0;
SmsMsg localTest;            // web page Test SMS, not reported to the server
bool localTestPending = false;
char simActionText[120] = "";

SmsMsg claimed[SMS_CLAIM_LIMIT];
uint8_t claimedCount = 0, claimedIdx = 0;
uint32_t claimAtMs = 0;
bool claimFull = false;
SmsResult pendingRes[SMS_PENDING_MAX];
uint8_t pendingCount = 0;

DevCmd devCmds[DEV_CMD_MAX];
uint8_t devCmdCount = 0, devCmdIdx = 0, devCmdStage = 0, devCmdPostFails = 0;
bool devCmdOk = false, rebootAfterDone = false;
char devCmdResult[164];
char smscRead[24];                  // the address in the last +CSCA: line
uint32_t devCmdStartMs = 0;

bool gwServerEnabled = true, gwHaveHeartbeat = false, gwClaimWanted = false;
int gwDailyLimit = -1, gwSentToday = -1;
char gwBalanceUssd[24] = "";
uint32_t gwLastHbMs = 0, gwLastHbOkMs = 0, gwBackoffUntilMs = 0, gwRetryAtMs = 0;
bool gwBackoffOn = false;
uint32_t gwStarvedSinceMs = 0;   // the gateway wanted a turn but the heap was too fragmented (0 = not)
uint32_t gwStarvedBlock = 0;     // largest free block at the last starved check
bool bootAfterLowMem = false;    // this boot follows a low-memory restart
char gwLastError[64] = "";
bool gwDeliveryReports = true;  // heartbeat delivery_reports (true until the first heartbeat)
uint32_t gwSendGapMs = SMS_GAP_DEFAULT_S * 1000UL;              // heartbeat send_gap_sec
uint32_t gwNetPauseMs = SMS_NET_PAUSE_DEFAULT_M * 60000UL;      // heartbeat network_pause_min (0 = off)
uint32_t netPauseUntilMs = 0;   // != 0: the network refused a send; no server work until then
uint32_t smsLastPartMs = 0;     // when the last part of a long SMS went out
uint8_t claimLimit = SMS_CLAIM_LIMIT;  // this claim's limit, from the send gap

// Phone (fw 8266-1.2.0): inbound SMS / delivery reports / calls
bool simLineOver = false;        // the line in simLine lost characters (too long)
PduNext pduNext = PN_NONE;       // what the next line is: the PDU after +CMGR/+CMT/+CDS
int pduNextLen = 0;              // TPDU length from that header
int simReadIdx = -1;             // the index AT+CMGR is reading
uint8_t simToRead[SIM_IDX_MAX / 8], simToDelete[SIM_IDX_MAX / 8];
bool simSweepDue = false;
uint32_t simLastSweepMs = 0;
bool callActive = false;
uint32_t callStartUtc = 0, callStartMs = 0, callLastRingMs = 0;
uint8_t callRings = 0;
char callFrom[24] = "";
simp::CcfcAgg ccfcAgg;
uint16_t inboxCount = 0;
uint8_t inboxBadStreak = 0;
uint32_t inboxDropped = 0;
InLog inLog[IN_LOG_N];
uint8_t inLogHead = 0, inLogCount = 0;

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
    snprintf_P(out + pos, outSize - pos, PSTR("%02X"), rfid.uid.uidByte[i]);
    pos += 2;
  }
}

// ---------------------------------------------------------------------------
// Clock: the system clock in UTC, set by NTP; until NTP has answered once, by
// the GSM network (AT+CLTS/AT+CCLK), else by the sms-modem server_time. After a
// reboot with WiFi down and no SIM time there is no clock until one answers.
// ---------------------------------------------------------------------------
#define MIN_VALID_UTC 1704067200UL  // 2024-01-01

bool systemClockValid() {
  return clockSource != CLK_NONE && (uint32_t)time(nullptr) > MIN_VALID_UTC;
}

bool clockValid() {
  return systemClockValid();
}

// Seconds since 1970 in Nepal local time, 0 if unknown.
uint32_t localSecs() {
  if (systemClockValid()) return (uint32_t)time(nullptr) + (uint32_t)TZ_OFFSET_SEC;
  return 0;
}

uint32_t nowUtc() {
  uint32_t l = localSecs();
  return l ? l - (uint32_t)TZ_OFFSET_SEC : 0;
}

// Calendar fields of a local-seconds value (gmtime on local seconds: no TZ applied).
void splitLocal(uint32_t l, struct tm &t) {
  time_t tt = (time_t)l;
  gmtime_r(&tt, &t);
}

uint32_t todayYmd() {
  uint32_t l = localSecs();
  if (!l) return 0;
  struct tm t;
  splitLocal(l, t);
  return (uint32_t)(t.tm_year + 1900) * 10000UL + (uint32_t)(t.tm_mon + 1) * 100UL + (uint32_t)t.tm_mday;
}

const char *clockSourceName() {
  switch (clockSource) {
    case CLK_NTP:    return "ntp";
    case CLK_GSM:    return "gsm";
    case CLK_SERVER: return "server";
    default:         return "none";
  }
}

void formatClock(char *out, size_t outSize) {
  uint32_t l = localSecs();
  if (!l) { snprintf_P(out, outSize, PSTR("clock not set")); return; }
  struct tm t;
  splitLocal(l, t);
  snprintf_P(out, outSize, PSTR("%04d-%02d-%02d %02d:%02d:%02d (%s)"), t.tm_year + 1900, t.tm_mon + 1,
           t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec, clockSourceName());
}

// Sets the system clock from a non-NTP source, only while NTP has never answered.
void setClockFrom(ClockSource src, uint32_t utc) {
  if (ntpEverSynced || utc < MIN_VALID_UTC || utc > 4102444800UL) return;  // < 2100
  if (clockSource >= src && systemClockValid()) {
    int32_t drift = (int32_t)(utc - (uint32_t)time(nullptr));
    if (drift > -60 && drift < 60) return;  // already close enough
  }
  struct timeval tv = { (time_t)utc, 0 };
  settimeofday(&tv, nullptr);
  clockSource = src;
  char clock[40];
  formatClock(clock, sizeof(clock));
  Serial.printf_P(PSTR("[clock] %s from %s\n"), clock, src == CLK_GSM ? "the GSM network" : "the server");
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
  Serial.println(F("[ntp] requesting time"));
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
      clockSource = CLK_NTP;
      lastNtpSyncMs = now;
      simClockNeedsSet = true;  // hand the time to the SIM800L clock too
      time_t sys = time(nullptr);
      struct tm local;
      localtime_r(&sys, &local);  // TZ_POSIX applied: Nepal local time
      Serial.printf_P(PSTR("[ntp] synced %04d-%02d-%02d %02d:%02d:%02d (UTC+5:45)\n"),
                    local.tm_year + 1900, local.tm_mon + 1, local.tm_mday,
                    local.tm_hour, local.tm_min, local.tm_sec);
    } else if (now - ntpStartMs > NTP_WAIT_MS) {
      ntpPending = false;
      if (ntpEverSynced) lastNtpSyncMs = now;
      Serial.println(F("[ntp] no fresh reply"));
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
  Serial.printf_P(PSTR("[wifi] connecting to %s\n"), WIFI_SSID);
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
    Serial.printf_P(PSTR("[wifi] connected, IP %s, RSSI %d dBm\n"),
                  WiFi.localIP().toString().c_str(), (int)WiFi.RSSI());
  } else {
    Serial.println(F("[wifi] not connected yet; retrying in the background"));
  }
}

void maintainWifi() {
  if (WiFi.status() == WL_CONNECTED) {
    if (!wifiWasConnected) {
      wifiWasConnected = true;
      Serial.printf_P(PSTR("[wifi] up, IP %s, RSSI %d dBm\n"),
                    WiFi.localIP().toString().c_str(), (int)WiFi.RSSI());
      if (!ntpEverSynced && !ntpPending) startNtp();
    }
    return;
  }
  if (wifiWasConnected) {
    wifiWasConnected = false;
    Serial.println(F("[wifi] lost connection"));
  }
  if (millis() - lastWifiAttemptMs > WIFI_RETRY_MS) {
    lastWifiAttemptMs = millis();
    Serial.println(F("[wifi] reconnecting"));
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

// x-device-ip value. Rebuilt only when the address changes, into a buffer reserved
// in setup(), so a request does not allocate a String for it (this board is short of heap).
String deviceIpText;
const String &deviceIp() {
  static uint32_t cached = 0;
  uint32_t now = WiFi.localIP();
  if (now != cached) {
    const String ip = WiFi.localIP().toString();
    deviceIpText = ip.c_str();  // copies into the reserved buffer
    cached = now;
  }
  return deviceIpText;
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
    Serial.println(F("[http] skipped: no WiFi"));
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
    Serial.println(F("[http] begin() failed (bad RFID_ENDPOINT?)"));
    return;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-device-key", DEVICE_KEY);  // never logged

  uint32_t t0 = millis();
  int code = http.POST(body);
  r.httpCode = code;
  String resp = (code > 0) ? http.getString() : String();
  http.end();
  Serial.printf_P(PSTR("[http] POST %s -> %d in %lu ms\n"), body.c_str(), code,
                (unsigned long)(millis() - t0));
  if (code <= 0) {
    Serial.printf_P(PSTR("[http] error: %s\n"), HTTPClient::errorToString(code).c_str());
    return;
  }
  Serial.printf_P(PSTR("[http] body: %s\n"), resp.c_str());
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
    Serial.println(F("[queue] full: tap not queued"));
    return false;
  }
  File a = LittleFS.open(EVENTS_FILE, "a");
  if (!a) return false;
  bool ok = a.write((const uint8_t *)&e, sizeof(e)) == sizeof(e);
  a.close();
  if (!ok) return false;
  eventsQueued = n + 1;
  Serial.printf_P(PSTR("[queue] %lu tap(s) waiting to upload\n"), (unsigned long)eventsQueued);
  return true;
}

void invalidateCache(const char *why) {
  Serial.printf_P(PSTR("[cache] invalidated: %s\n"), why);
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
  Serial.printf_P(PSTR("[sync] aborted: %s\n"), why);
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
    Serial.println(F("[sync] starting"));
  }

  String url = String(RFID_SYNC_ENDPOINT) + "?limit=" + String(SYNC_PAGE_LIMIT);
  if (syncAfter[0] != '\0') url += String("&after=") + syncAfter;

  BearSSL::WiFiClientSecure client;
  prepClient(client, SYNC_TIMEOUT_MS);
  HTTPClient http;
  http.setTimeout((uint16_t)SYNC_TIMEOUT_MS);
  if (!http.begin(client, url)) { abortSync("begin() failed"); return true; }
  http.addHeader("x-device-key", DEVICE_KEY);
  http.addHeader("x-device-ip", deviceIp());
  uint32_t t0 = millis();
  int code = http.GET();
  if (code != 200) {
    http.end();
    char why[32];
    snprintf_P(why, sizeof(why), PSTR("HTTP %d"), code);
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
  Serial.printf_P(PSTR("[sync] page %lu: %u bytes in %lu ms, heap %lu\n"), (unsigned long)(syncPages + 1),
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
  if (!syncSorted) Serial.println(F("[sync] WARNING: list not sorted, linear lookups"));
  syncActive = false;
  syncEverDone = true;
  syncDue = false;
  syncFailStreak = 0;
  lastSyncOkMs = millis();
  Serial.printf_P(PSTR("[sync] done: %lu cards in %lu page(s), org day %lu\n"), (unsigned long)syncCount,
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
  http.addHeader("x-device-ip", deviceIp());
  int code = http.POST(body);
  String resp = (code > 0) ? http.getString() : String();
  http.end();
  Serial.printf_P(PSTR("[upload] %lu tap(s) -> HTTP %d %s\n"), (unsigned long)take, code, resp.c_str());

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
#if RELAY_ACTIVE_HIGH
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, energised ? HIGH : LOW);
#else
  // A low-level-trigger board on 5 V: 3.3 V on IN does not switch it off (the
  // opto LED still conducts from 5 V), so "off" lets go of the pin and the
  // board's own pull-up releases the relay; "on" pulls IN to GND. The pin is
  // also high-impedance while the chip boots, so the door stays shut.
  if (energised) {
    digitalWrite(RELAY_PIN, LOW);
    pinMode(RELAY_PIN, OUTPUT);
  } else {
    pinMode(RELAY_PIN, INPUT);
  }
#endif
}

void relayOpen(uint16_t ms) {
  relayWrite(true);
  relayActive = true;
  relayUntilMs = millis() + ms;
  Serial.printf_P(PSTR("[relay] open for %u ms\n"), (unsigned)ms);
}

void updateRelay() {
  if (relayActive && (int32_t)(millis() - relayUntilMs) >= 0) {
    relayWrite(false);
    relayActive = false;
    Serial.println(F("[relay] closed"));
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
    Serial.println(F("[exit] pressed, Relay is OFF: ignored"));
    return;
  }
  relayOpen(settings.exitMs);
  logLine("EXIT", "EXIT SWITCH");
  startBeep(BEEP_SHORT, PATTERN_LEN(BEEP_SHORT));
  Serial.println(F("[exit] pressed"));
}

// ---------------------------------------------------------------------------
// Card tap
// ---------------------------------------------------------------------------
void logTap(const char *uid, const CheckResult &r) {
  size_t n = strlen(uid);
  const char *tail = uid + (n > 4 ? n - 4 : 0);
  char what[16];
  switch (r.kind) {
    case RES_ALLOW:         snprintf_P(what, sizeof(what), PSTR("%s"), r.staff ? "STAFF" : (r.alreadyIn ? "ALREADY IN" : "ALLOW")); break;
    case RES_OFFLINE_ALLOW: snprintf_P(what, sizeof(what), PSTR("%s"), r.fast ? (r.staff ? "CACHE STAFF" : "CACHE ALLOW") : (r.notLogged ? "NOT LOGGED" : "OFFLINE ALLOW")); break;
    case RES_DENY:          snprintf_P(what, sizeof(what), PSTR("DENY %.9s"), r.reason); break;
    case RES_KEY_BAD:       snprintf_P(what, sizeof(what), PSTR("KEY UNKNOWN")); break;
    case RES_DISABLED:      snprintf_P(what, sizeof(what), PSTR("DISABLED")); break;
    default:                snprintf_P(what, sizeof(what), PSTR("NO REPLY")); break;
  }
  logLine(tail, what);
  Serial.printf_P(PSTR("[tap] %s -> %s\n"), uid, what);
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
  Serial.printf_P(PSTR("[card] UID %s\n"), uid);

  CheckResult r;
  if (testOffline) {
    memset(&r, 0, sizeof(r));
    r.kind = RES_OFFLINE;
  } else if (tryFastAllow(uid, r)) {
    Serial.println(F("[tap] cache-first allow, no server round trip"));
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
    Serial.printf_P(PSTR("[rc522] %s (ver 0x%02X tx 0x%02X gain 0x%02X), re-initialising\n"), why, v, tx, gain);
    rc522Init();
    rc522Repairs++;
    char clock[32];
    formatClock(clock, sizeof(clock));
    snprintf_P(rc522LastRepair, sizeof(rc522LastRepair), PSTR("%s at %.19s"), why, clock);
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
  memset(&s, 0, sizeof(s));
  size_t got = f.read((uint8_t *)&s, sizeof(s));
  f.close();
  // fw 1.0.0 wrote 16 bytes with magic "L8G1": keep its values, SMS not paused.
  bool v1 = got == 16 && s.magic == SETTINGS_MAGIC_V1;
  bool v2 = got == sizeof(s) && s.magic == SETTINGS_MAGIC;
  if ((v1 || v2) && s.openMs >= 1000 && s.openMs <= 10000 && s.exitMs >= 3000 && s.exitMs <= 10000) {
    if (v1) { s.smsPaused = 0; s.magic = SETTINGS_MAGIC; }
    s.smsPaused = s.smsPaused ? 1 : 0;
    settings = s;
    if (v1) saveSettings();
  }
}

void saveSettings() {
  if (!fsOk) return;
  File f = LittleFS.open(SETTINGS_FILE, "w");
  if (!f) return;
  f.write((const uint8_t *)&settings, sizeof(settings));
  f.close();
}

void rebootNow(const char *why) {
  Serial.printf_P(PSTR("[reboot] %s\n"), why);
  relayWrite(false);
  delay(200);
  ESP.restart();
}

// fw 8266-1.3.2: the SMS gateway has been starved of memory for LOWMEM_REBOOT_MS.
// Restart when idle; the next boot reports it on the board page.
void checkLowMemReboot() {
#if SIM_ENABLED
  if (gwStarvedSinceMs == 0) return;
  uint32_t now = millis();
  if (now - gwStarvedSinceMs < LOWMEM_REBOOT_MS || now < LOWMEM_MIN_UPTIME_MS || relayActive) return;
  if (lastUidMs != 0 && now - lastUidMs < REBOOT_QUIET_MS) return;
  if (job.active || balPending || callActive) return;  // not in the middle of an SMS, USSD or call
  uint32_t magic = LOWMEM_RTC_MAGIC;
  ESP.rtcUserMemoryWrite(LOWMEM_RTC_BLOCK, &magic, sizeof(magic));
  char why[64];
  snprintf_P(why, sizeof(why), PSTR("low memory: SMS gateway waited %lu min"),
             (unsigned long)((now - gwStarvedSinceMs) / 60000UL));
  rebootNow(why);
#endif
}

// Daily at REBOOT_HOUR, once a day, only when idle and with a valid clock.
void checkScheduledReboot() {
  uint32_t now = millis();
  if (!clockValid() || now < REBOOT_MIN_UPTIME_MS || relayActive) return;
  if (lastUidMs != 0 && now - lastUidMs < REBOOT_QUIET_MS) return;
  if (job.active || balPending) return;  // not in the middle of an SMS
  static uint32_t lastLookMs = 0;
  if (now - lastLookMs < 20000UL) return;
  lastLookMs = now;
  struct tm t;
  splitLocal(localSecs(), t);
  if (t.tm_hour != REBOOT_HOUR) return;
  uint32_t ymd = todayYmd();
  if (settings.lastRebootYmd == ymd) return;
  settings.lastRebootYmd = ymd;
  saveSettings();
  rebootNow("daily schedule");
}

// ---------------------------------------------------------------------------
// SIM800L: text helpers
// ---------------------------------------------------------------------------
bool startsWith(const char *s, const char *prefix) {
  return strncmp(s, prefix, strlen(prefix)) == 0;
}

bool containsNoCase(const char *hay, const char *needle) {
  size_t n = strlen(needle);
  for (const char *p = hay; *p; p++) {
    if (strncasecmp(p, needle, n) == 0) return true;
  }
  return false;
}

// UTF-8 copy that never cuts a character in half; control characters become spaces.
void copyUtf8(char *dst, size_t dstSize, const char *src) {
  if (dstSize == 0) return;
  size_t n = 0;
  if (src) while (src[n] && n < dstSize - 1) n++;
  if (src && src[n]) {
    while (n > 0 && ((uint8_t)src[n] & 0xC0) == 0x80) n--;
  }
  for (size_t i = 0; i < n; i++) dst[i] = ((uint8_t)src[i] < 0x20) ? ' ' : src[i];
  dst[n] = '\0';
}

// "9812345678", "+977 981-2345678" -> "9779812345678". False if not a Nepal mobile.
bool normaliseMsisdn(const char *in, char *out, size_t outSize) {
  char d[20];
  size_t n = 0;
  for (const char *p = in; p && *p; p++) {
    if (*p >= '0' && *p <= '9') {
      if (n >= sizeof(d) - 1) return false;
      d[n++] = *p;
    } else if (*p != ' ' && *p != '-' && *p != '+' && *p != '(' && *p != ')') {
      return false;
    }
  }
  d[n] = '\0';
  if (n == 10 && d[0] == '9' && (d[1] == '8' || d[1] == '7' || d[1] == '6')) {
    snprintf_P(out, outSize, PSTR("977%s"), d);
    return true;
  }
  if (n == 13 && startsWith(d, "9779")) {
    snprintf_P(out, outSize, PSTR("%s"), d);
    return true;
  }
  return false;
}

// 9779812345678 -> 98xxxxx678
void maskNumber(const char *to, char *out, size_t outSize) {
  const char *nat = (strlen(to) == 13 && startsWith(to, "977")) ? to + 3 : to;
  size_t n = strlen(nat);
  if (n < 6) { snprintf_P(out, outSize, PSTR("%s"), nat); return; }
  snprintf_P(out, outSize, PSTR("%.2sxxxxx%s"), nat, nat + n - 3);
}

bool validUssd(const char *s) {
  size_t n = strlen(s);
  if (n < 2 || n > 20) return false;
  for (size_t i = 0; i < n; i++) {
    if (!(s[i] == '*' || s[i] == '#' || (s[i] >= '0' && s[i] <= '9'))) return false;
  }
  return true;
}

bool looksUcs2Hex(const char *s) {
  size_t n = strlen(s);
  if (n < 4 || n % 4 != 0) return false;
  for (size_t i = 0; i < n; i++) if (!isxdigit((unsigned char)s[i])) return false;
  return true;
}

void ucs2HexToUtf8(const char *hex, char *out, size_t outSize) {
  size_t o = 0;
  for (size_t i = 0; hex[i] && hex[i + 1] && hex[i + 2] && hex[i + 3]; i += 4) {
    char q[5] = { hex[i], hex[i + 1], hex[i + 2], hex[i + 3], 0 };
    uint16_t cp = (uint16_t)strtoul(q, nullptr, 16);
    if (cp < 0x20) cp = ' ';
    uint8_t buf[3];
    size_t len;
    if (cp < 0x80) { buf[0] = (uint8_t)cp; len = 1; }
    else if (cp < 0x800) { buf[0] = 0xC0 | (cp >> 6); buf[1] = 0x80 | (cp & 0x3F); len = 2; }
    else { buf[0] = 0xE0 | (cp >> 12); buf[1] = 0x80 | ((cp >> 6) & 0x3F); buf[2] = 0x80 | (cp & 0x3F); len = 3; }
    if (o + len >= outSize) break;
    memcpy(out + o, buf, len);
    o += len;
  }
  out[o] = '\0';
}

const char *simPhaseName() {
  switch (simPhase) {
    case SP_OFF:   return "off";
    case SP_DOWN:  return "not answering";
    case SP_RESET:
    case SP_BOOT:  return "restarting";
    case SP_PROBE: return "starting";
    case SP_INIT:  return "initialising";
    default:       return "ready";
  }
}

bool simRegistered() {
  return strcmp(simReg, "home") == 0 || strcmp(simReg, "roaming") == 0;
}

bool simCanSend() {
  return simPhase == SP_READY && strcmp(simState, "READY") == 0 && simRegistered();
}

// The value for the heartbeat: one of READY, SIM PIN, NOT INSERTED, ERROR.
const char *simStateForServer() {
  if (simPhase != SP_READY && simPhase != SP_INIT) return "ERROR";
  if (strcmp(simState, "UNKNOWN") == 0) return "ERROR";
  return simState;
}

// ---------------------------------------------------------------------------
// Phone (fw 8266-1.2.0): the inbound queue (/inbox.q, one JSON item a line, sent
// verbatim as op "inbound" items), SIM storage bookkeeping, incoming calls.
// ---------------------------------------------------------------------------
void idxSet(uint8_t *m, int i) { if (i >= 0 && i < SIM_IDX_MAX) m[i >> 3] |= (uint8_t)(1U << (i & 7)); }
void idxClear(uint8_t *m, int i) { if (i >= 0 && i < SIM_IDX_MAX) m[i >> 3] &= (uint8_t)~(1U << (i & 7)); }
int idxFirst(const uint8_t *m) {
  for (int b = 0; b < SIM_IDX_MAX / 8; b++) {
    if (!m[b]) continue;
    for (int i = 0; i < 8; i++) if (m[b] & (1U << i)) return b * 8 + i;
  }
  return -1;
}

// Counts the stored items; a stub left by a power cut mid-append is closed with a newline
// (it is then skipped as a bad line and removed with the batch it falls in).
void inboxInit() {
  inboxCount = 0;
  if (!fsOk) return;
  if (!LittleFS.exists(INBOX_FILE) && LittleFS.exists(INBOX_TMP_FILE)) LittleFS.rename(INBOX_TMP_FILE, INBOX_FILE);
  if (!LittleFS.exists(INBOX_FILE)) return;
  File f = LittleFS.open(INBOX_FILE, "r");
  if (!f) return;
  uint8_t buf[64];
  uint8_t last = '\n';
  while (f.available()) {
    size_t n = f.read(buf, sizeof(buf));
    if (n == 0) break;
    for (size_t i = 0; i < n; i++) if (buf[i] == '\n') inboxCount++;
    last = buf[n - 1];
  }
  f.close();
  if (last != '\n') {
    File a = LittleFS.open(INBOX_FILE, "a");
    if (a) { a.write('\n'); a.close(); }
    inboxCount++;
  }
  if (inboxCount) Serial.printf_P(PSTR("[inbox] %u item(s) waiting for the server\n"), (unsigned)inboxCount);
}

// Removes the first n lines (rewrite to a temp file: LittleFS has no truncate-front).
bool inboxDropFront(uint16_t n) {
  if (!fsOk) return false;
  File in = LittleFS.open(INBOX_FILE, "r");
  if (!in) { inboxCount = 0; return true; }
  uint16_t skipped = 0;
  while (skipped < n && in.available()) {
    if (in.read() == '\n') skipped++;
  }
  if (!in.available()) {
    in.close();
    LittleFS.remove(INBOX_FILE);
    inboxCount = 0;
    return true;
  }
  File out = LittleFS.open(INBOX_TMP_FILE, "w");
  if (!out) { in.close(); return false; }
  uint8_t buf[128];
  bool ok = true;
  while (in.available()) {
    size_t r = in.read(buf, sizeof(buf));
    if (r == 0) break;
    if (out.write(buf, r) != r) { ok = false; break; }
  }
  in.close();
  out.close();
  if (!ok) { LittleFS.remove(INBOX_TMP_FILE); return false; }
  // LittleFS on ESP8266 will not rename over an existing file.
  LittleFS.remove(INBOX_FILE);
  if (!LittleFS.rename(INBOX_TMP_FILE, INBOX_FILE)) return false;
  inboxCount = inboxCount > skipped ? inboxCount - skipped : 0;
  return true;
}

bool inboxAppend(const char *line) {
  if (!fsOk) return false;
  if (inboxCount >= INBOX_MAX && inboxDropFront((uint16_t)(inboxCount - INBOX_MAX + 1))) {
    inboxDropped++;
    Serial.printf_P(PSTR("[inbox] full (%u): oldest item dropped\n"), (unsigned)INBOX_MAX);
  }
  File f = LittleFS.open(INBOX_FILE, "a");
  if (!f) return false;
  size_t n = strlen(line);
  bool ok = f.write((const uint8_t *)line, n) == n && f.write('\n') == 1;
  f.close();
  if (ok) inboxCount++;
  return ok;
}

// Up to INBOX_BATCH items / INBOX_BATCH_BYTES into `body`. `take` = lines used, bad
// lines included (they are dropped with the batch). False if no good item was found.
bool inboxBatch(String &body, uint8_t &take) {
  take = 0;
  if (!fsOk) return false;
  File f = LittleFS.open(INBOX_FILE, "r");
  if (!f) return false;
  f.setTimeout(0);
  char line[INBOX_LINE_MAX + 1];
  uint8_t items = 0;
  body.reserve(INBOX_BATCH_BYTES + 32);
  body = F("{\"op\":\"inbound\",\"items\":[");
  while (take < INBOX_BATCH && f.available()) {
    size_t n = f.readBytesUntil('\n', line, INBOX_LINE_MAX);
    line[n] = '\0';
    bool whole = n < INBOX_LINE_MAX;
    if (!whole) {  // longer than any item we write: skip the rest of it
      int c;
      while ((c = f.read()) >= 0 && c != '\n') {}
    }
    bool good = whole && simp::itemLineValid(line);
    if (good && items > 0 && body.length() + n + 3 > INBOX_BATCH_BYTES) break;  // next batch
    take++;
    if (!good) continue;
    if (items > 0) body += ',';
    body += line;
    items++;
  }
  f.close();
  body += F("]}");
  return items > 0;
}

void maskAny(const char *num, char *out, size_t outSize) {
  while (*num == '+') num++;
  if (!*num) snprintf_P(out, outSize, PSTR("unknown"));
  else if (strcmp(num, "alpha") == 0) snprintf_P(out, outSize, PSTR("name"));
  else maskNumber(num, out, outSize);
}

void inLogAdd(InKind k, const char *num, uint8_t a, uint16_t b) {
  InLog &l = inLog[inLogHead];
  l.localSecs = localSecs();
  l.kind = k;
  l.a = a;
  l.b = b;
  maskAny(num, l.who, sizeof(l.who));
  inLogHead = (inLogHead + 1) % IN_LOG_N;
  if (inLogCount < IN_LOG_N) inLogCount++;
}

// One inbound SMS (or status report) PDU, as read: queued for the server.
bool inboundPdu(bool dlr, const char *hex) {
  char line[INBOX_LINE_MAX];
  bool ok = simp::encodePduItem(line, sizeof(line), dlr, nowUtc(), hex) > 0 && inboxAppend(line);
  char num[24];
  int mr = 0, st = 0;
  if (dlr) {
    if (!simp::pduStatusReport(hex, mr, st, num, sizeof(num))) { mr = 0; st = 0xFF; }
    inLogAdd(IK_DLR, num, (uint8_t)mr, (uint16_t)st);
  } else {
    simp::pduSender(hex, num, sizeof(num));
    inLogAdd(IK_SMS, num, 0, (uint16_t)strlen(hex));
  }
  Serial.printf_P(PSTR("[inbox] %s %s, %u waiting\n"), dlr ? "delivery report" : "SMS",
                ok ? "queued" : "NOT SAVED", (unsigned)inboxCount);
  return ok;
}

void callStart() {
  callActive = true;
  callStartUtc = nowUtc();
  callStartMs = millis();
  callLastRingMs = callStartMs;
  callRings = 0;
  callFrom[0] = '\0';
}

// `hungUp`: NO CARRIER now; otherwise the ringing stopped (forwarded, or the caller gave up).
void callEnd(bool hungUp) {
  if (!callActive) return;
  callActive = false;
  uint32_t endMs = hungUp ? millis() : callLastRingMs;
  uint32_t end = callStartUtc ? callStartUtc + (endMs - callStartMs) / 1000UL : 0;
  if (callRings == 0) callRings = 1;
  char line[96];
  bool ok = simp::encodeCallItem(line, sizeof(line), callStartUtc, end, callFrom, callRings) > 0 && inboxAppend(line);
  inLogAdd(IK_CALL, callFrom, callRings, 0);
  char masked[12];
  maskAny(callFrom, masked, sizeof(masked));
  Serial.printf_P(PSTR("[call] from %s, %u ring(s), %s, %s\n"), masked, (unsigned)callRings,
                hungUp ? "hung up" : "stopped ringing", ok ? "queued" : "NOT SAVED");
}

void callTick() {
  if (callActive && millis() - callLastRingMs > CALL_IDLE_MS) callEnd(false);
}

// The PDU line after +CMGR / +CMT / +CDS.
void simPduLine(PduNext pn, const char *hex) {
  if (pn == PN_SKIP) return;
  if (simLineOver || !simp::pduLengthOk(hex, pduNextLen)) {
    Serial.printf_P(PSTR("[inbox] %s PDU damaged on the UART (%u chars, len %d): dropped\n"),
                  pn == PN_CDS ? "report" : "SMS", (unsigned)strlen(hex), pduNextLen);
    return;  // a damaged +CMGR read stays on the SIM: the next sweep reads it again
  }
  bool dlr = pn == PN_CDS || simp::pduMti(hex) == 2;
  bool ok = inboundPdu(dlr, hex);
  if (pn == PN_CMGR && ok && simReadIdx >= 0) idxSet(simToDelete, simReadIdx);
}

// After any SIM restart: the call is over, and storage is swept again once READY.
void simPhoneReset() {
  callEnd(false);
  pduNext = PN_NONE;
  simReadIdx = -1;
  memset(simToRead, 0, sizeof(simToRead));
  memset(simToDelete, 0, sizeof(simToDelete));
}

// ---------------------------------------------------------------------------
// SIM800L: non-blocking AT engine. One command in flight; replies are read line by
// line every loop() pass. AT+CMGS streams its PDU a few bytes per pass.
// ---------------------------------------------------------------------------
bool atEnqueue(const char *cmd, AtTag tag, uint16_t timeoutMs) {
  if (atCount >= AT_QUEUE_N) return false;
  AtReq &r = atQueue[(atHead + atCount) % AT_QUEUE_N];
  snprintf_P(r.cmd, sizeof(r.cmd), PSTR("%s"), cmd);
  r.tag = tag;
  r.timeoutMs = timeoutMs;
  atCount++;
  return true;
}

bool atIdle() { return !atBusy && atCount == 0; }

void atClear() {
  atCount = 0;
  atBusy = false;
  cmgsStage = 0;
}

void simStartProbe() {
  simPhase = SP_PROBE;
  simPhaseMs = millis();
  simProbeOk = false;
  simLastProbeMs = 0;
}

void simDoReset() {
#if SIM_ENABLED
  Serial.println(F("[sim] hardware reset (RST low 200 ms)"));
  digitalWrite(SIM_RST_PIN, LOW);
#endif
  simPhase = SP_RESET;
  simPhaseMs = millis();
  simRestarts++;
}

// Restart the modem. `manual` (console, web page) resets at once; automatic
// restarts back off 0, 5, 10, 20, 30 min so a missing modem stays quiet.
void simRequestRestart(const char *why, bool manual) {
#if SIM_ENABLED
  uint32_t now = millis();
  Serial.printf_P(PSTR("[sim] restart: %s\n"), why);
  if (job.active) smsJobFinish(false, "SIM restarted");
  if (balPending) balanceFinish(false, "SIM restarted");
  atClear();
  cusdCollecting = false;
  simLineLen = 0;
  simPhoneReset();
  snprintf_P(simState, sizeof(simState), PSTR("UNKNOWN"));
  snprintf_P(simReg, sizeof(simReg), PSTR("unknown"));
  simCsq = 99;
  if (manual) {
    simAutoRestarts = 0;
    simDoReset();
    return;
  }
  snprintf_P(simLastError, sizeof(simLastError), PSTR("%s"), why);
  uint32_t gap = 0;
  if (simAutoRestarts > 0) {
    gap = simAutoRestarts > 3 ? SIM_AUTO_GAP_MAX_MS : SIM_AUTO_GAP_MS << (simAutoRestarts - 1);
    if (gap > SIM_AUTO_GAP_MAX_MS) gap = SIM_AUTO_GAP_MAX_MS;
  }
  if (simAutoRestarts < 255) simAutoRestarts++;
  simLastAutoRestartMs = now;
  if (gap > 0) {
    simPhase = SP_DOWN;
    simDownUntilMs = now + gap;
    Serial.printf_P(PSTR("[sim] next restart in %lu min\n"), (unsigned long)(gap / 60000UL));
    return;
  }
  simDoReset();
#else
  (void)why;
  (void)manual;
#endif
}

void simStartInit() {
  Serial.println(F("[sim] modem answers, initialising"));
  simPhase = SP_INIT;
  simPhaseMs = millis();
  simCltsNeedSave = false;
  atEnqueue("ATE0", AT_PLAIN, 2000);
  atEnqueue("AT+CMEE=2", AT_PLAIN, 2000);
  atEnqueue("AT+CMGF=0", AT_PLAIN, 2000);
  atEnqueue("AT+CSCS=\"GSM\"", AT_PLAIN, 2000);
  atEnqueue("AT+CLTS?", AT_CLTS_Q, 2000);
  atEnqueue("AT+CLTS=1", AT_PLAIN, 2000);
  atEnqueue("AT+COPS=3,0", AT_PLAIN, 3000);
  atEnqueue("AT+CPIN?", AT_CPIN, 5000);
  atEnqueue("AT+CSQ", AT_CSQ, 3000);
  atEnqueue("AT+CREG?", AT_CREG, 3000);
  atEnqueue("AT+COPS?", AT_COPS, 5000);
  atEnqueue("AT", AT_INIT_LAST, 2000);
}

void simEnterReady() {
  uint32_t now = millis();
  simPhase = SP_READY;
  simRegOkMs = now;
  simLastPollMs = now;
  simLastCclkMs = 0;
  simTimeoutStreak = 0;
  if (simCltsNeedSave) {
    // Network time (NITZ) is only taken at registration: it works after the next restart.
    atEnqueue("AT&W", AT_PLAIN, 3000);
    Serial.println(F("[sim] AT+CLTS=1 saved; network time arrives after the next SIM restart"));
  }
  // Phone: caller id, new-SMS index + delivery reports as unsolicited lines, SIM storage.
  atEnqueue("AT+CLIP=1", AT_PLAIN, 3000);
  atEnqueue("AT+CNMI=2,1,0,1,0", AT_PLAIN, 3000);
  atEnqueue("AT+CPMS=\"SM\",\"SM\",\"SM\"", AT_PLAIN, 5000);
  simSweepDue = true;  // then AT+CMGL=4 picks up what arrived while we were away
  Serial.printf_P(PSTR("[sim] ready: SIM %s, %s, operator %s, csq %d\n"), simState, simReg,
                simOperator[0] ? simOperator : "-", simCsq);
}

void setOperator(const char *raw) {
  char up[24];
  size_t n = 0;
  for (; raw[n] && raw[n] != '"' && n < sizeof(up) - 1; n++) up[n] = (char)toupper((unsigned char)raw[n]);
  up[n] = '\0';
  const char *name = nullptr;
  if (strstr(up, "NCELL") || strcmp(up, "42902") == 0) name = "Ncell";
  else if (startsWith(up, "NT") || strstr(up, "NEPAL") || strstr(up, "NAMASTE") || strcmp(up, "42901") == 0) name = "NTC";
  else if (strstr(up, "SMART") || strcmp(up, "42904") == 0) name = "Smart";
  if (name) snprintf_P(simOperator, sizeof(simOperator), PSTR("%s"), name);
  else {
    char tmp[24];
    memcpy(tmp, raw, n);
    tmp[n] = '\0';
    copyText(simOperator, sizeof(simOperator), tmp, sizeof(simOperator) - 1);
  }
}

void setCpin(const char *v) {
  const char *s = "ERROR";
  if (startsWith(v, "READY")) s = "READY";
  else if (containsNoCase(v, "not inserted")) s = "NOT INSERTED";
  else if (strstr(v, "PIN") || strstr(v, "PUK")) s = "SIM PIN";
  if (strcmp(simState, s) != 0) Serial.printf_P(PSTR("[sim] SIM %s\n"), s);
  snprintf_P(simState, sizeof(simState), PSTR("%s"), s);
}

void setReg(int stat) {
  const char *r = "unknown";
  switch (stat) {
    case 1: r = "home"; break;
    case 2: r = "searching"; break;
    case 3: r = "denied"; break;
    case 5: r = "roaming"; break;
    default: break;
  }
  if (strcmp(simReg, r) != 0) Serial.printf_P(PSTR("[sim] registration %s\n"), r);
  snprintf_P(simReg, sizeof(simReg), PSTR("%s"), r);
}

// +CCLK: "yy/MM/dd,hh:mm:ss+zz" (zz = quarter hours)
void parseCclk(const char *line) {
  const char *q = strchr(line, '"');
  if (!q) return;
  int yy, mo, dd, hh, mi, ss, zz;
  char sign;
  if (sscanf(q + 1, "%d/%d/%d,%d:%d:%d%c%d", &yy, &mo, &dd, &hh, &mi, &ss, &sign, &zz) != 8) return;
  if (yy < 24 || mo < 1 || mo > 12 || dd < 1 || dd > 31 || hh > 23 || mi > 59 || ss > 59) return;
  long days = ymdToDays((uint32_t)(2000 + yy) * 10000UL + (uint32_t)mo * 100UL + (uint32_t)dd);
  int32_t tz = (sign == '-' ? -zz : zz) * 900;
  uint32_t utc = (uint32_t)days * 86400UL + (uint32_t)hh * 3600UL + (uint32_t)mi * 60UL + (uint32_t)ss - (uint32_t)tz;
  setClockFrom(CLK_GSM, utc);
}

void balanceFinish(bool ok, const char *text) {
  bool wasPending = balPending;
  balPending = false;
  cusdCollecting = false;
  if (ok) {
    copyUtf8(simBalance, sizeof(simBalance), text);
    simBalanceMs = millis();
    simBalanceLocal = localSecs();
    balanceDirty = true;
    Serial.printf_P(PSTR("[sim] balance: %s\n"), simBalance);
  } else {
    Serial.printf_P(PSTR("[sim] balance check failed: %s\n"), text);
  }
  if (!wasPending) return;
  if (balOrigin == SO_COMMAND && devCmdStage == 1 && devCmdIdx < devCmdCount &&
      devCmds[devCmdIdx].kind == DC_CHECK_BALANCE) {
    devCmdOk = ok;
    copyUtf8(devCmdResult, sizeof(devCmdResult), text);
    devCmdStage = 2;
  } else if (balOrigin == SO_LOCAL) {
    snprintf_P(simActionText, sizeof(simActionText), PSTR("Balance: %s"), ok ? "updated" : text);
  }
}

void cusdFinish() {
  cusdCollecting = false;
  int dcs = 15;
  char *lq = strrchr(cusdBuf, '"');
  if (lq) {
    *lq = '\0';
    const char *c = strchr(lq + 1, ',');
    if (c) dcs = atoi(c + 1);
  }
  char text[164];
  if (dcs == 72 || dcs == 8 || looksUcs2Hex(cusdBuf)) ucs2HexToUtf8(cusdBuf, text, sizeof(text));
  else copyUtf8(text, sizeof(text), cusdBuf);
  if (balPending || text[0]) balanceFinish(text[0] != '\0', text[0] ? text : "empty USSD reply");
}

void cusdAppend(const char *s) {
  size_t n = strlen(s);
  if (cusdLen + n >= sizeof(cusdBuf)) n = sizeof(cusdBuf) - 1 - cusdLen;
  memcpy(cusdBuf + cusdLen, s, n);
  cusdLen += n;
  cusdBuf[cusdLen] = '\0';
}

// +CUSD: <m>[,"<text>"[,<dcs>]] -- the text may run over several lines.
void cusdStart(const char *line) {
  int mode = atoi(line + 6);
  const char *q = strchr(line, '"');
  cusdLen = 0;
  cusdBuf[0] = '\0';
  if (mode == 1) atEnqueue("AT+CUSD=2", AT_PLAIN, 3000);  // close a session that wants a reply
  if (!q) {
    if (balPending) balanceFinish(false, mode == 4 ? "USSD not supported" : (mode == 2 ? "USSD ended by the network" : "USSD reply without text"));
    return;
  }
  cusdAppend(q + 1);
  if (strchr(q + 1, '"')) cusdFinish();
  else cusdCollecting = true;
}

void smsPartDone(bool ok, const char *err);

void atDone(const AtReq &c, bool ok, const char *err) {
  switch (c.tag) {
    case AT_PROBE:
      if (ok) simProbeOk = true;
      break;
    case AT_INIT_LAST:
      if (ok) simEnterReady();
      else simRequestRestart("init failed", false);
      break;
    case AT_CPIN:
      if (!ok && strcmp(err, "timeout") != 0) setCpin(err);
      break;
    case AT_CUSD:
      if (!ok) balanceFinish(false, err);
      break;
    case AT_CMGS:
      smsPartDone(ok, err);
      break;
    case AT_CMGR:
      simReadIdx = -1;
      if (!ok) Serial.printf_P(PSTR("[sim] %s -> %s\n"), c.cmd, err);
      break;
    case AT_CCFC:
      ccfcDone(ok, err);
      break;
    case AT_CSCA:
    case AT_CSCA_SET:
      cscaDone(c.tag, ok, err);
      break;
    default:
      if (!ok) Serial.printf_P(PSTR("[sim] %s -> %s\n"), c.cmd, err);
      break;
  }
}

void atFinal(bool ok, const char *text) {
  if (!atBusy) return;
  AtReq c = atCur;
  atBusy = false;
  cmgsStage = 0;
  simTimeoutStreak = 0;
  atDone(c, ok, text);
}

void atTimeout() {
#if SIM_ENABLED
  AtReq c = atCur;
  atBusy = false;
  if (c.tag == AT_CMGS && cmgsStage == 1) simSerial.write((uint8_t)0x1B);  // cancel the prompt
  bool prompt = c.tag == AT_CMGS && cmgsStage == 1;
  cmgsStage = 0;
  if (c.tag != AT_PROBE) {
    Serial.printf_P(PSTR("[sim] timeout: %s\n"), c.cmd);
    simTimeoutStreak++;
  }
  atDone(c, false, prompt ? "no > prompt" : (c.tag == AT_CMGS ? "no +CMGS reply" : "timeout"));
  if (simTimeoutStreak >= SIM_TIMEOUTS_RESTART) {
    simTimeoutStreak = 0;
    simRequestRestart("3 AT timeouts in a row", false);
  }
#endif
}

void simOnLine(char *line) {
  while (*line == ' ') line++;
  size_t n = strlen(line);
  while (n > 0 && line[n - 1] == ' ') line[--n] = '\0';
  if (n == 0) return;
#ifdef SIM_DEBUG
  Serial.printf_P(PSTR("[sim<] %s\n"), line);
#endif
  if (pduNext != PN_NONE) {
    PduNext pn = pduNext;
    pduNext = PN_NONE;
    if (simLineOver || simp::isHexPdu(line)) {
      simPduLine(pn, line);
      return;
    }
    // not a PDU (OK, ERROR, an unsolicited line): handled below
  }
  if (cusdCollecting) {
    if (strcmp(line, "OK") != 0 && strcmp(line, "ERROR") != 0) {
      cusdAppend(" ");
      cusdAppend(line);
      if (strchr(line, '"') || cusdLen >= sizeof(cusdBuf) - 2) cusdFinish();
      return;
    }
    cusdFinish();
  }
  if (startsWith(line, "AT")) return;  // command echo before ATE0
  if (strcmp(line, "OK") == 0) { atFinal(true, ""); return; }
  if (strcmp(line, "ERROR") == 0 || startsWith(line, "+CME ERROR") || startsWith(line, "+CMS ERROR")) {
    atFinal(false, line);
    return;
  }
  if (startsWith(line, "+CSQ:")) {
    int v = atoi(line + 5);
    simCsq = (v >= 0 && v <= 31) ? v : 99;
  } else if (startsWith(line, "+CREG:")) {
    const char *comma = strchr(line, ',');
    setReg(atoi(comma ? comma + 1 : line + 6));
  } else if (startsWith(line, "+COPS:")) {
    const char *q = strchr(line, '"');
    if (q) setOperator(q + 1);
    else simOperator[0] = '\0';
  } else if (startsWith(line, "+CPIN:")) {
    const char *v = line + 6;
    while (*v == ' ') v++;
    setCpin(v);
  } else if (startsWith(line, "+CCLK:")) {
    parseCclk(line);
  } else if (startsWith(line, "+CLTS:")) {
    if (atoi(line + 6) == 0) simCltsNeedSave = true;
  } else if (startsWith(line, "+CUSD:")) {
    cusdStart(line);
  } else if (startsWith(line, "+CMGS:")) {
    lastCmgsRef = atoi(line + 6);
  } else if (startsWith(line, "*PSUTTZ") || startsWith(line, "DST:") || startsWith(line, "+CTZV")) {
    simLastCclkMs = 0;  // network time arrived: read it on the next idle pass
  } else if (strcmp(line, "SMS Ready") == 0) {
    simSmsReadySeen = true;
    if (simPhase == SP_READY || simPhase == SP_INIT) {
      snprintf_P(simLastError, sizeof(simLastError), PSTR("modem restarted by itself (supply too weak?)"));
      Serial.println(F("[sim] modem restarted by itself, re-initialising"));
      if (job.active) smsJobFinish(false, "SIM restarted");
      if (balPending) balanceFinish(false, "SIM restarted");
      atClear();
      simPhoneReset();
      simStartProbe();
    }
  } else if (strstr(line, "UNDER-VOLTAGE") || strstr(line, "OVER-VOLTAGE")) {
    snprintf_P(simLastError, sizeof(simLastError), PSTR("%.40s: check the 4.0 V supply"), line);
    Serial.printf_P(PSTR("[sim] %s\n"), line);
  } else if (strcmp(line, "NORMAL POWER DOWN") == 0 || strstr(line, "POWER DOWN")) {
    Serial.printf_P(PSTR("[sim] %s\n"), line);
    simRequestRestart("modem powered down", false);
  } else if (startsWith(line, "+CMGL:")) {
    int idx, stat, len;
    if (simp::parseCmgl(line, idx, stat, len) && (stat == 0 || stat == 1)) idxSet(simToRead, idx);
    pduNext = PN_SKIP;  // read again one at a time with AT+CMGR (saved, then deleted)
  } else if (startsWith(line, "+CMGR:")) {
    int stat = 0, len = 0;
    simp::parseCmgr(line, stat, len);
    pduNext = ((stat == 0 || stat == 1) && atBusy && atCur.tag == AT_CMGR) ? PN_CMGR : PN_SKIP;
    pduNextLen = len;
  } else if (startsWith(line, "+CMTI:")) {
    int idx = simp::parseCmti(line);
    if (idx >= 0) idxSet(simToRead, idx);
    else simSweepDue = true;
  } else if (startsWith(line, "+CMT:")) {
    pduNext = PN_CMT;
    pduNextLen = simp::parseLenTail(line);
  } else if (startsWith(line, "+CDS:")) {
    pduNext = PN_CDS;
    pduNextLen = simp::parseLenTail(line);
  } else if (startsWith(line, "+CCFC:")) {
    simp::CcfcLine l;
    if (simp::parseCcfc(line, l)) ccfcAgg.add(l);
  } else if (startsWith(line, "+CSCA:")) {
    simp::parseCsca(line, smscRead, sizeof(smscRead));
  } else if (startsWith(line, "+CLIP:")) {
    // Caller id after each RING. Calls are never answered: the network forwards them.
    if (!callActive) callStart();
    callLastRingMs = millis();
    char num[24];
    if (simp::parseClip(line, num, sizeof(num)) && num[0] && !callFrom[0]) {
      snprintf_P(callFrom, sizeof(callFrom), PSTR("%s"), num);
      char masked[12];
      maskAny(callFrom, masked, sizeof(masked));
      Serial.printf_P(PSTR("[call] ringing: %s\n"), masked);
    }
  } else if (strcmp(line, "RING") == 0) {
    if (!callActive) callStart();
    if (callRings < 255) callRings++;
    callLastRingMs = millis();
  } else if (strcmp(line, "NO CARRIER") == 0) {
    callEnd(true);
  }
}

void simReadSerial() {
#if SIM_ENABLED
  int budget = 160;
  while (budget-- > 0 && simSerial.available() > 0) {
    int c = simSerial.read();
    if (c < 0) break;
    if (c == '\r') continue;
    if (c == '\n') {
      if (simLineLen > 0) {
        simLine[simLineLen] = '\0';
        simLineLen = 0;
        simOnLine(simLine);
      }
      simLineOver = false;
      continue;
    }
    if (c == '>' && simLineLen == 0 && atBusy && atCur.tag == AT_CMGS && cmgsStage == 1) {
      cmgsStage = 2;
      cmgsPos = 0;
      atSentMs = millis();
      continue;
    }
    if (c < 0x20 || c == 0x7F || c == 0xFF) continue;  // line noise, e.g. at modem power-up
    if (simLineLen < SIM_LINE_MAX) simLine[simLineLen++] = (char)c;
    else simLineOver = true;
  }
#endif
}

void atService() {
#if SIM_ENABLED
  uint32_t now = millis();
  if (atBusy) {
    if (atCur.tag == AT_CMGS && cmgsStage == 2) {
      size_t len = strlen(pduHex);
      size_t n = len - cmgsPos;
      if (n > SIM_TX_CHUNK) n = SIM_TX_CHUNK;
      simSerial.write((const uint8_t *)pduHex + cmgsPos, n);
      cmgsPos += n;
      if (cmgsPos >= len) {
        simSerial.write((uint8_t)0x1A);  // Ctrl-Z: send
        cmgsStage = 3;
        atSentMs = now;
      }
      return;
    }
    uint32_t limit = atCur.tag == AT_CMGS ? (cmgsStage == 1 ? SMS_PROMPT_MS : SMS_PART_MS) : atCur.timeoutMs;
    if (now - atSentMs >= limit) atTimeout();
    return;
  }
  if (atCount == 0) return;
  atCur = atQueue[atHead];
  atHead = (atHead + 1) % AT_QUEUE_N;
  atCount--;
  simSerial.write((const uint8_t *)atCur.cmd, strlen(atCur.cmd));
  simSerial.write((uint8_t)'\r');
  atBusy = true;
  atSentMs = millis();
  if (atCur.tag == AT_CMGS) {
    cmgsStage = 1;
    lastCmgsRef = -1;
  }
#endif
}

void simReadyTick(uint32_t now) {
  if (simRegistered()) {
    simRegOkMs = now;
    simAutoRestarts = 0;
  } else if (now - simRegOkMs > SIM_UNREG_RESTART_MS && !job.active) {
    simRequestRestart("not registered for 5 min", false);
    return;
  }
  if (!atIdle() || job.active) return;
  // Inbound SMS: delete what is saved, read what is new, sweep now and then. Not right
  // after a tap: a LittleFS write is a few ms the door should not wait for.
  if (quietForSim()) {
    char cmd[20];
    int i = idxFirst(simToDelete);
    if (i >= 0) {
      idxClear(simToDelete, i);
      snprintf_P(cmd, sizeof(cmd), PSTR("AT+CMGD=%d"), i);
      atEnqueue(cmd, AT_CMGD, 5000);
      return;
    }
    i = idxFirst(simToRead);
    if (i >= 0) {
      idxClear(simToRead, i);
      simReadIdx = i;
      snprintf_P(cmd, sizeof(cmd), PSTR("AT+CMGR=%d"), i);
      atEnqueue(cmd, AT_CMGR, 5000);
      return;
    }
    if (simSweepDue || now - simLastSweepMs >= SIM_SWEEP_MS) {
      simSweepDue = false;
      simLastSweepMs = now;
      atEnqueue("AT+CMGL=4", AT_CMGL, SIM_CMGL_MS);
      return;
    }
  }
  if (simClockNeedsSet && ntpEverSynced) {
    // Keep the modem clock right too: it then carries the time over an ESP reboot without WiFi.
    simClockNeedsSet = false;
    struct tm t;
    splitLocal(localSecs(), t);
    char cmd[44];
    snprintf_P(cmd, sizeof(cmd), PSTR("AT+CCLK=\"%02d/%02d/%02d,%02d:%02d:%02d+23\""), t.tm_year % 100,
             t.tm_mon + 1, t.tm_mday, t.tm_hour, t.tm_min, t.tm_sec);
    atEnqueue(cmd, AT_PLAIN, 3000);
    return;
  }
  if (!ntpEverSynced && (simLastCclkMs == 0 || now - simLastCclkMs >= 30000UL)) {
    simLastCclkMs = now;
    atEnqueue("AT+CCLK?", AT_CCLK, 3000);
    return;
  }
  if (now - simLastPollMs >= SIM_POLL_MS) {
    simLastPollMs = now;
    atEnqueue("AT+CPIN?", AT_CPIN, 5000);
    atEnqueue("AT+CSQ", AT_CSQ, 3000);
    atEnqueue("AT+CREG?", AT_CREG, 3000);
    atEnqueue("AT+COPS?", AT_COPS, 5000);
  }
}

void simTick() {
#if SIM_ENABLED
  simReadSerial();
  uint32_t now = millis();
  switch (simPhase) {
    case SP_DOWN:
      if ((int32_t)(now - simDownUntilMs) >= 0) simDoReset();
      break;
    case SP_RESET:
      if (now - simPhaseMs >= SIM_RST_PULSE_MS) {
        digitalWrite(SIM_RST_PIN, HIGH);
        simPhase = SP_BOOT;
        simPhaseMs = now;
        simSmsReadySeen = false;
      }
      break;
    case SP_BOOT:
      if (simSmsReadySeen || now - simPhaseMs >= SIM_BOOT_WAIT_MS) simStartProbe();
      break;
    case SP_PROBE:
      if (simProbeOk) { simStartInit(); break; }
      if (now - simPhaseMs >= SIM_PROBE_MS) {
        simRequestRestart("modem not answering (power, wiring?)", false);
        break;
      }
      if (atIdle() && now - simLastProbeMs >= 1000UL) {
        simLastProbeMs = now;
        atEnqueue("AT", AT_PROBE, 900);
      }
      break;
    case SP_READY:
      simReadyTick(now);
      break;
    default:
      break;
  }
  if (balPending && now - balStartMs > SIM_CUSD_WAIT_MS) balanceFinish(false, "no USSD reply");
  callTick();
  atService();
#endif
}

// Balance by USSD: the code from the server's balance_ussd, else SIM_BALANCE_USSD.
bool startBalance(SmsOrigin origin, char *why, size_t whySize) {
  const char *code = gwBalanceUssd[0] ? gwBalanceUssd : SIM_BALANCE_USSD;
  if (!validUssd(code)) { snprintf_P(why, whySize, PSTR("no balance code: set it in the console (SMS routing)")); return false; }
  if (simPhase != SP_READY) { snprintf_P(why, whySize, PSTR("SIM not ready (%s)"), simPhaseName()); return false; }
  if (balPending) { snprintf_P(why, whySize, PSTR("a balance check is already running")); return false; }
  char cmd[44];
  snprintf_P(cmd, sizeof(cmd), PSTR("AT+CUSD=1,\"%s\",15"), code);
  if (!atEnqueue(cmd, AT_CUSD, 25000)) { snprintf_P(why, whySize, PSTR("modem busy, try again")); return false; }
  balPending = true;
  balOrigin = origin;
  balStartMs = millis();
  cusdCollecting = false;
  Serial.printf_P(PSTR("[sim] balance check %s\n"), code);
  return true;
}

// ---------------------------------------------------------------------------
// SMS sending (PDU mode), one message at a time
// ---------------------------------------------------------------------------
void freeMsg(SmsMsg &m) {
  if (m.body) free(m.body);
  m.body = nullptr;
}

void addPendingResult(const char *id, bool ok, uint8_t parts, const char *ref, const char *err) {
  if (pendingCount >= SMS_PENDING_MAX) {
    Serial.println(F("[sms] report list full: result dropped (the server re-queues it)"));
    return;
  }
  SmsResult &r = pendingRes[pendingCount++];
  memset(&r, 0, sizeof(r));
  snprintf_P(r.id, sizeof(r.id), PSTR("%s"), id);
  r.ok = ok;
  r.parts = parts;
  snprintf_P(r.ref, sizeof(r.ref), PSTR("%s"), ref ? ref : "");
  snprintf_P(r.err, sizeof(r.err), PSTR("%s"), err ? err : "");
}

// The operator refused the send itself (not the number, not the modem): GSM 04.11
// RP causes 38/41/42/47 and SIM800 331/332, in words (AT+CMEE=2) or as numbers.
bool containsCiP(const char *s, PGM_P needle) {
  size_t n = strlen_P(needle);
  for (; s && *s; s++) if (strncasecmp_P(s, needle, n) == 0) return true;
  return false;
}

bool smsErrIsNetwork(const char *err) {
  return containsCiP(err, PSTR("network out of order")) || containsCiP(err, PSTR("temporary failure")) ||
         containsCiP(err, PSTR("congestion")) || containsCiP(err, PSTR("resources unavailable")) ||
         containsCiP(err, PSTR("no network service")) || containsCiP(err, PSTR("network timeout")) ||
         containsCiP(err, PSTR("CMS ERROR: 38")) || containsCiP(err, PSTR("CMS ERROR: 41")) ||
         containsCiP(err, PSTR("CMS ERROR: 42")) || containsCiP(err, PSTR("CMS ERROR: 47")) ||
         containsCiP(err, PSTR("CMS ERROR: 331")) || containsCiP(err, PSTR("CMS ERROR: 332"));
}

bool netPaused() {
  if (netPauseUntilMs == 0) return false;
  if ((int32_t)(millis() - netPauseUntilMs) >= 0) {
    netPauseUntilMs = 0;
    Serial.println(F("[sms] network pause over: sending again"));
    gwClaimWanted = true;
    return false;
  }
  return true;
}

uint32_t netPauseLeftS() {
  return netPaused() ? (netPauseUntilMs - millis()) / 1000UL + 1 : 0;
}

void smsJobFinish(bool ok, const char *err) {
  if (!job.active) return;
  char masked[12];
  maskNumber(job.msg.to, masked, sizeof(masked));
  SmsLog &l = smsLog[smsLogHead];
  l.localSecs = localSecs();
  snprintf_P(l.to, sizeof(l.to), PSTR("%s"), masked);
  l.parts = ok ? job.plan.parts : job.part;
  l.ok = ok;
  l.origin = job.origin;
  snprintf_P(l.err, sizeof(l.err), PSTR("%s"), ok ? "" : err);
  smsLogHead = (smsLogHead + 1) % SMS_LOG_N;
  if (smsLogCount < SMS_LOG_N) smsLogCount++;
  if (ok) Serial.printf_P(PSTR("[sms] sent to %s, %u part(s), ref %s\n"), masked, (unsigned)job.plan.parts, job.refs);
  else {
    Serial.printf_P(PSTR("[sms] FAILED to %s: %s\n"), masked, err);
    if (gwNetPauseMs > 0 && smsErrIsNetwork(err)) {
      netPauseUntilMs = millis() + gwNetPauseMs;
      if (netPauseUntilMs == 0) netPauseUntilMs = 1;
      snprintf_P(simLastError, sizeof(simLastError), PSTR("Network refused SMS; paused %lu min: %.24s"),
                 (unsigned long)(gwNetPauseMs / 60000UL), err);
      Serial.printf_P(PSTR("[sms] network refused: no SIM work for %lu min\n"), (unsigned long)(gwNetPauseMs / 60000UL));
      gwLastHbMs = 0;  // tell the console now
    } else {
      snprintf_P(simLastError, sizeof(simLastError), PSTR("SMS: %.58s"), err);
    }
  }
  // A test that gets through proves the network takes SMS again.
  if (ok && job.origin != SO_SERVER && netPauseUntilMs != 0) {
    netPauseUntilMs = 0;
    Serial.println(F("[sms] test SMS went through: network pause lifted"));
    gwClaimWanted = true;
  }

  switch (job.origin) {
    case SO_SERVER:
      addPendingResult(job.msg.id, ok, ok ? job.plan.parts : job.part, job.refs, ok ? nullptr : err);
      break;
    case SO_COMMAND:
      devCmdOk = ok;
      if (ok) snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("sent to %s, %u part(s), ref %s"), masked, (unsigned)job.plan.parts, job.refs);
      else snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("%s"), err);
      devCmdStage = 2;
      break;
    default:
      if (ok) snprintf_P(simActionText, sizeof(simActionText), PSTR("Test SMS to %s sent (%u part(s), ref %s)"), masked, (unsigned)job.plan.parts, job.refs);
      else snprintf_P(simActionText, sizeof(simActionText), PSTR("Test SMS to %s failed: %.60s"), masked, err);
      break;
  }
  freeMsg(job.msg);
  job.active = false;
  job.partQueued = false;
  smsLastDoneMs = millis();
}

// Takes ownership of m.body.
void smsStartJob(SmsOrigin origin, SmsMsg &m) {
  memset(&job, 0, sizeof(job));
  job.active = true;
  job.origin = origin;
  job.msg = m;
  m.body = nullptr;
  job.plan = pdu::plan(job.msg.body ? job.msg.body : "", SMS_MAX_PARTS);
  if (job.plan.parts == 0) {
    smsJobFinish(false, job.plan.units ? "too long for the SIM" : "empty text");
    return;
  }
  if (job.plan.parts > 1) job.cref = ++smsConcatRef;
  char masked[12];
  maskNumber(job.msg.to, masked, sizeof(masked));
  Serial.printf_P(PSTR("[sms] sending to %s: %u part(s), %s, heap %lu\n"), masked, (unsigned)job.plan.parts,
                job.plan.enc == pdu::ENC_GSM7 ? "GSM-7" : "UCS2", (unsigned long)ESP.getFreeHeap());
}

void smsPartDone(bool ok, const char *err) {
  if (!job.active) return;
  job.partQueued = false;
  if (!ok) {
    char e[64];
    if (job.plan.parts > 1) snprintf_P(e, sizeof(e), PSTR("part %u/%u: %s"), (unsigned)(job.part + 1), (unsigned)job.plan.parts, err);
    else snprintf_P(e, sizeof(e), PSTR("%s"), err);
    smsJobFinish(false, e);
    return;
  }
  if (lastCmgsRef >= 0) {
    size_t used = strlen(job.refs);
    snprintf(job.refs + used, sizeof(job.refs) - used, "%s%d", used ? "," : "", lastCmgsRef);
  }
  job.part++;
  smsLastPartMs = millis();
  if (job.part >= job.plan.parts) smsJobFinish(true, "");
}

void smsEngineTick() {
  if (!job.active || job.partQueued) return;
  if (simPhase != SP_READY) { smsJobFinish(false, "SIM not ready"); return; }
  if (job.part > 0 && millis() - smsLastPartMs < gwSendGapMs) return;  // the gap between parts too
  int len = pdu::buildPart(job.msg.to, job.msg.body, job.plan, job.part, job.cref, pduHex, sizeof(pduHex),
                           gwDeliveryReports);
  if (len <= 0) { smsJobFinish(false, "PDU encoding failed"); return; }
  char cmd[20];
  snprintf_P(cmd, sizeof(cmd), PSTR("AT+CMGS=%d"), len);
  if (!atEnqueue(cmd, AT_CMGS, 0)) return;  // queue full: next pass
  job.partQueued = true;
}

bool quietForSim() {
  return !relayActive && (lastUidMs == 0 || millis() - lastUidMs >= BG_QUIET_AFTER_TAP_MS);
}

// Picks the next message: the local test first, then the claimed server messages.
void smsDispatchTick() {
  if (job.active) return;
  uint32_t now = millis();
  if (localTestPending) {
    if (relayActive) return;
    if (smsLastDoneMs != 0 && now - smsLastDoneMs < SMS_PACE_MS) return;
    localTestPending = false;
    if (simPhase != SP_READY) {
      snprintf_P(simActionText, sizeof(simActionText), PSTR("Test SMS not sent: SIM %s"), simPhaseName());
      freeMsg(localTest);
      return;
    }
    smsStartJob(SO_LOCAL, localTest);
    return;
  }
  if (devCmdCount > 0 && devCmdIdx < devCmdCount && devCmds[devCmdIdx].kind == DC_TEST_SMS && devCmdStage == 0) {
    return;  // the console's test SMS goes next
  }
  if (claimedIdx < claimedCount) {
    SmsMsg &m = claimed[claimedIdx];
    const char *why = nullptr;
    if (settings.smsPaused) why = "paused on the device";
    else if (netPaused()) why = "SIM paused after the network refused an SMS";
    else if (!simCanSend()) why = "SIM not ready";
    else if (now - claimAtMs > SMS_CLAIM_STALE_MS) why = "not started within 8 min";
    if (why) {
      addPendingResult(m.id, false, 0, "", why);
      freeMsg(m);
      claimedIdx++;
      return;
    }
    if (!quietForSim() || pendingCount >= SMS_PENDING_MAX) return;
    if (smsLastDoneMs != 0 && now - smsLastDoneMs < gwSendGapMs) return;
    claimedIdx++;
    smsStartJob(SO_SERVER, m);
    return;
  }
  if (claimedCount > 0) {
    claimedCount = 0;
    claimedIdx = 0;
    if (claimFull) gwClaimWanted = true;  // a full batch: there may be more waiting
  }
}

// ---------------------------------------------------------------------------
// Console commands (device_commands), run one at a time
// ---------------------------------------------------------------------------
void devCmdNext() {
  if (devCmdIdx < devCmdCount) {
    if (devCmds[devCmdIdx].body) free(devCmds[devCmdIdx].body);
    devCmds[devCmdIdx].body = nullptr;
    devCmdIdx++;
  }
  devCmdStage = 0;
  devCmdPostFails = 0;
  if (devCmdIdx >= devCmdCount) {
    devCmdCount = 0;
    devCmdIdx = 0;
  }
  if (rebootAfterDone) rebootAtMs = millis() + 500;  // loop() waits for the relay to close
}

void devCmdTick() {
  if (devCmdIdx >= devCmdCount) return;
  DevCmd &c = devCmds[devCmdIdx];
  uint32_t now = millis();
  if (devCmdStage == 0) {
    devCmdStartMs = now;
    devCmdOk = false;
    devCmdResult[0] = '\0';
    switch (c.kind) {
      case DC_RESTART_SIM:
        devCmdStage = 1;
        simRequestRestart("console", true);
        break;
      case DC_RESTART_DEVICE:
        devCmdOk = true;
        snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("rebooting"));
        devCmdStage = 2;
        rebootAfterDone = true;
        break;
      case DC_CHECK_BALANCE: {
        char why[80];
        if (startBalance(SO_COMMAND, why, sizeof(why))) devCmdStage = 1;
        else { snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("%s"), why); devCmdStage = 2; }
        break;
      }
      case DC_TEST_SMS:
        if (job.active) return;  // after the message being sent
        if (!c.to[0]) { snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("invalid number")); devCmdStage = 2; break; }
        if (!c.body || !c.body[0]) { snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("empty text")); devCmdStage = 2; break; }
        if (!simCanSend()) {
          snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("SIM not ready: %s, SIM %s, %s"), simPhaseName(), simState, simReg);
          devCmdStage = 2;
          break;
        }
        {
          SmsMsg m;
          memset(&m, 0, sizeof(m));
          snprintf_P(m.id, sizeof(m.id), PSTR("%s"), c.id);
          snprintf_P(m.to, sizeof(m.to), PSTR("%s"), c.to);
          m.body = c.body;
          c.body = nullptr;
          devCmdStage = 1;
          smsStartJob(SO_COMMAND, m);  // may finish at once (stage 2)
        }
        break;
      case DC_SET_CF:
      case DC_CLEAR_CF:
      case DC_CHECK_CF: {
        if (c.kind == DC_SET_CF && !c.to[0]) { snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("invalid number")); devCmdStage = 2; break; }
        if (simPhase != SP_READY || !simRegistered()) {
          snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("SIM not ready: %s, SIM %s, %s"), simPhaseName(), simState, simReg);
          devCmdStage = 2;
          break;
        }
        char cmd[sizeof(AtReq::cmd)];
        if (c.kind == DC_SET_CF) snprintf_P(cmd, sizeof(cmd), PSTR("AT+CCFC=2,3,\"+%.13s\",145,1,%u"), c.to, (unsigned)c.afterSec);
        else snprintf_P(cmd, sizeof(cmd), PSTR("AT+CCFC=2,%c"), c.kind == DC_CLEAR_CF ? '4' : '2');
        ccfcAgg.reset();
        if (!atEnqueue(cmd, AT_CCFC, (uint16_t)SIM_CCFC_MS)) return;  // AT queue full: next pass
        devCmdStage = 1;
        Serial.printf_P(PSTR("[cmd] %s\n"), cmd);
        break;
      }
      case DC_CHECK_SMSC:
      case DC_SET_SMSC: {
        // An empty number here is one that failed validSmsc(): the SIM is not touched.
        if (c.kind == DC_SET_SMSC && !c.to[0]) { snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("invalid number")); devCmdStage = 2; break; }
        if (c.kind == DC_SET_SMSC && job.active) return;  // after the message being sent
        // No network needed: the address is stored on the SIM side.
        if (simPhase != SP_READY || strcmp(simState, "READY") != 0) {
          snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("SIM not ready: %s, SIM %s"), simPhaseName(), simState);
          devCmdStage = 2;
          break;
        }
        char cmd[sizeof(AtReq::cmd)];
        if (c.kind == DC_SET_SMSC) snprintf_P(cmd, sizeof(cmd), PSTR("AT+CSCA=\"+%.13s\",145"), c.to);
        else snprintf_P(cmd, sizeof(cmd), PSTR("AT+CSCA?"));
        smscRead[0] = '\0';
        if (!atEnqueue(cmd, c.kind == DC_SET_SMSC ? AT_CSCA_SET : AT_CSCA, (uint16_t)SIM_CSCA_MS)) return;  // AT queue full: next pass
        devCmdStage = 1;
        Serial.printf_P(PSTR("[cmd] %s\n"), cmd);
        break;
      }
      default:
        snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("unknown command"));
        devCmdStage = 2;
        break;
    }
    if (devCmdStage == 2) Serial.printf_P(PSTR("[cmd] %s: %s\n"), devCmdOk ? "ok" : "failed", devCmdResult);
    return;
  }
  if (devCmdStage == 1 && c.kind == DC_RESTART_SIM) {
    if (simPhase == SP_READY) {
      devCmdOk = true;
      snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("SIM restarted: %s, %s, %s, csq %d"), simState, simReg,
               simOperator[0] ? simOperator : "-", simCsq);
      devCmdStage = 2;
    } else if (now - devCmdStartMs > SIM_RESTART_CMD_MS) {
      snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("SIM did not answer after the restart (%s)"), simPhaseName());
      devCmdStage = 2;
    }
  }
  if (devCmdStage == 1 && (c.kind == DC_SET_CF || c.kind == DC_CLEAR_CF || c.kind == DC_CHECK_CF ||
                           c.kind == DC_CHECK_SMSC || c.kind == DC_SET_SMSC) &&
      now - devCmdStartMs > SIM_CCFC_MS + 15000UL) {
    // the SIM restarted with the command queued: no reply will come
    devCmdOk = false;
    snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("no reply from the modem (%s)"), simPhaseName());
    devCmdStage = 2;
  }
}

// AT+CCFC finished. Result text for the server: "on +9779812345678/15" or "off" when
// ok, else the modem's error.
void ccfcDone(bool ok, const char *err) {
  if (devCmdStage != 1 || devCmdIdx >= devCmdCount) return;
  const DevCmd &c = devCmds[devCmdIdx];
  if (c.kind != DC_SET_CF && c.kind != DC_CLEAR_CF && c.kind != DC_CHECK_CF) return;
  devCmdOk = ok;
  if (!ok) copyUtf8(devCmdResult, sizeof(devCmdResult), err[0] ? err : "modem error");
  else if (c.kind == DC_SET_CF) snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("on +%s/%u"), c.to, (unsigned)c.afterSec);
  else if (c.kind == DC_CLEAR_CF) snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("off"));
  else ccfcAgg.text(devCmdResult, sizeof(devCmdResult));
  devCmdStage = 2;
  Serial.printf_P(PSTR("[cmd] %s: %s\n"), ok ? "ok" : "failed", devCmdResult);
}

// AT+CSCA finished. check_smsc: one read. set_smsc: the write, then a read that must
// give the same number back. Result text: the address exactly as the modem returns it.
void cscaDone(AtTag tag, bool ok, const char *err) {
  if (devCmdStage != 1 || devCmdIdx >= devCmdCount) return;
  const DevCmd &c = devCmds[devCmdIdx];
  if (c.kind != DC_CHECK_SMSC && c.kind != DC_SET_SMSC) return;
  if (tag == AT_CSCA_SET && ok) {
    smscRead[0] = '\0';
    if (atEnqueue("AT+CSCA?", AT_CSCA, (uint16_t)SIM_CSCA_MS)) return;
    ok = false;
    err = "written, but not read back";
  }
  devCmdOk = false;
  if (!ok) {
    snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("%s failed: %s"), tag == AT_CSCA_SET ? "write" : "read",
               err[0] ? err : "modem error");
  } else if (!smscRead[0]) {
    snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("no SMS centre number in the reply"));
  } else if (c.kind == DC_SET_SMSC && (smscRead[0] != '+' || strcmp(smscRead + 1, c.to) != 0)) {
    snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("read back %s, not +%s"), smscRead, c.to);
  } else {
    devCmdOk = true;
    snprintf_P(devCmdResult, sizeof(devCmdResult), PSTR("%s"), smscRead);
  }
  devCmdStage = 2;
  Serial.printf_P(PSTR("[cmd] %s: %s\n"), devCmdOk ? "ok" : "failed", devCmdResult);
}

// ---------------------------------------------------------------------------
// Gateway: POST sms-modem (heartbeat / claim / report / done). One TLS request
// per call, in the same idle slot as the card sync; never while an SMS is going out.
// ---------------------------------------------------------------------------
int gwPost(const String &body, String &resp, const char *what) {
  BearSSL::WiFiClientSecure client;
  prepClient(client, SMS_HTTP_TIMEOUT_MS);
  HTTPClient http;
  http.setTimeout((uint16_t)SMS_HTTP_TIMEOUT_MS);
  if (!http.begin(client, SMS_MODEM_ENDPOINT)) {
    snprintf_P(gwLastError, sizeof(gwLastError), PSTR("bad SMS_MODEM_ENDPOINT"));
    return -1000;
  }
  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-device-key", DEVICE_KEY);  // never logged
  uint32_t t0 = millis();
  int code = http.POST(body);
  resp = (code > 0) ? http.getString() : String();
  http.end();
  Serial.printf_P(PSTR("[sms] %s -> HTTP %d in %lu ms, heap %lu\n"), what, code,
                (unsigned long)(millis() - t0), (unsigned long)ESP.getFreeHeap());
  if (code == 401 || code == 403 || code == 404) {
    gwBackoffOn = true;
    gwBackoffUntilMs = millis() + SMS_BADKEY_BACKOFF_MS;
    snprintf_P(gwLastError, sizeof(gwLastError), PSTR("%s: HTTP %d (%.20s), retry in 5 min"), what, code, resp.c_str());
    Serial.printf_P(PSTR("[sms] %s\n"), gwLastError);
  } else if (code != 200) {
    if (code <= 0) snprintf_P(gwLastError, sizeof(gwLastError), PSTR("%s: %s"), what, HTTPClient::errorToString(code).c_str());
    else snprintf_P(gwLastError, sizeof(gwLastError), PSTR("%s: HTTP %d"), what, code);
  } else {
    gwLastError[0] = '\0';
  }
  return code;
}

// A response of n bytes parses into roughly 2n of ArduinoJson pool.
size_t jsonCapFor(const String &resp) {
  size_t cap = resp.length() * 2 + 512;
  return cap > 8192 ? 8192 : cap;
}

bool gwDecisionOk(JsonDocument &doc, const char *what) {
  const char *d = doc["decision"] | "";
  if (strcmp(d, "ok") == 0) return true;
  snprintf_P(gwLastError, sizeof(gwLastError), PSTR("%s: %s %.30s"), what, d, (const char *)(doc["reason"] | ""));
  Serial.printf_P(PSTR("[sms] %s, retry in 5 min\n"), gwLastError);
  gwBackoffOn = true;
  gwBackoffUntilMs = millis() + SMS_BADKEY_BACKOFF_MS;
  return false;
}

DevCmdKind devCmdKindOf(const char *s) {
  if (strcmp(s, "restart_sim") == 0) return DC_RESTART_SIM;
  if (strcmp(s, "restart_device") == 0) return DC_RESTART_DEVICE;
  if (strcmp(s, "check_balance") == 0) return DC_CHECK_BALANCE;
  if (strcmp(s, "test_sms") == 0) return DC_TEST_SMS;
  if (strcmp(s, "set_call_forward") == 0) return DC_SET_CF;
  if (strcmp(s, "clear_call_forward") == 0) return DC_CLEAR_CF;
  if (strcmp(s, "check_call_forward") == 0) return DC_CHECK_CF;
  if (strcmp(s, "check_smsc") == 0) return DC_CHECK_SMSC;
  if (strcmp(s, "set_smsc") == 0) return DC_SET_SMSC;
  return DC_UNKNOWN;
}

char *dupBody(const char *s) {
  size_t n = strlen(s);
  if (n > SMS_BODY_MAX) n = SMS_BODY_MAX;
  while (n > 0 && s[n] && ((uint8_t)s[n] & 0xC0) == 0x80) n--;  // whole characters only
  char *b = (char *)malloc(n + 1);
  if (!b) return nullptr;
  memcpy(b, s, n);
  b[n] = '\0';
  return b;
}

void gwHeartbeat() {
  gwLastHbMs = millis();
  String body;
  {
    DynamicJsonDocument d(768);
    d["op"] = "heartbeat";
    JsonObject s = d.createNestedObject("status");
    s["fw"] = FW_VERSION;
    s["csq"] = simCsq;
    if (simOperator[0]) s["operator"] = (const char *)simOperator; else s["operator"] = nullptr;
    s["sim_state"] = simStateForServer();
    s["reg_state"] = simPhase == SP_READY ? (const char *)simReg : "unknown";
    s["paused"] = settings.smsPaused != 0;
    if (simLastError[0]) s["last_error"] = (const char *)simLastError; else s["last_error"] = nullptr;
    if (balanceDirty && simBalance[0]) s["balance_text"] = (const char *)simBalance;
    serializeJson(d, body);
  }
  String resp;
  int code = gwPost(body, resp, "heartbeat");
  body = String();
  if (code != 200) return;
  DynamicJsonDocument doc(jsonCapFor(resp));
  if (doc.capacity() == 0 || deserializeJson(doc, resp)) {
    snprintf_P(gwLastError, sizeof(gwLastError), PSTR("heartbeat: bad reply"));
    return;
  }
  resp = String();
  if (!gwDecisionOk(doc, "heartbeat")) return;
  gwHaveHeartbeat = true;
  gwLastHbOkMs = millis();
  balanceDirty = false;
  gwServerEnabled = doc["enabled"] | true;
  gwDailyLimit = doc["daily_limit"] | -1;
  gwSentToday = doc["sent_today"] | -1;
  gwDeliveryReports = doc["delivery_reports"] | true;
  long gap = doc["send_gap_sec"] | (long)SMS_GAP_DEFAULT_S;
  gwSendGapMs = (uint32_t)(gap < 5 ? 5 : gap > 300 ? 300 : gap) * 1000UL;
  long np = doc["network_pause_min"] | (long)SMS_NET_PAUSE_DEFAULT_M;
  gwNetPauseMs = (uint32_t)(np < 0 ? 0 : np > 240 ? 240 : np) * 60000UL;
  if (gwNetPauseMs == 0) netPauseUntilMs = 0;
  const char *ussd = doc["balance_ussd"] | "";
  if (validUssd(ussd)) snprintf_P(gwBalanceUssd, sizeof(gwBalanceUssd), PSTR("%s"), ussd);
  else gwBalanceUssd[0] = '\0';
  double st = doc["server_time"] | 0.0;
  if (st > 1e11) st /= 1000.0;  // milliseconds
  if (st > 0 && st < 4102444800.0) setClockFrom(CLK_SERVER, (uint32_t)st);

  JsonArray cmds = doc["commands"].as<JsonArray>();
  devCmdCount = 0;
  devCmdIdx = 0;
  devCmdStage = 0;
  rebootAfterDone = false;
  for (JsonObject c : cmds) {
    if (devCmdCount >= DEV_CMD_MAX) {
      Serial.println(F("[cmd] more commands than fit: the rest wait for the server to expire them"));
      break;
    }
    DevCmd &dc = devCmds[devCmdCount];
    memset(&dc, 0, sizeof(dc));
    snprintf_P(dc.id, sizeof(dc.id), PSTR("%s"), (const char *)(c["id"] | ""));
    if (!dc.id[0]) continue;
    const char *kind = c["command"] | "";
    dc.kind = devCmdKindOf(kind);
    if (dc.kind == DC_TEST_SMS) {
      if (!normaliseMsisdn(c["args"]["to"] | "", dc.to, sizeof(dc.to))) dc.to[0] = '\0';
      dc.body = dupBody(c["args"]["body"] | "");
    } else if (dc.kind == DC_SET_CF) {
      if (!normaliseMsisdn(c["args"]["number"] | "", dc.to, sizeof(dc.to))) dc.to[0] = '\0';
      int after = c["args"]["after_sec"] | 15;
      dc.afterSec = (uint8_t)(after < 5 ? 5 : after > 30 ? 30 : after);
    } else if (dc.kind == DC_SET_SMSC) {
      // Strict, no normalising: a wrong SMS centre stops all SMS.
      const char *num = c["args"]["number"] | "";
      if (simp::validSmsc(num)) snprintf_P(dc.to, sizeof(dc.to), PSTR("%s"), num);
    }
    Serial.printf_P(PSTR("[cmd] %s\n"), kind);
    devCmdCount++;
  }
  gwClaimWanted = true;
}

bool gwCanClaim() {
  if (!gwServerEnabled || settings.smsPaused || netPaused() || !simCanSend() || job.active) return false;
  if (smsLastDoneMs != 0 && millis() - smsLastDoneMs < gwSendGapMs) return false;  // claim when ready to send
  if (claimedCount > 0 || pendingCount > 0 || devCmdCount > 0 || localTestPending) return false;
  if (gwDailyLimit >= 0 && gwSentToday >= gwDailyLimit) return false;
  return true;
}

void gwClaim() {
  gwClaimWanted = false;
  // Take no more than the gap lets start inside half the 8-min stale window
  // (30 s -> 5, 60 s -> 4, 120 s -> 2, 300 s -> 1), so none is reported "not started".
  uint32_t fit = (SMS_CLAIM_STALE_MS / 2) / gwSendGapMs;
  claimLimit = (uint8_t)(fit < 1 ? 1 : fit > SMS_CLAIM_LIMIT ? SMS_CLAIM_LIMIT : fit);
  String resp;
  int code = gwPost(String("{\"op\":\"claim\",\"limit\":") + claimLimit + "}", resp, "claim");
  if (code != 200) return;
  DynamicJsonDocument doc(jsonCapFor(resp));
  if (doc.capacity() == 0 || deserializeJson(doc, resp)) {
    snprintf_P(gwLastError, sizeof(gwLastError), PSTR("claim: bad reply"));
    return;
  }
  resp = String();
  if (!gwDecisionOk(doc, "claim")) return;
  JsonArray msgs = doc["messages"].as<JsonArray>();
  claimedCount = 0;
  claimedIdx = 0;
  claimAtMs = millis();
  claimFull = msgs.size() >= claimLimit;
  for (JsonObject m : msgs) {
    const char *id = m["id"] | "";
    const char *to = m["to"] | "";
    const char *text = m["body"] | "";
    if (!id[0]) continue;
    if (claimedCount >= SMS_CLAIM_LIMIT) break;
    SmsMsg &s = claimed[claimedCount];
    memset(&s, 0, sizeof(s));
    if (!normaliseMsisdn(to, s.to, sizeof(s.to))) { addPendingResult(id, false, 0, "", "invalid number"); continue; }
    if (strlen(text) > SMS_BODY_MAX) { addPendingResult(id, false, 0, "", "too long for the SIM"); continue; }
    snprintf_P(s.id, sizeof(s.id), PSTR("%s"), id);
    s.body = dupBody(text);
    if (!s.body) { addPendingResult(id, false, 0, "", "device out of memory"); continue; }
    claimedCount++;
  }
  if (msgs.size() > 0) Serial.printf_P(PSTR("[sms] claimed %u message(s)\n"), (unsigned)msgs.size());
}

void gwReport() {
  String body;
  {
    DynamicJsonDocument d(256 + (size_t)pendingCount * 224);
    d["op"] = "report";
    JsonArray a = d.createNestedArray("results");
    for (uint8_t i = 0; i < pendingCount; i++) {
      const SmsResult &r = pendingRes[i];
      JsonObject o = a.createNestedObject();
      o["id"] = (const char *)r.id;
      o["ok"] = r.ok;
      o["parts"] = r.parts;
      if (r.ref[0]) o["ref"] = (const char *)r.ref;
      if (!r.ok) o["error"] = (const char *)r.err;
    }
    serializeJson(d, body);
  }
  String resp;
  int code = gwPost(body, resp, "report");
  if (code == 200 && resp.indexOf("\"ok\"") >= 0) {
    pendingCount = 0;
    gwRetryAtMs = 0;
  } else {
    gwRetryAtMs = millis() + SMS_RETRY_MS;
  }
}

// Inbound SMS / delivery reports / calls, oldest first. Removed from /inbox.q only on
// a 200 (the server dedupes, so a retried batch is harmless).
void gwInbound() {
  String body;
  uint8_t take = 0;
  bool any = inboxBatch(body, take);
  if (!any) {
    body = String();
    if (take > 0) inboxDropFront(take);  // only bad lines
    else inboxCount = 0;                // the file is gone or empty
    return;
  }
  String resp;
  int code = gwPost(body, resp, "inbound");
  body = String();
  if (code == 200 && resp.indexOf("\"ok\"") >= 0) {
    inboxBadStreak = 0;
    gwRetryAtMs = 0;
    inboxDropFront(take);
    Serial.printf_P(PSTR("[inbox] %u item(s) delivered, %u left\n"), (unsigned)take, (unsigned)inboxCount);
    return;
  }
  gwRetryAtMs = millis() + SMS_RETRY_MS;
  if (code == 400) {
    // The server refuses the batch as it is: after a few tries the oldest item goes, so
    // one bad record cannot hold up the rest for ever.
    if (++inboxBadStreak >= INBOX_BAD_MAX) {
      inboxBadStreak = 0;
      inboxDropFront(1);
      Serial.println(F("[inbox] HTTP 400 three times: the oldest item was dropped"));
    }
  } else {
    inboxBadStreak = 0;
  }
}

void gwDone() {
  const DevCmd &c = devCmds[devCmdIdx];
  String body;
  {
    DynamicJsonDocument d(512);
    d["op"] = "done";
    d["id"] = (const char *)c.id;
    d["ok"] = devCmdOk;
    d["result"] = (const char *)devCmdResult;
    serializeJson(d, body);
  }
  String resp;
  int code = gwPost(body, resp, "done");
  if (code == 200) {
    gwRetryAtMs = 0;
    devCmdNext();
  } else {
    gwRetryAtMs = millis() + SMS_RETRY_MS;
    if (++devCmdPostFails >= 3) devCmdNext();  // give up; the server shows it as picked
  }
}

// Returns true if it used the network.
bool gatewayStep() {
#if SIM_ENABLED
  // Not reaching the server for another reason (no WiFi, server down, backoff) is not
  // a memory problem: it must not count towards the low-memory restart.
  if (WiFi.status() != WL_CONNECTED || serverRecentlyDown()) { gwStarvedSinceMs = 0; return false; }
  uint32_t now = millis();
  if (gwBackoffOn) {
    if ((int32_t)(now - gwBackoffUntilMs) < 0) { gwStarvedSinceMs = 0; return false; }
    gwBackoffOn = false;
  }
  // TLS wants ~17 KB in one block plus ~9 KB more: never squeeze the door's own requests.
  uint32_t block = ESP.getMaxFreeBlockSize();
  uint32_t freeHeap = ESP.getFreeHeap();
  if (block < SMS_MIN_BLOCK || freeHeap < SMS_MIN_FREE) {
    if (gwStarvedSinceMs == 0) gwStarvedSinceMs = now ? now : 1;
    gwStarvedBlock = block;
    static uint32_t lastLowLogMs = 0;
    if (lastLowLogMs == 0 || now - lastLowLogMs > 60000UL) {
      lastLowLogMs = now;
      Serial.printf_P(PSTR("[sms] low memory (largest block %lu B, free %lu B, %lu s): gateway waits\n"),
                    (unsigned long)block, (unsigned long)freeHeap, (unsigned long)((now - gwStarvedSinceMs) / 1000UL));
    }
    return false;
  }
  gwStarvedSinceMs = 0;
  bool retryOk = gwRetryAtMs == 0 || (int32_t)(now - gwRetryAtMs) >= 0;
  if (devCmdCount > 0 && devCmdIdx < devCmdCount && devCmdStage == 2) {
    if (!retryOk) return false;
    gwDone();
    return true;
  }
  if (pendingCount > 0 && retryOk) { gwReport(); return true; }
  if (inboxCount > 0 && retryOk) { gwInbound(); return true; }
  if (devCmdCount == 0 && (gwLastHbMs == 0 || now - gwLastHbMs >= SMS_HEARTBEAT_MS)) {
    gwHeartbeat();
    return true;
  }
  if (gwClaimWanted && gwCanClaim()) { gwClaim(); return true; }
#endif
  return false;
}

// While an SMS, a USSD reply or an SMS read (AT+CMGR / AT+CMGL) is in flight, no blocking HTTPS (door sync included):
// a few seconds of TLS would overflow the SoftwareSerial buffer.
bool simBlocksHttps() {
  // Between the parts of a long SMS (the send gap) nothing is in flight: HTTPS may run.
  return (job.active && job.partQueued) || balPending || (atBusy && (atCur.tag == AT_CMGR || atCur.tag == AT_CMGL));
}

void simSetup() {
#if SIM_ENABLED
  pinMode(SIM_RST_PIN, OUTPUT);
  digitalWrite(SIM_RST_PIN, HIGH);
  simSerial.begin(SIM_BAUD, SWSERIAL_8N1, SIM_RX_PIN, SIM_TX_PIN, false, SIM_RX_BUF, SIM_ISR_BUF);
  Serial.printf_P(PSTR("[sim] SIM800L on RX GPIO%d / TX GPIO%d / RST GPIO%d, %d baud%s\n"), SIM_RX_PIN,
                SIM_TX_PIN, SIM_RST_PIN, SIM_BAUD, simSerial ? "" : " (SoftwareSerial FAILED)");
  smsConcatRef = (uint8_t)RANDOM_REG32;
  simStartProbe();  // a modem already running answers at once; a fresh one within ~5 s
#else
  Serial.println(F("[sim] SIM_ENABLED 0: no SMS gateway"));
#endif
}

#ifdef PDU_SELFTEST
void pduSelfTest() {
  static const char *const texts[] = { "Hello", "नमस्ते! तपाईंको सदस्यता ३ दिनमा सकिन्छ।" };
  for (uint8_t t = 0; t < 2; t++) {
    pdu::Plan p = pdu::plan(texts[t], SMS_MAX_PARTS);
    Serial.printf_P(PSTR("[pdu] \"%s\": %s, %u unit(s), %u part(s)\n"), texts[t],
                  p.enc == pdu::ENC_GSM7 ? "GSM-7" : "UCS2", (unsigned)p.units, (unsigned)p.parts);
    for (uint8_t i = 0; i < p.parts; i++) {
      int len = pdu::buildPart("9779812345678", texts[t], p, i, 1, pduHex, sizeof(pduHex));
      Serial.printf_P(PSTR("[pdu] AT+CMGS=%d\n[pdu] %s\n"), len, pduHex);
    }
  }
  pdu::Plan h = pdu::plan("Hello", 1);
  pdu::buildPart("9779812345678", "Hello", h, 0, 0, pduHex, sizeof(pduHex));
  bool pass = strcmp(pduHex, "0001000D91799718325476F8000005C8329BFD06") == 0;
  Serial.printf_P(PSTR("[pdu] GSM-7 \"Hello\" self-check %s\n"), pass ? "PASS" : "FAIL");
  pdu::buildPart("9779812345678", "Hello", h, 0, 0, pduHex, sizeof(pduHex), true);  // TP-SRR
  pass = strcmp(pduHex, "0021000D91799718325476F8000005C8329BFD06") == 0;
  Serial.printf_P(PSTR("[pdu] GSM-7 \"Hello\" + delivery report self-check %s\n"), pass ? "PASS" : "FAIL");
}
#endif

// ---------------------------------------------------------------------------
// Web page (plain HTTP on the LAN; password + per-page token). Cannot open the door.
// ---------------------------------------------------------------------------
void newWebToken() {
  snprintf_P(webToken, sizeof(webToken), PSTR("%08lx%08lx"), (unsigned long)RANDOM_REG32,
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
      Serial.println(F("[web] too many wrong passwords: locked for 60 s"));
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
  snprintf_P(b, sizeof(b), PSTR("%04lu-%02lu-%02lu"), (unsigned long)(ymd / 10000UL),
           (unsigned long)((ymd / 100UL) % 100UL), (unsigned long)(ymd % 100UL));
  return String(b);
}

String fmtLocalTime(uint32_t l) {
  if (l == 0) return String("--:--:--");
  uint32_t d = l % 86400UL;
  char b[12];
  snprintf_P(b, sizeof(b), PSTR("%02lu:%02lu:%02lu"), (unsigned long)(d / 3600UL),
           (unsigned long)((d / 60UL) % 60UL), (unsigned long)(d % 60UL));
  return String(b);
}

void htmlChoiceRow(String &h, const char *label, const char *arg, const uint16_t *choices,
                   uint8_t n, uint16_t cur, const char *unit) {
  h += F("<div class=row><div>"); h += label; h += F("</div><form method=post action=/set><input type=hidden name=t value=");
  h += webToken; h += ">";
  for (uint8_t i = 0; i < n; i++) {
    h += F("<button name="); h += arg; h += F(" value="); h += String((unsigned)choices[i]);
    if (choices[i] == cur) h += F(" class=on");
    h += ">"; h += String((unsigned)(choices[i] / 1000)); h += unit; h += F("</button> ");
  }
  h += F("</form></div>");
}

void htmlEsc(String &h, const char *s) {
  for (; s && *s; s++) {
    switch (*s) {
      case '<': h += F("&lt;"); break;
      case '>': h += F("&gt;"); break;
      case '&': h += F("&amp;"); break;
      case '"': h += F("&quot;"); break;
      case '\'': h += F("&#39;"); break;
      default: h += *s; break;
    }
  }
}

String fmtAgo(uint32_t ms) {
  uint32_t s = (millis() - ms) / 1000UL;
  if (s < 90) return String(s) + " s ago";
  if (s < 5400) return String(s / 60) + " min ago";
  return String(s / 3600) + " h ago";
}

void htmlSimSection(String &h) {
  h += F("<h2>SIM card</h2>");
  if (simActionText[0]) { h += F("<div class=msg>"); htmlEsc(h, simActionText); h += F("</div>"); }
  h += F("<table><tr><td>Modem</td><td>");
  if (simPhase == SP_READY) h += F("<span class=ok>ready</span>");
  else {
    h += F("<span class=warn>"); h += simPhaseName();
    if (simPhase == SP_DOWN) {
      h += F(", retry in "); h += String((unsigned long)((simDownUntilMs - millis()) / 60000UL + 1)); h += F(" min");
    }
    h += F("</span>");
  }
  h += F("</td></tr><tr><td>SIM</td><td>");
  if (strcmp(simState, "READY") == 0) h += F("READY"); else { h += F("<span class=warn>"); h += simState; h += F("</span>"); }
  h += F("</td></tr><tr><td>Operator</td><td>"); htmlEsc(h, simOperator[0] ? simOperator : "-");
  h += F(" &middot; "); if (simRegistered()) h += simReg; else { h += F("<span class=warn>"); h += simReg; h += F("</span>"); }
  h += F("</td></tr><tr><td>Signal</td><td>");
  if (simCsq >= 0 && simCsq <= 31) {
    uint8_t bars = simCsq >= 20 ? 4 : simCsq >= 15 ? 3 : simCsq >= 10 ? 2 : simCsq >= 5 ? 1 : 0;
    h += F("<span class=bars>");
    for (uint8_t i = 0; i < 4; i++) {
      h += F("<i style='height:"); h += String(4 + i * 3); h += "px'"; if (i < bars) h += F(" class=on"); h += F("></i>");
    }
    h += F("</span>"); h += String(-113 + 2 * simCsq); h += F(" dBm <small>(csq "); h += String(simCsq); h += F(")</small>");
  } else {
    h += F("unknown");
  }
  h += F("</td></tr><tr><td>Balance</td><td>");
  if (simBalance[0]) { htmlEsc(h, simBalance); h += F("<br><small>"); h += fmtAgo(simBalanceMs); h += F("</small>"); }
  else h += F("<small>not checked</small>");
  h += F("</td></tr><tr><td>Sent today</td><td>");
  if (gwSentToday >= 0) { h += String(gwSentToday); h += " / "; h += String(gwDailyLimit); h += F(" parts"); }
  else h += F("<small>no heartbeat yet</small>");
  h += F("</td></tr><tr><td>Server</td><td>");
  if (gwLastHbOkMs == 0) h += F("<small>no heartbeat yet</small>");
  else { h += gwServerEnabled ? "SIM route on" : "<span class=warn>SIM route off (console)</span>"; h += F(" &middot; "); h += fmtAgo(gwLastHbOkMs); }
  if (gwLastError[0]) { h += F("<br><span class=warn>"); htmlEsc(h, gwLastError); h += F("</span>"); }
  if (gwStarvedSinceMs) {
    h += F("<br><span class=warn>SMS waiting: low memory (largest block ");
    h += String((unsigned long)gwStarvedBlock); h += F(" B) for ");
    h += String((unsigned long)((millis() - gwStarvedSinceMs) / 60000UL));
    h += F(" min</span><br><small>the board restarts itself after 10 min, when the door is idle</small>");
  }
  h += F("</td></tr><tr><td>Sending pace</td><td>");
  h += String((unsigned long)(gwSendGapMs / 1000UL)); h += F(" s between SMS <small>(about ");
  h += String((unsigned long)(3600000UL / gwSendGapMs)); h += F(" an hour)</small><br><small>");
  if (gwNetPauseMs) { h += F("stops "); h += String((unsigned long)(gwNetPauseMs / 60000UL)); h += F(" min if the network refuses one"); }
  else h += F("no stop after a network refusal");
  h += F(" &middot; set in the console</small>");
  if (netPaused()) {
    h += F("<br><span class=warn>Network refused an SMS: sending resumes in ");
    h += String((unsigned long)(netPauseLeftS() / 60UL + 1)); h += F(" min</span>");
  }
  h += F("</td></tr><tr><td>Paused</td><td>"); h += settings.smsPaused ? "<span class=warn>yes</span>" : "no";
  h += F("</td></tr><tr><td>Last error</td><td>");
  if (simLastError[0]) { h += F("<span class=warn>"); htmlEsc(h, simLastError); h += F("</span>"); } else h += F("none");
  h += F("</td></tr><tr><td>Restarts</td><td>"); h += String((unsigned long)simRestarts);
  h += F("</td></tr><tr><td>Inbound waiting</td><td>"); h += String((unsigned)inboxCount);
  if (inboxDropped) { h += F(" <span class=warn>("); h += String((unsigned long)inboxDropped); h += F(" dropped: queue full)</span>"); }
  if (callActive) h += F(" &middot; <span class=ok>ringing</span>");
  h += F("</td></tr><tr><td>Delivery reports</td><td>"); h += gwDeliveryReports ? "asked" : "off";
  h += F("</td></tr></table>");

  h += F("<form method=post action=/sim class=btns><input type=hidden name=t value="); h += webToken; h += ">";
  h += F("<button name=restart value=1>Restart SIM</button><button name=balance value=1>Check balance</button>");
  h += settings.smsPaused ? "<button name=pause value=off class=on>Resume SMS</button>" : "<button name=pause value=on>Pause SMS</button>";
  if (netPaused()) h += F("<button name=netresume value=1 class=on>Resume sending now</button>");
  h += F("</form>");
  if (netPaused()) {
    h += F("<p><small>The operator is refusing SMS from this SIM, often because it sent many quickly. "
           "Queued messages wait. Send a test SMS to your own phone: if it arrives, sending resumes by itself. "
           "If the refusals go on for hours, call the operator (Ncell 9005) about an SMS block.</small></p>");
  }
  h += F("<form method=post action=/sim accept-charset=utf-8 class=tf><input type=hidden name=t value="); h += webToken;
  h += F("><div>Test SMS <small>sent from this SIM now; not counted by the server</small></div>"
       "<input name=to type=tel inputmode=tel placeholder='98XXXXXXXX' maxlength=16 required>"
       "<textarea name=body rows=2 maxlength=300 placeholder='Message' required>Test from the door SIM</textarea>"
       "<div><button>Send test SMS</button></div></form>");

  h += F("<h2>Recent SMS</h2><table>");
  if (smsLogCount == 0) h += F("<tr><td colspan=2><small>none since boot</small></td></tr>");
  for (uint8_t i = 0; i < smsLogCount; i++) {
    const SmsLog &l = smsLog[(smsLogHead + SMS_LOG_N - 1 - i) % SMS_LOG_N];
    h += F("<tr><td>"); h += fmtLocalTime(l.localSecs); h += F(" &middot; "); h += l.to;
    if (l.origin != SO_SERVER) h += F(" <small>test</small>");
    h += F("</td><td>"); h += String((unsigned)l.parts); h += F(" part"); if (l.parts != 1) h += "s";
    if (l.ok) h += F(" &middot; <span class=ok>ok</span>");
    else { h += F(" &middot; <span class=warn>"); htmlEsc(h, l.err); h += F("</span>"); }
    h += F("</td></tr>");
  }
  h += F("</table>");

  h += F("<h2>Recent inbound</h2><table>");
  if (inLogCount == 0) h += F("<tr><td colspan=2><small>none since boot</small></td></tr>");
  for (uint8_t i = 0; i < inLogCount; i++) {
    const InLog &l = inLog[(inLogHead + IN_LOG_N - 1 - i) % IN_LOG_N];
    h += F("<tr><td>"); h += fmtLocalTime(l.localSecs); h += F(" &middot; "); h += l.who; h += F("</td><td>");
    if (l.kind == IK_SMS) { h += F("SMS <small>("); h += String((unsigned)l.b); h += F(" chars hex)</small>"); }
    else if (l.kind == IK_CALL) { h += F("call, "); h += String((unsigned)l.a); h += F(" ring"); if (l.a != 1) h += "s"; }
    else {
      h += F("report #"); h += String((unsigned)l.a); h += F(" ");
      if (l.b == 0) h += F("<span class=ok>delivered</span>");
      else if (l.b < 0x40) h += F("pending");
      else { h += F("<span class=warn>failed</span>"); }
    }
    h += F("</td></tr>");
  }
  h += F("</table>");
}

void webSim() {
  if (!webAuthOk()) return;
  if (webToken[0] == '\0' || web.arg("t") != webToken) {
    web.send(403, "text/plain", "Stale page. Go back, reload and try again.");
    return;
  }
  String v;
  if (web.arg("restart") == "1") {
    simRequestRestart("web page", true);
    snprintf_P(simActionText, sizeof(simActionText), PSTR("SIM restarting; it takes about 20 s."));
  }
  if (web.arg("balance") == "1") {
    char why[80];
    if (startBalance(SO_LOCAL, why, sizeof(why))) snprintf_P(simActionText, sizeof(simActionText), PSTR("Balance check sent; reload in about 20 s."));
    else snprintf_P(simActionText, sizeof(simActionText), PSTR("Balance: %s"), why);
  }
  if (web.arg("netresume") == "1") {
    netPauseUntilMs = 0;
    gwClaimWanted = true;
    snprintf_P(simActionText, sizeof(simActionText), PSTR("Sending resumed. If the next SMS is refused, it pauses again."));
    Serial.println(F("[sms] network pause lifted from the web page"));
  }
  if ((v = web.arg("pause")) != "") {
    settings.smsPaused = (v == "on") ? 1 : 0;
    saveSettings();
    snprintf_P(simActionText, sizeof(simActionText), PSTR("%s"), settings.smsPaused ? "SMS paused: the paid gateway sends everything." : "SMS resumed.");
    Serial.printf_P(PSTR("[sim] SMS %s from the web page\n"), settings.smsPaused ? "paused" : "resumed");
    gwLastHbMs = 0;  // tell the server now
  }
  if (web.hasArg("to")) {
    char to[16];
    String body = web.arg("body");
    body.trim();
    if (!normaliseMsisdn(web.arg("to").c_str(), to, sizeof(to))) {
      snprintf_P(simActionText, sizeof(simActionText), PSTR("Test SMS: not a Nepal mobile number (98XXXXXXXX)."));
    } else if (body.length() == 0) {
      snprintf_P(simActionText, sizeof(simActionText), PSTR("Test SMS: the message is empty."));
    } else if (localTestPending || job.active) {
      snprintf_P(simActionText, sizeof(simActionText), PSTR("Test SMS: the SIM is sending another SMS right now; try again in %lu s."),
                 (unsigned long)(gwSendGapMs / 1000UL + 5));
    } else {
      memset(&localTest, 0, sizeof(localTest));
      snprintf_P(localTest.id, sizeof(localTest.id), PSTR("local"));
      snprintf_P(localTest.to, sizeof(localTest.to), PSTR("%s"), to);
      localTest.body = dupBody(body.c_str());
      if (localTest.body) {
        localTestPending = true;
        char masked[12];
        maskNumber(to, masked, sizeof(masked));
        snprintf_P(simActionText, sizeof(simActionText), PSTR("Test SMS to %s queued; reload in a few seconds."), masked);
      } else {
        snprintf_P(simActionText, sizeof(simActionText), PSTR("Test SMS: out of memory."));
      }
    }
  }
  newWebToken();
  web.sendHeader("Location", "/");
  web.send(303, "text/plain", "");
}

void simStatusJson(String &j) {
  DynamicJsonDocument d(3584);
  d["enabled"] = SIM_ENABLED != 0;
  d["modem"] = simPhaseName();
  d["sim_state"] = (const char *)simState;
  d["operator"] = (const char *)simOperator;
  d["reg_state"] = (const char *)simReg;
  d["csq"] = simCsq;
  if (simCsq >= 0 && simCsq <= 31) d["dbm"] = -113 + 2 * simCsq; else d["dbm"] = nullptr;
  d["balance_text"] = (const char *)simBalance;
  if (simBalanceMs) d["balance_age_s"] = (millis() - simBalanceMs) / 1000UL; else d["balance_age_s"] = nullptr;
  if (gwSentToday >= 0) { d["sent_today"] = gwSentToday; d["daily_limit"] = gwDailyLimit; }
  d["paused"] = settings.smsPaused != 0;
  d["send_gap_s"] = gwSendGapMs / 1000UL;
  d["network_pause_min"] = gwNetPauseMs / 60000UL;
  d["network_pause_left_s"] = netPauseLeftS();
  d["server_enabled"] = gwServerEnabled;
  if (gwLastHbOkMs) d["last_heartbeat_s_ago"] = (millis() - gwLastHbOkMs) / 1000UL; else d["last_heartbeat_s_ago"] = nullptr;
  d["gateway_error"] = (const char *)gwLastError;
  if (gwStarvedSinceMs) {
    d["low_memory_wait_s"] = (millis() - gwStarvedSinceMs) / 1000UL;
    d["low_memory_block"] = gwStarvedBlock;
  } else {
    d["low_memory_wait_s"] = nullptr;
  }
  d["last_error"] = (const char *)simLastError;
  d["restarts"] = simRestarts;
  d["sending"] = job.active;
  d["claimed_left"] = claimedCount - claimedIdx;
  d["reports_waiting"] = pendingCount;
  JsonArray a = d.createNestedArray("recent");
  for (uint8_t i = 0; i < smsLogCount; i++) {
    const SmsLog &l = smsLog[(smsLogHead + SMS_LOG_N - 1 - i) % SMS_LOG_N];
    JsonObject o = a.createNestedObject();
    o["to"] = (const char *)l.to;
    o["parts"] = l.parts;
    o["ok"] = l.ok;
    o["test"] = l.origin != SO_SERVER;
    if (!l.ok) o["error"] = (const char *)l.err;
  }
  d["inbox_queued"] = inboxCount;
  d["inbox_dropped"] = inboxDropped;
  d["call_active"] = callActive;
  d["delivery_reports"] = gwDeliveryReports;
  JsonArray in = d.createNestedArray("inbound");
  for (uint8_t i = 0; i < inLogCount; i++) {
    const InLog &l = inLog[(inLogHead + IN_LOG_N - 1 - i) % IN_LOG_N];
    JsonObject o = in.createNestedObject();
    o["time"] = fmtLocalTime(l.localSecs);
    o["from"] = (const char *)l.who;
    o["kind"] = l.kind == IK_SMS ? "sms" : l.kind == IK_CALL ? "call" : "dlr";
    if (l.kind == IK_SMS) o["pdu_chars"] = l.b;
    else if (l.kind == IK_CALL) o["rings"] = l.a;
    else { o["ref"] = l.a; o["st"] = l.b; }
  }
  serializeJson(d, j);
}

void webRoot() {
  if (!webAuthOk()) return;
  newWebToken();
  char clock[32];
  formatClock(clock, sizeof(clock));
  String h;
  h.reserve(SIM_ENABLED ? 10500 : 4400);
  h += F("<!doctype html><html><head><meta charset=utf-8>"
         "<meta name=viewport content='width=device-width,initial-scale=1'><title>Door lock</title><style>"
         "body{font:15px system-ui,sans-serif;margin:0 auto;padding:16px;max-width:560px;background:#111;color:#eee}"
         "h1{font-size:18px;margin:0 0 4px}h2{font-size:13px;margin:22px 0 6px;color:#9ab;text-transform:uppercase}"
         "table{width:100%;border-collapse:collapse}td{padding:5px 0;border-bottom:1px solid #333}td:last-child{text-align:right}"
         ".row{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:9px 0;border-bottom:1px solid #333}"
         "form{margin:0;white-space:nowrap}button{font:inherit;padding:8px 12px;border-radius:8px;border:1px solid #567;background:#234;color:#eee}"
         "button.on{background:#2a6;border-color:#2a6}small{color:#9ab}.warn{color:#fb4}.ok{color:#5c8}"
         ".btns{display:flex;flex-wrap:wrap;gap:8px;padding:10px 0;border-bottom:1px solid #333}"
         ".tf{white-space:normal;display:flex;flex-direction:column;gap:8px;padding:10px 0}"
         "input,textarea{font:inherit;padding:8px;border-radius:8px;border:1px solid #567;background:#1b1b1b;color:#eee;width:100%;box-sizing:border-box}"
         ".bars{display:inline-flex;gap:2px;align-items:flex-end;height:14px;margin-right:6px}"
         ".bars i{display:block;width:4px;background:#444}.bars i.on{background:#5c8}"
         ".msg{padding:8px 10px;border-radius:8px;background:#1d2a33;margin:8px 0}</style></head><body>");
  h += F("<h1>"); h += DEVICE_LABEL; h += "</h1><small>fw " FW_VERSION "</small>";
  if (testOffline) h += F("<p class=warn>OFFLINE TEST is on: taps are decided from the cached list and queued.</p>");
  h += F("<h2>Status</h2><table>");
  h += F("<tr><td>Clock</td><td>"); h += clock; h += F("</td></tr>");
  h += F("<tr><td>Clock source</td><td>");
  switch (clockSource) {
    case CLK_NTP:    h += F("internet (NTP)"); break;
    case CLK_GSM:    h += F("GSM network"); break;
    case CLK_SERVER: h += F("server"); break;
    default:         h += F("<span class=warn>none yet</span>"); break;
  }
  h += F("</td></tr>");
  h += F("<tr><td>WiFi</td><td>"); h += WiFi.localIP().toString(); h += F(" &middot; "); h += String((int)WiFi.RSSI()); h += F(" dBm</td></tr>");
  h += F("<tr><td>Uptime</td><td>"); h += String((unsigned long)(millis() / 60000UL)); h += F(" min</td></tr>");
  h += F("<tr><td>Cards cached</td><td>"); h += String((unsigned long)cardsCached); h += F("</td></tr>");
  h += F("<tr><td>Last sync (org day)</td><td>"); h += fmtYmd(cacheSyncDay); h += F("</td></tr>");
  h += F("<tr><td>Last good sync</td><td>");
  if (lastSyncOkMs == 0) h += F("not since boot");
  else { h += String((unsigned long)((millis() - lastSyncOkMs) / 60000UL)); h += F(" min ago"); }
  if (syncFailStreak > 0) { h += F(" <span class=warn>("); h += String((unsigned)syncFailStreak); h += F(" failed)</span>"); }
  h += F("</td></tr><tr><td>Cache-first taps</td><td>");
  h += cacheTrustedForFastPath(todayYmd()) && clockValid() ? "ON (no server wait)" : "<span class=warn>OFF: list too old or clock not set</span>";
  h += F("</td></tr><tr><td>Taps waiting to upload</td><td>"); h += String((unsigned long)eventsQueued); h += F("</td></tr>");
  h += F("<tr><td>Card reader (RC522)</td><td>");
  h += (rc522Version == 0x00 || rc522Version == 0xFF) ? "<span class=warn>NOT ANSWERING</span>" : "ok";
  h += F(" &middot; repairs "); h += String((unsigned long)rc522Repairs); h += F("</td></tr>");
  h += F("<tr><td>Free memory</td><td>"); h += String((unsigned long)ESP.getFreeHeap());
  h += F(" B &middot; largest block "); h += String((unsigned long)ESP.getMaxFreeBlockSize()); h += F(" B");
  if (bootAfterLowMem) h += F("<br><small>restarted itself: the SMS link was short of memory</small>");
  h += F("</td></tr></table>");

  h += F("<h2>Settings</h2>");
  h += F("<div class=row><div>Door relay <b>"); h += settings.relayOn ? "ON" : "OFF";
  h += F("</b><br><small>OFF = cards no longer open the door</small></div><form method=post action=/set><input type=hidden name=t value=");
  h += webToken; h += F("><button name=relay value=on"); if (settings.relayOn) h += F(" class=on");
  h += F(">ON</button> <button name=relay value=off"); if (!settings.relayOn) h += F(" class=on"); h += F(">OFF</button></form></div>");
  h += F("<div class=row><div>Offline test <b>"); h += testOffline ? "ON" : "OFF";
  h += F("</b><br><small>skip the server; not saved, a reboot turns it off</small></div><form method=post action=/set><input type=hidden name=t value=");
  h += webToken; h += F("><button name=offline_test value=on"); if (testOffline) h += F(" class=on");
  h += F(">ON</button> <button name=offline_test value=off"); if (!testOffline) h += F(" class=on"); h += F(">OFF</button></form></div>");
  static const uint16_t OPEN_CHOICES[] = { 1000, 3000, 5000, 10000 };
  static const uint16_t EXIT_CHOICES[] = { 3000, 5000, 10000 };
  htmlChoiceRow(h, "Open time (card)", "open_ms", OPEN_CHOICES, 4, settings.openMs, "s");
  htmlChoiceRow(h, "Exit button time", "exit_ms", EXIT_CHOICES, 3, settings.exitMs, "s");
  h += F("<div class=row><div>Card list</div><form method=post action=/set><input type=hidden name=t value=");
  h += webToken; h += F("><button name=sync value=1>Sync now</button></form></div>");
  h += F("<div class=row><div>Reboot<br><small>also daily at 04:00 when idle</small></div><form method=post action=/set onsubmit=\"return confirm('Reboot now?')\"><input type=hidden name=t value=");
  h += webToken; h += F("><button name=reboot value=1>Reboot</button></form></div>");

#if SIM_ENABLED
  htmlSimSection(h);
#endif

  h += F("<h2>Recent taps</h2><table>");
  if (tapLogCount == 0) h += F("<tr><td colspan=2><small>none since boot</small></td></tr>");
  for (uint8_t i = 0; i < tapLogCount; i++) {
    const TapLog &t = tapLog[(tapLogHead + TAP_LOG_N - 1 - i) % TAP_LOG_N];
    h += F("<tr><td>"); h += fmtLocalTime(t.localSecs); h += F(" &middot; ..."); h += t.tail;
    h += F("</td><td>"); h += t.what; h += F("</td></tr>");
  }
  h += F("</table><p><small>The door cannot be opened from this page.</small></p></body></html>");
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
  j += F("\"clock_source\":\""); j += clockSourceName(); j += "\",";
  j += F("\"uptime_s\":"); j += String((unsigned long)(millis() / 1000UL)); j += ",";
  j += F("\"wifi_rssi\":"); j += String((int)WiFi.RSSI()); j += ",";
  j += F("\"heap\":"); j += String((unsigned long)ESP.getFreeHeap()); j += ",";
  j += F("\"max_block\":"); j += String((unsigned long)ESP.getMaxFreeBlockSize()); j += ",";
  j += F("\"heap_frag\":"); j += String((unsigned)ESP.getHeapFragmentation()); j += ",";
  j += F("\"boot_after_low_memory\":"); j += bootAfterLowMem ? "true" : "false"; j += ",";
  j += F("\"offline_test\":"); j += testOffline ? "true" : "false"; j += ",";
  j += F("\"relay_on\":"); j += settings.relayOn ? "true" : "false"; j += ",";
  j += F("\"relay_open_ms\":"); j += String((unsigned)settings.openMs); j += ",";
  j += F("\"exit_ms\":"); j += String((unsigned)settings.exitMs); j += ",";
  j += F("\"cards_cached\":"); j += String((unsigned long)cardsCached); j += ",";
  j += F("\"last_sync_day\":"); j += String((unsigned long)cacheSyncDay); j += ",";
  j += F("\"last_sync_ok_s_ago\":"); j += lastSyncOkMs ? String((unsigned long)((millis() - lastSyncOkMs) / 1000UL)) : String("null"); j += ",";
  j += F("\"sync_fail_streak\":"); j += String((unsigned)syncFailStreak); j += ",";
  j += F("\"fast_path\":"); j += (cacheTrustedForFastPath(todayYmd()) && clockValid()) ? "true" : "false"; j += ",";
  j += F("\"taps_queued\":"); j += String((unsigned long)eventsQueued); j += ",";
  j += F("\"rc522_version\":"); j += String((unsigned)rc522Version); j += ",";
  j += F("\"rc522_repairs\":"); j += String((unsigned long)rc522Repairs); j += ",";
  j += F("\"rc522_refreshes\":"); j += String((unsigned long)rc522Refreshes); j += ",";
  j += F("\"sim\":"); simStatusJson(j);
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
    Serial.println(F("[ota] update starting"));
  });
  ArduinoOTA.onEnd([]() { Serial.println(F("[ota] done, restarting")); });
  ArduinoOTA.onError([](ota_error_t e) { Serial.printf_P(PSTR("[ota] failed (%u), old firmware kept\n"), (unsigned)e); });
#if USE_MDNS
  ArduinoOTA.begin(true);  // also starts mDNS as HOSTNAME.local
  MDNS.addService("http", "tcp", 80);
  Serial.printf_P(PSTR("[ota] ready on port %u (http://%s.local/)\n"), (unsigned)OTA_PORT, HOSTNAME);
#else
  ArduinoOTA.begin(false);  // no mDNS responder (see USE_MDNS)
  Serial.printf_P(PSTR("[ota] ready on port %u (http://%s/, no mDNS)\n"), (unsigned)OTA_PORT,
                  WiFi.localIP().toString().c_str());
#endif
  otaStarted = true;
}

void maintainWeb() {
  if (sizeof(WEB_PASSWORD) <= 1) return;  // empty password: page and OTA off
  if (!webStarted) {
    if (WiFi.status() != WL_CONNECTED) return;
    // ESP8266WebServer always collects the Authorization header.
    web.on("/", HTTP_GET, webRoot);
    web.on("/set", HTTP_POST, webSet);
    web.on("/sim", HTTP_POST, webSim);
    web.on("/status.json", HTTP_GET, webStatus);
    web.onNotFound([]() { web.send(404, "text/plain", "Not found"); });
    web.begin();
    webStarted = true;
    Serial.printf_P(PSTR("[web] page at http://%s/\n"), WiFi.localIP().toString().c_str());
    startOta();
  }
  web.handleClient();
  if (otaStarted) {
    ArduinoOTA.handle();
#if USE_MDNS
    MDNS.update();
#endif
  }
}

// ---------------------------------------------------------------------------
// Serial: i status, s sync, r relay test, o offline test. Only when the RX pin is
// free: with the SIM800L, GPIO3 (RX0) drives the SIM reset and Serial is TX-only.
// ---------------------------------------------------------------------------
#define SERIAL_RX_FREE (!(SIM_ENABLED && (SIM_RST_PIN == 3 || SIM_RX_PIN == 3 || SIM_TX_PIN == 3)))

#if SIM_ENABLED && (BUZZER_PIN == SIM_RST_PIN || BUZZER_PIN == SIM_RX_PIN || BUZZER_PIN == SIM_TX_PIN)
#error "BUZZER_PIN clashes with a SIM800L pin: set BUZZER_PIN -1 or SIM_ENABLED 0"
#endif

void serialCommands() {
#if SERIAL_RX_FREE
  while (Serial.available() > 0) {
    int c = Serial.read();
    if (c == 'r') {
      Serial.println(F("[serial] relay test"));
      relayOpen(settings.openMs);
    } else if (c == 's') {
      syncDue = true;
      syncBackoffOn = false;
      Serial.println(F("[serial] sync requested"));
    } else if (c == 'o') {
      testOffline = !testOffline;
      if (!testOffline) lastUploadAttemptMs = 0;
      Serial.printf_P(PSTR("[serial] offline test %s\n"), testOffline ? "ON" : "OFF");
    } else if (c == 'i') {
      char clock[40];
      formatClock(clock, sizeof(clock));
      Serial.printf_P(PSTR("[status] fw %s clock=%s wifi=%d rssi=%d cards=%lu syncday=%lu fast=%d queue=%lu relay=%d open=%u exit=%u offlineTest=%d rc522=0x%02X heap=%lu\n"),
                    FW_VERSION, clock, WiFi.status() == WL_CONNECTED,
                    (int)WiFi.RSSI(), (unsigned long)cardsCached, (unsigned long)cacheSyncDay,
                    cacheTrustedForFastPath(todayYmd()) && clockValid(), (unsigned long)eventsQueued,
                    settings.relayOn, (unsigned)settings.openMs, (unsigned)settings.exitMs, testOffline,
                    rc522Version, (unsigned long)ESP.getFreeHeap());
    }
  }
#endif
}

// A one-line status in the log every 5 min (there are no serial commands with the SIM fitted).
void logStatus() {
  static uint32_t lastMs = 0;
  if (lastMs != 0 && millis() - lastMs < 300000UL) return;
  lastMs = millis();
  char clock[40];
  formatClock(clock, sizeof(clock));
  Serial.printf_P(PSTR("[status] %s wifi=%d cards=%lu fast=%d queue=%lu sim=%s/%s/%s csq=%d paused=%d inbox=%u heap=%lu block=%lu\n"),
                clock, WiFi.status() == WL_CONNECTED, (unsigned long)cardsCached,
                cacheTrustedForFastPath(todayYmd()) && clockValid(), (unsigned long)eventsQueued,
                simPhaseName(), simState, simReg, simCsq, settings.smsPaused, (unsigned)inboxCount,
                (unsigned long)ESP.getFreeHeap(), (unsigned long)ESP.getMaxFreeBlockSize());
}

// ---------------------------------------------------------------------------
// Setup / loop
// ---------------------------------------------------------------------------
void setup() {
  // The relay first: the door must never open by accident.
  relayWrite(false);

#if SERIAL_RX_FREE
  Serial.begin(115200);
#else
  Serial.begin(115200, SERIAL_8N1, SERIAL_TX_ONLY);  // GPIO3 (RX0) is the SIM reset
#endif
  delay(100);
  Serial.println();
  Serial.printf_P(PSTR("[boot] Lord of Gyms door lock fw %s, label \"%s\"\n"), FW_VERSION, DEVICE_LABEL);
  simSetup();  // drives SIM RST high straight away
  deviceIpText.reserve(15);  // "255.255.255.255", early so it sits low in the heap
  {
    uint32_t magic = 0;
    if (ESP.rtcUserMemoryRead(LOWMEM_RTC_BLOCK, &magic, sizeof(magic)) && magic == LOWMEM_RTC_MAGIC) {
      bootAfterLowMem = true;
      magic = 0;
      ESP.rtcUserMemoryWrite(LOWMEM_RTC_BLOCK, &magic, sizeof(magic));  // report it once
      Serial.println(F("[boot] after a low-memory restart"));
    }
  }

  if (BUZZER_PIN >= 0) {
    pinMode(BUZZER_PIN, OUTPUT);
    buzzerWrite(false);
  }
  if (EXIT_BTN_PIN == 16) pinMode(16, INPUT_PULLDOWN_16);
  else if (EXIT_BTN_PIN >= 0) pinMode(EXIT_BTN_PIN, INPUT_PULLUP);

  SPI.begin();
  rc522Init();
  Serial.printf_P(PSTR("[rc522] version 0x%02X %s\n"), rc522Version,
                (rc522Version == 0x00 || rc522Version == 0xFF) ? "(NOT FOUND - check wiring/3.3V)" : "");
  lastRc522CheckMs = millis();

  fsOk = LittleFS.begin();
  if (!fsOk) {
    Serial.println(F("[fs] mount failed, formatting"));
    fsOk = LittleFS.format() && LittleFS.begin();
  }
  loadMeta();
  loadSettings();
  eventsQueued = countEvents();
  inboxInit();
  Serial.printf_P(PSTR("[fs] %s, %lu cached card(s) from %lu, %lu tap(s) queued\n"), fsOk ? "ok" : "FAILED",
                (unsigned long)cardsCached, (unsigned long)cacheSyncDay, (unsigned long)eventsQueued);
  Serial.printf_P(PSTR("[cfg] relay %s, open %u ms, exit %u ms (pin %d), buzzer pin %d, SMS %s\n"),
                settings.relayOn ? "on" : "off", (unsigned)settings.openMs,
                (unsigned)settings.exitMs, EXIT_BTN_PIN, BUZZER_PIN,
                SIM_ENABLED ? (settings.smsPaused ? "paused" : "on") : "off");
#ifdef PDU_SELFTEST
  pduSelfTest();
#endif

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
  checkLowMemReboot();
  handleCard();
  // SIM: read replies, start/finish AT commands and messages. Never blocks.
  simTick();
  devCmdTick();
  smsDispatchTick();
  smsEngineTick();
  logStatus();
  if (rebootAtMs != 0 && (int32_t)(millis() - rebootAtMs) >= 0 && !relayActive) rebootNow("requested");
  // Background network work only when idle: not while the door is open, not
  // within 15 s of a tap, not while an SMS/USSD is in flight. One request per pass.
  // The offline test stops the card server calls only, not the SMS gateway.
  if (!relayActive && (lastUidMs == 0 || now - lastUidMs >= BG_QUIET_AFTER_TAP_MS) && !simBlocksHttps()) {
    bool used = false;
    if (!testOffline) used = uploadStep() || syncStep();
    if (!used) gatewayStep();
  }
}

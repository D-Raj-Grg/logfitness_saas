# SIM SMS gateway (SIM800L on a door board): contract

Each gym picks **one** SMS route (`orgs.settings.sms_route`): its own SIM **or** the
paid gateway (SMSPasal/Sparrow/Aakash, `notification_providers`). There is **no
fallback** between them (since 2026-12-10, see "Routing" below). The SIM sits on a device that is
already a reader (`devices` row, `x-device-key`), today the women-gate NodeMCU
(`firmware/door-lock-8266`). The modem **pulls** work; Postgres never calls it.

This file is the shared contract for the backend, the firmware and the console.
Change it first, then the code.

## Database

### `devices.sms_modem boolean not null default false`
This flag marks a device that carries a SIM. Owners and managers toggle it through `set_device_sms_modem(p_device_id, p_on)`.

### `sms_modems` (one row per modem device)
| column | type | notes |
|---|---|---|
| device_id | uuid PK, FK devices(id, org_id) | |
| org_id | uuid not null | RLS: staff read own org; writes only via RPC |
| enabled | bool default true | false = this modem claims nothing (SIM-route SMS wait, then give up) |
| daily_limit | int default 300 (1..2000) | SMS *parts* the SIM may send per org day |
| fallback_after_min | int default 10 (1..1440) | **unused since 2026-12-10** (kept for `update_sms_modem_settings`) |
| max_sim_attempts | int default 2 (1..5) | **unused since 2026-12-10** (see `sms_retry_max`) |
| balance_ussd | text null (e.g. `*400#`) | `^[*#0-9]{2,20}$` |
| last_seen_at | timestamptz | set by heartbeat |
| fw | text | |
| csq | int (0..31, 99 = unknown) | |
| operator | text | e.g. `NTC`, `Ncell` |
| sim_state | text | `READY`, `SIM PIN`, `NOT INSERTED`, `ERROR` |
| reg_state | text | `home`, `roaming`, `searching`, `denied`, `unknown` |
| balance_text | text | last USSD reply, ≤160 chars |
| balance_at | timestamptz | |
| sent_today | int | parts sent this org day (server-counted on report) |
| sent_day | date | org day `sent_today` belongs to |
| last_error | text | |
| paused | bool default false | set on the device page; reported in heartbeat |
| updated_at | timestamptz | |

**Online** means `enabled and not paused and last_seen_at > now() - interval '3 minutes'
and sim_state = 'READY' and reg_state in ('home','roaming')`. The SQL helper is
`sms_modem_online(org_id) returns uuid`: the device_id of an online modem, or null.

### `device_commands`
| column | type |
|---|---|
| id | uuid PK |
| org_id, device_id | FK devices |
| command | enum `device_command_kind`: `restart_sim`, `restart_device`, `check_balance`, `test_sms` |
| args | jsonb (`test_sms`: `{"to":"98XXXXXXXX","body":"..."}`) |
| status | enum `device_command_status`: `queued`, `picked`, `done`, `failed`, `expired` |
| result | text ≤500 |
| created_by | staff id |
| created_at, picked_at, done_at | timestamptz |

- A command not picked within 10 min is `expired`. That happens lazily, in heartbeat and in reads.
- RLS: staff read own org. Inserts only via `queue_device_command(p_device_id, p_command, p_args)`, for owner/manager only. That RPC refuses SMS commands on a device without `sms_modem`, and `test_sms` with an invalid number (uses `normalise_msisdn`). Every insert is audited.

### `notification_messages` additions
- `route text check (route in ('sim','gateway'))`: null until claimed or sent; reset by "Send again"
- `retry_window_started_at timestamptz not null default now()`: start of the give-up window. A trigger moves it
  forward to `next_attempt_at` / `scheduled_for` when those are ahead (night-queued reminders, scheduled
  announcements), so nothing is given up before it is due; Send again restarts it. Queued SMS already over a
  lowered `sms_retry_max` fail at the next sweep as "Gave up after N tries".
  (created_at at insert, reset to now() by `retry_notification`)
- `device_id uuid`: the modem that claimed it
- `sim_attempts int not null default 0`
- `notification_provider` gets a new value `device_sim`

### Routing: one route per gym, no fallback (migration 20261210010000_sms_single_route)
A welcome SMS once went to Sparrow (no token, so `skipped`) because the SIM was off for a
minute: the old rule handed a row to the gateway whenever the modem was offline, the row
was older than `fallback_after_min` or out of `max_sim_attempts`. The owner decided: **no
fallback**. Org settings, written only through `set_org_setting` (owner only, `22023` on a
bad value, `42501` for anyone else):

| key | value | default when absent |
|---|---|---|
| `sms_route` | `"sim"` \| `"gateway"` | derived: `sim` if the org has an enabled `sms_modems` row on an active device with `devices.sms_modem`, else `gateway` (the migration wrote the derived value into every existing org) |
| `sms_retry_max` | integer 1..10 | 4 |
| `sms_give_up_hours` | integer 1..72 | 24 |

- `sms_route(org) returns text` (staff-callable, security invoker: another org's staff get
  null). `sms_retry_max(org)`, `sms_give_up_hours(org)` are internal.
- `sms_left_for_sim(...)` is now just `channel = 'sms' and sms_route(org) = 'sim'`.
  `send_notification_batch` never claims a SIM-route SMS; `sms_modem_claim` never claims a
  gateway-route one. A SIM-route SMS waits through an offline SIM, a used-up daily limit
  or failures, until it is sent, runs out of tries or gives up.
- `org_can_send(org, 'sms')`: route `sim` -> an enabled modem on an active device; route
  `gateway` -> an active sms provider row. Other channels unchanged.
- **Retries:** every try (SIM or gateway) counts in `attempts`. After a failed try the
  row is requeued with `next_attempt_at = now() + backoff(attempts)`, backoff = 1, 5, 15,
  60 minutes, then 60. At `attempts >= sms_retry_max` it is `failed`, `last_error =
  'Gave up after N tries: <error>'` (SIM report and SIM stale reaper; the gateway reaper
  uses the same limit and backoff for SMS, while email/Viber keep 4 tries and 5/25/125 min).
- **Permanent SIM errors** fail at once with the device's text (`sms_error_is_permanent`,
  case-insensitive): `invalid number`, `invalid phone`, `unassigned`, `barred`,
  `+CMS ERROR: 1` (unassigned number), `+CMS ERROR: 21` (transfer rejected).
- **Sweeps** (`sweep_sms_give_up()`, run at the start of every `send_notification_batch`,
  i.e. every minute; the cron command is unchanged):
  - queued SMS whose number `normalise_msisdn` rejects -> `failed`, `Not a valid phone number`;
  - queued SMS with `now() >= retry_window_started_at + sms_give_up_hours` -> `failed`,
    `SIM offline for N hours` when the route is `sim` and no modem is online, else
    `Gave up after N hours`.
- **Send again** (`retry_notification`) resets `attempts`, `sim_attempts`, `route`,
  `provider`, `device_id`, `request_id`, `provider_status`, `provider_message_id`,
  `sim_refs`, `sim_refs_done`, `delivery_status`, `delivered_at`, `last_error`, and sets
  `retry_window_started_at = next_attempt_at = now()`, so the row follows the org's
  current route.

The stale-`sending` reaper treats `provider = 'device_sim'` rows separately (there is
no pg_net response to wait for). A row claimed more than 10 min ago with no report goes
back to `queued` with the backoff, or `failed` once it has had `sms_retry_max` tries. It
stays the SIM's.

## Device RPCs (service_role only; every one takes `p_key_hash` = sha256 hex of the device key)

All of them return `{"decision":"deny","reason":"device_unknown"|"device_disabled"|"not_modem"}`
in the same way `rfid_sync_cards` does. Every call also bumps `devices.last_seen_at`.

- `sms_modem_heartbeat(p_key_hash, p_status jsonb) returns jsonb`. `p_status` =
  `{fw, csq, operator, sim_state, reg_state, paused, last_error, balance_text?}`.
  It upserts `sms_modems` and expires old commands. It returns
  `{"decision":"ok","enabled":bool,"daily_limit":int,"sent_today":int,"balance_ussd":text|null,
  "server_time":epoch,"send_gap_sec":int,"network_pause_min":int,"commands":[{"id","command","args"}]}`.
  The returned commands become `picked`. (`delivery_reports` and `forward`: see Phone.)
- `sms_modem_claim(p_key_hash, p_limit int) returns jsonb`. `p_limit` is 1..10.
  It claims due rows (`status='queued'`, `next_attempt_at <= now()`, channel `sms`,
  same org, org route `sim`, `attempts < sms_retry_max`, inside the give-up window, valid
  number) moved-up rows (`priority_at`, latest first) then oldest, `FOR UPDATE SKIP LOCKED`, and caps them by the remaining `daily_limit`.
  Claimed rows get `status='sending'`, `provider='device_sim'`, `route='sim'`,
  `device_id`, `sim_attempts+1`, `attempts+1`, `sent_at=now()`.
  Returns `{"decision":"ok","messages":[{"id","to","body"}]}`. `to` is E.164 without `+`, as
  stored (`977XXXXXXXXXX`). An empty list when the modem is disabled or paused, or the
  org's route is `gateway`.
- `sms_modem_report(p_key_hash, p_results jsonb) returns jsonb`. `p_results` =
  `[{"id","ok":bool,"parts":int,"ref":text?,"error":text?}]`, max 20.
  - Only rows `sending` + `device_sim` + this device are touched.
  - An error saying the message was never tried (`SIM paused…`, `paused on the device`,
    `SIM not ready`, `not started within…`) → `queued` in 1 minute and the try is given back.
  - ok → `status='sent'`, `provider_message_id=ref`, `last_error=null`, and `sent_today += parts`.
  - fail → a permanent error (see Routing) → `failed`, `last_error=error`; else at
    `attempts >= sms_retry_max` → `failed`, `last_error='Gave up after N tries: error'`;
    else `queued`, `next_attempt_at=now()+backoff(attempts)`, `last_error=error`. Never
    handed to the gateway.
  - Returns `{"decision":"ok","updated":n}`.
- `sms_modem_command_done(p_key_hash, p_id uuid, p_ok bool, p_result text) returns jsonb`.
  Sets `done`/`failed` + `result`. A `check_balance` result also goes into
  `sms_modems.balance_text/balance_at`.

## Edge Function `sms-modem` (`verify_jwt: false`)
`POST https://<project>.supabase.co/functions/v1/sms-modem` with header `x-device-key`.

| body `op` | other fields | RPC |
|---|---|---|
| `heartbeat` | `status` (object above) | `sms_modem_heartbeat` |
| `claim` | `limit` | `sms_modem_claim` |
| `report` | `results` | `sms_modem_report` |
| `done` | `id`, `ok`, `result` | `sms_modem_command_done` |

- 401 for `device_unknown`, 403 for `device_disabled` / `not_modem`, 400 for a bad body, 500 generic.
- 200 returns the RPC jsonb verbatim. The key is never logged.

## Firmware behaviour (door-lock-8266 fw 8266-1.1.0)
- SIM800L on SoftwareSerial 9600: SIM TXD → D4/GPIO2 (ESP RX), SIM RXD ← D2/GPIO4 (ESP TX, 1k/2k divider), SIM RST ← GPIO3 (RX0, so `Serial` is TX-only). The DS1307 is removed: time comes from NTP, else the GSM network (`AT+CLTS=1`, `AT+CCLK?`).
- Door first: SIM work never blocks the loop (non-blocking AT engine). It pauses within 15 s of a tap and while the relay is open.
- Every 60 s: heartbeat (with fresh CSQ/CREG/COPS/CPIN), then run returned commands, then, if not paused and the SIM is ready, claim up to 5 and send each in turn, pacing ~4 s apart. Report after each message, or batch the reports.
- Sending uses PDU mode. GSM-7 when every char is in the basic set, else UCS2. Multipart with an 8-bit-ref UDH (153 / 67 chars a part). `parts` is reported.
- Restart SIM = RST low 200 ms → re-init (`AT`, `ATE0`, `AT+CMEE=2`, `AT+CMGF=0`, `AT+CLTS=1`). It auto-restarts after 3 AT timeouts in a row, or after being unregistered for over 5 min.
- Local page `/` gets a **SIM card** section: state, operator, signal bars + dBm (`-113 + 2*csq`), registration, balance, sent today/limit, paused, last error, last 10 SMS (number masked `98xxxxx123`, parts, ok/err), a **Test SMS** form, and **Restart SIM / Check balance / Pause-Resume** buttons (POST `/sim` with the page token). `/status.json` gets a `sim` object.

## Send pacing (fw 8266-1.3.0, migration 20261210051000)
2026-12-09 the SIM sent ~32 SMS in 10 min (up to 6 a minute); from then on Ncell refused
every send, to every network, with `+CMS ERROR: Network out of order` (RP cause 38) while
balance and registration were fine: the operator's block on a prepaid SIM that looks like a
spammer. Two owner settings on `sms_modems`, set in the SMS routing card, sent in the heartbeat:

| column | default / range | firmware |
|---|---|---|
| `send_gap_sec` | 30 (5..300) | waits this long after an SMS before the next one starts **and between the parts of a long one**; the claim takes only as many as start inside 4 min (30 s → 5, 60 s → 4, 120 s → 2, 300 s → 1) |
| `network_pause_min` | 30 (0..240, 0 = off) | after a send fails with a network refusal (causes 38, 41, 42, 47, 331, 332, in words or numbers) claims nothing for this long; already-claimed messages are reported failed ("SIM paused after the network refused an SMS") and the server retries them with its backoff |

- The pause shows on the board page with a countdown and **Resume sending now**; a local or
  console **test SMS still goes out** during the pause, and one that succeeds lifts it.
- `last_error` becomes `Network refused SMS; paused N min: …`; the console explains it
  (operator block, call Ncell 9005 if it lasts) under the error.
- While waiting between parts nothing is in flight, so door sync and heartbeats may run
  (`simBlocksHttps` = a part queued, not the whole job).
- `/status.json` `sim` gains `send_gap_s`, `network_pause_min`, `network_pause_left_s`.

## Console
- Settings → Notifications → an **SMS routing** card: priority 1 SIM (device name, live status), 2 paid gateway; modem settings; buttons that queue `device_commands`, with the result polled.
- Delivery log: a "Via" column (SIM / provider label).
- Settings → Devices: a "SIM modem" toggle and a "Door + SMS" badge.

## Console notes
Notes from the console build (2026-12-06). Each one is an assumption the backend should confirm or correct.

- **Return shapes.** Checked against `20261206120400_sms_modem_console_rpcs.sql`: all three RPCs return `jsonb`, so all three are typed `Returns: Json`. The console reads `queue_device_command`'s jsonb as the command row (`id, command, status, result, created_at, picked_at, done_at`) and ignores what the other two return.
- **`update_sms_modem_settings` arguments.** The console always sends all five values. A blank balance code goes as `''`, which the RPC treats as clear. This matches the migration.
- **Check balance needs a USSD code.** `queue_device_command` refuses `check_balance` when `balance_ussd` is null. The console disables the button in that case and says why.
- **Row before the first heartbeat.** `set_device_sms_modem(on)` creates the `sms_modems` row up front. Until `last_seen_at` is set, the console shows "has not reported yet" instead of empty facts.
- **Roles vs. page access.** The RPCs and the console actions allow owner and manager. `/settings/notifications`, where the SMS routing card lives, is still owner-only (`requireRole('owner')`, unchanged). A manager can flip **SIM modem** on Settings → Devices but cannot open the card. Opening that page to managers would be a separate decision.
- **Reads need SELECT policies.** The card polls `device_commands` by id every 3 s, for up to 2 min, with a plain `select`. The live tile reads `sms_modems` with a plain `select`. The announcements page also reads `sms_modems` as the desk, to show the "about N left today" hint. Both tables need a staff-reads-own-org SELECT policy, as the contract says.
- **Lazy expiry.** If a read returns a command still `queued` more than 10 min after `created_at`, the console shows it as `expired` without writing anything.
- **`sent_today` rollover.** The console shows `sent_today` only when `sent_day` equals today in `Asia/Kathmandu` (`DEFAULT_TIMEZONE`, not `orgs.timezone`), and 0 otherwise. The routing rule in SQL should use the same org day.
- **Online rule.** The console uses the contract's rule as written, and also treats `devices.status = 'disabled'` as offline. That matches `sms_modem_online()`. The SQL uses `org_today()`, while the console uses the fixed `Asia/Kathmandu` day, so the two disagree only for an org in another timezone.
- **Several modems.** The card lists every `sms_modem` device, each with its own tile and settings form. The "1. SIM" priority row names the first online one, or the first by name when none is online.
- **Delivery log "Via".** A row shows the SIM badge (plus the device name) when `route = 'sim'` or `provider = 'device_sim'`. Otherwise it shows the provider's label, plus "after N SIM tries" when `sim_attempts > 0`. The "Paid gateway" filter is `route = 'gateway'`, or `route is null` with a non-SIM provider, which also catches rows from before this change.
- **Test SMS.** The console strips spaces and dashes from the number and caps the text at 320 characters. Checking the number is left to `normalise_msisdn` in `queue_device_command`.
- **Pause.** The console has no pause control, because the contract sets pause on the device page. The console only shows a **Paused** badge.
- **Deploy order.** `/settings/devices` selects `devices.sms_modem`, and `/settings/notifications` selects `devices.sms_modem` and `sms_modems`. Both pages error until the migration is applied, so apply the migration first and deploy the console after it. The announcements page skips the SIM hint when its read fails.
- **Hand-written types.** `lib/types/database.ts` was written by hand and matched against the migration files: column nullability, FK names, `created_at` on `sms_modems`, and `created_by_fkey` on `device_commands`. Once the migration is applied, compare it with the generated types by hand: a wholesale regeneration in the newer format breaks `settings/notifications/actions.ts`.

## Backend deviations
Built 2026-12-06 in migrations `20261206120000`–`20261206120400`, the Edge Function `sms-modem` and the test `supabase/tests/sms_modem.sql`.

- **`to` in claim.** `notification_messages.to_address` holds the 10-digit national number (`98XXXXXXXX`), not `977…`. `sms_modem_claim` returns `'977' || normalise_msisdn(to_address)`, which gives `9779841000001` as the contract says. Rows whose number does not normalise (landlines, junk) are never claimed by the SIM, and the routing rule never holds them back either. They go straight to the gateway, which skips them as before.
- **`test_sms` args.** `args.to` is stored normalised, 10 digits (`9841000008`), as in the contract example. It is not `977`-prefixed, so the firmware must accept both forms. When `body` is missing it defaults to `Test SMS from <org name>`. The maximum is 320 characters.
- **`check_balance` args.** The command is refused until `balance_ussd` is set. Its args are `{"ussd":"*400#"}`, a copy of the code, so the firmware does not need to wait for the next heartbeat.
- **Commands need `sms_modem`.** Every command kind, including `restart_device`, is refused on a device without `sms_modem`, because commands reach a device only through `sms_modem_heartbeat`. Commands are also refused on a disabled device. A device can have at most 5 open commands (`queued` + `picked`).
- **Expiry.** A command expires (`status='expired'`, `done_at` set, `result` explains why) in two cases: it is `queued` for more than 10 min, or it is `picked` with no `done` for more than 10 min. The second case covers `restart_device`, which reboots before it can answer. Expiry runs lazily in `sms_modem_heartbeat` and `queue_device_command`, not on RLS reads, because a SELECT cannot write. The console should show a `queued` row older than 10 min as expired. A late `done` for an `expired` command is still accepted and records the real result.
- **Heartbeat** returns at most 5 commands per call. It returns commands even when the modem is disabled or paused, because they are maintenance. A missing `paused` keeps the stored value. A missing `last_error` keeps the stored value, and an explicit `null` clears it. `csq` outside 0..31 is stored as 99.
- **Return shapes.** `sms_modem_command_done` returns `{"decision":"ok","updated":0|1}`. `updated` is 0 for an unknown command id or another device's command. `sms_modem_report` silently skips malformed items, other devices' rows and rows that are no longer `sending`. A second report for the same row counts 0.
- **`parts`** is clamped to 1..10 and defaults to 1. An ok report sets `sent_at = now()`, the delivery time. The claim time is overwritten.
- **Attempts budget.** *(Superseded 2026-12-10: one route per row, `sms_retry_max` tries in total; see Routing.)* A SIM claim adds 1 to both `sim_attempts` and the shared `attempts`. The gateway reaper used to fail a row once `attempts >= 4`, so with `max_sim_attempts = 2` the gateway got 2 tries.
- **Gateway after SIM.** When `send_notification_batch` claims a row that a SIM tried, it sets `route='gateway'` and resets `provider` from `device_sim` to null until the gateway is chosen. It keeps `device_id` and `sim_attempts`, so the delivery log can still show which SIM tried. The batch sets `route='gateway'` on every row it claims, on every channel, not only SMS.
- **Several modems in one org.** `sms_modem_online` prefers a modem with room under its daily limit, then the most recently seen one. Claim checks only the calling modem's own limits.
- **Console RPCs.** `update_sms_modem_settings` treats a null argument as "leave as is" and `p_balance_ussd = ''` as clear. It needs `sms_modem = true`. Turning `set_device_sms_modem` off keeps the `sms_modems` row, so the settings survive. Every console RPC returns jsonb: `set_device_sms_modem` returns the device row minus `key_hash`, `update_sms_modem_settings` returns the `sms_modems` row, and `queue_device_command` returns the `device_commands` row. Audit rows go to `audit_log` with entity `devices` (`{sms_modem}` before/after), `sms_modems` (settings before/after) and `device_commands` (INSERT).
- **Enqueue still needs a paid gateway.** The enqueue sweeps only queue SMS for an org with an active `notification_providers` row. An org with a SIM and no paid gateway queues nothing. This is unchanged and noted for later.

## Security: owner-only routing (2026-12-06, migration 20261206120500)

A modem claims SMS for the **whole org**, so whoever holds a modem device's key reads every
member SMS. Managers can register door readers and rotate their keys, so before this fix a
manager could flag a device they hold as a modem (or rotate an existing modem's key) and
receive every SMS body. Now:

- `set_device_sms_modem`, `update_sms_modem_settings` and `queue_device_command` are **owner only**.
  All three go through `sms_modem_manager_device`.
- `rotate_device_key` refuses a non-owner on a device with `sms_modem = true`.
- The console matches: the modem actions require the owner, and Settings → Devices shows the
  SIM toggle read-only to managers.

Managers keep every other door-reader action.
- **Becoming a modem replaces the key** (migration 20261206120600). When `set_device_sms_modem`
  turns `sms_modem` from false to true, the device key and door-QR secret are replaced, and the
  new key is returned once, to the owner. The console shows it in a dialog. The reader must be
  flashed with it, and refuses cards until then. So the setup order is: register the reader,
  turn on its SIM modem, copy the key, flash. No device was a modem when this was applied, so
  no existing modem key needed a one-off rotation.
- Since 20261221100000 the new key *waits*: the door keeps its current key until the reader first
  connects with the new one. SMS also needs `devices.key_owner_only`, so a key a manager has seen
  opens the door but never reads SMS. A key only an owner has seen needs no replacement at all.

## Firmware deviations
These are the places where door-lock-8266 fw 8266-1.1.0 differs from, or adds to, the text above.
- **Reports go one message at a time.** Each SMS is reported right after it is sent, so a reboot in the middle of a batch cannot lead to a duplicate send. A report that fails is kept (8 at most) and retried after 30 s. No new claim is made while any report is waiting.
- **Heartbeat runs while paused or while the SIM is down.** It still goes out every 60 s, so the console can show why. A modem that does not answer reports `sim_state: "ERROR"` with `reg_state: "unknown"`, and `last_error` says why (for example `modem not answering (power, wiring?)`). `balance_text` is sent only once after a new balance reading. The heartbeat is skipped while a console command is still running.
- **Unstarted claims are failed after 8 min.** A claimed SMS is reported `ok:false` when it has not started within 8 minutes of the claim, because door taps kept the gateway quiet or the SIM dropped. The error is `not started within 8 min`. This happens before the server's 10-minute reaper, so the gateway gets the SMS rather than a late duplicate. In the same way, claimed rows are failed at once with `paused on the device` or `SIM not ready`.
- **`server_time` is a third clock source.** The order is NTP, then GSM network time (`AT+CLTS=1` and `AT+CCLK?`; after NTP syncs, the firmware also writes the time back with `AT+CCLK=`), then the heartbeat's `server_time`. The non-NTP sources are used only until NTP has answered once.
- **Back off 5 min on 404 too.** As well as 401 and 403, a 404 (function not deployed) or a `decision: "deny"` pauses the gateway for 5 min. The door's own requests are not affected.
- **Door sync waits while an SMS is sending.** The card sync, the tap upload and gateway HTTPS all wait while an SMS or a USSD reply is in flight. A TLS stall of several seconds would overflow the SoftwareSerial buffer. A tap's own `rfid-check` is never held back. The gateway also skips its turn if the largest free heap block is under 17.5 KB or free heap is under 26 KB (fw 8266-1.3.2; 1.3.1 asked for 20 KB and went silent for 40 min on a fragmented heap while the card sync kept working). If it has to skip for 10 minutes, the board restarts itself once idle (door shut, no tap for 15 s, no SMS, USSD or call in flight, up at least 15 min); the board page then says so, and `/status.json` carries `max_block`, `heap_frag` and `sim.low_memory_wait_s`.
- **The offline test does not stop the gateway.** It stops only the card server calls.
- **Limits.** `SMS_MAX_PARTS` is 6 (918 GSM-7 or 402 UCS2 characters), and bodies are capped at 1000 bytes of UTF-8. A longer SMS is reported `ok:false, error:"too long for the SIM"` and goes to the gateway. UCS2 covers the BMP only: emoji are sent as U+FFFD. GSM-7 uses its extension table (`^{}\[~]|€`), and an escape pair is never split across parts.
- **`parts` and `ref` on reports.** On failure, `parts` is the number of parts already accepted by the network (0..n-1). `ref` lists the `+CMGS` references joined by commas, e.g. `"12,13"`.
- **`test_sms` runs while paused.** Pause only stops claims. `test_sms` numbers are normalised on the device too: 10 digits `9[678]…` get the `977` prefix.
- **Command list size.** At most 3 commands are taken from one heartbeat. The rest stay `picked` on the server.
- **Automatic SIM restarts back off.** Restarts triggered by the firmware (3 timeouts, 5 min unregistered, no answer) wait 0, 5, 10 and 20 minutes, then every 30 minutes, until the SIM registers again. Manual restarts from the console or the web page happen at once.

## Phone: inbound SMS, calls, call forwarding, delivery reports (fw 8266-1.2.0, 2026-12-06)

Owner + manager read and reply on the console **Phone** page; forwarding, delivery-report
switch and opt-out removal are owner-only. The firmware never decodes inbound PDUs: it relays
raw hex and the Edge Function decodes with `npm:node-pdu@2.1.2`. Times come from the device
clock (`at`, unix seconds UTC), not the PDU's SCTS.

### Edge Function op `inbound`
`POST {op:"inbound", items:[...]}` with 1..10 items, each one of:
- `{"k":"sms","at":<unix>,"pdu":"<hex as read by AT+CMGR/CMGL, SCA included>"}` (pdu ≤ 400 hex chars)
- `{"k":"dlr","at":<unix>,"pdu":"<hex of the +CDS line>"}`
- `{"k":"call","at":<unix start>,"end":<unix end>,"from":"<+CLIP number, may be empty>","rings":<int>}`

Reply `200 {"decision":"ok","accepted":<n>}`. Items are idempotent: the server
dedupes SMS/DLR on sha256(pdu) per device and calls on (device, from, at). So the firmware
deletes an item from its queue only after a 200; a retry of the same batch is harmless. An
item the server cannot decode is counted as accepted and logged (not retried forever).
Other statuses as for every op (401/403/400/500).

### Heartbeat reply additions
`delivery_reports` (bool, default true), `forward` = `{"number":"98XXXXXXXX"|null,"after_sec":15,"state":"off|pending|on|failed"}`.
Firmware sets TP-SRR on new sends while `delivery_reports` is true. Forward state is changed
only through commands below; the heartbeat values are informational.

### New device commands (`device_command_kind`)
- `set_call_forward` args `{"number":"98XXXXXXXX","after_sec":5..30}` →
  `AT+CCFC=2,3,"+97798XXXXXXXX",145,1,<after_sec>`; done ok/failed with the modem reply.
- `clear_call_forward` args `{}` → `AT+CCFC=2,4`.
- `check_call_forward` args `{}` → `AT+CCFC=2,2`; result text `on +97798…/15` or `off`.
`command_done` result for these three is parsed by the server to update `sms_modems.forward_state`.

### Report change
`report` results' `ref` may now be up to 40 chars: comma-separated TP-MR per part in part
order (e.g. `"12,13,14"`). The server stores them as `notification_messages.sim_refs smallint[]`.

### Firmware behaviour
- Init (and after every SIM restart, once READY): `AT+CLIP=1`, `AT+CNMI=2,1,0,1,0`, `AT+CPMS="SM","SM","SM"`.
  Then `AT+CMGL=4` sweeps stored messages.
- `+CMTI: "SM",<n>` → `AT+CMGR=<n>` → the line after `+CMGR:` is the PDU → queue `sms` item → `AT+CMGD=<n>`.
- `+CDS: <len>` → the next line is the status-report PDU → queue `dlr` item.
- `RING` / `+CLIP: "<num>",...` → call in progress (no `ATH` any more; the network forwards on
  no-answer). Call ends at `NO CARRIER` or 8 s without `RING` → queue `call` item.
- Queue persists in LittleFS (`/inbox.q`, cap 100 items, oldest dropped), uploaded by the gateway
  loop after `report` and before `heartbeat`.

### Server behaviour (migration 20261206130*)
- `sms`: multipart parts (UDH ref/total/seq) are held in `sms_inbound_parts` and assembled into
  one `sms_inbound` row when complete, or after 10 min with `[part missing]`. Sender matched to
  a member (then visitor) by `normalise_msisdn(phone)`.
- Keywords (whole message, case-insensitive, trimmed): `STOP`, `UNSUBSCRIBE`, `BAND`, `बन्द` →
  row in `sms_opt_outs` and one confirmation SMS; `START` removes it and confirms.
  Opted-out numbers get no `announcement` SMS (row `skipped`, `last_error='opted out'`);
  reminders and receipts still go.
- `dlr`: matched to this device's `route='sim'` `notification_messages` row with the same
  `to_address` and the MR in `sim_refs`, sent in the last 3 days, newest first. TP-ST 0x00 →
  part delivered; all parts → `delivery_status='delivered'`, `delivered_at`. TP-ST ≥ 0x40 →
  `delivery_status='failed'`. 0x20–0x3F (still trying) ignored.
- `call`: row in `sim_calls` with `forward_to` = the forwarding number at that moment.

### Firmware deviations (1.2.0)
These are the places where door-lock-8266 fw 8266-1.2.0 differs from, or adds to, the Phone section above.
- **The sweep finds messages but does not relay them.** `AT+CMGL=4` collects the indexes of received messages (stat 0/1). Each message is then read again with `AT+CMGR=<n>`, saved to `/inbox.q`, and only then deleted with `AT+CMGD=<n>`. The reason is that a LittleFS write in the middle of a long CMGL listing would stall the loop long enough to overflow the SoftwareSerial buffer. With one `AT+CMGR`, the modem has nothing more to send after the PDU line. Indexes waiting to be read or deleted are kept in RAM bitmaps (0..255).
- **The sweep repeats every 10 min**, as well as after each SIM (re)start. This recovers a `+CMTI` that was lost on the UART and keeps the SIM storage from filling up.
- **Stored MO messages are left alone.** Stat 2/3 messages (stored unsent or sent, for example from a phone the SIM was in before) are not relayed and not deleted.
- **A status report found in SIM storage is sent as `dlr`.** A PDU read by CMGR/CMT is queued as `dlr` when its TP-MTI is 2, and as `sms` otherwise.
- **`+CMT` is handled too.** A message the modem delivers directly instead of storing it (for example class 0) is queued as `sms`.
- **Damaged PDUs are dropped.** A PDU line must be hex, and its length must match `1 + SCA + <len>` from the `+CMGR` / `+CMT` / `+CDS` header. A damaged `+CMGR` read stays on the SIM and is read again on the next sweep. A damaged `+CDS` report is lost. Because `+CDS` is unsolicited, it can arrive during a TLS request, and bytes may then be lost. The firmware holds HTTPS back only while its own `AT+CMGR` / `AT+CMGL` is running.
- **Batches are limited by size as well.** A batch holds at most 10 items and about 1.6 KB of JSON (`INBOX_BATCH_BYTES`), so in practice about 4 SMS PDUs, or 10 calls or reports, go per request. This is to protect the TLS heap. Items are stored as ready-made JSON lines and sent verbatim.
- **HTTP 400 drops the oldest item after 3 tries.** When `inbound` gets HTTP 400 three times in a row, the oldest item is dropped so that a bad record cannot block the queue. Other non-200 codes retry after 30 s, and 401/403/404 use the usual 5-minute backoff.
- **`at` / `end` are 0 without a clock.** They are 0 only if the device has no time from any source (NTP, GSM or `server_time`). A call's `end` is the time of the last `RING` when the ringing stopped (8 s timeout), or the time of `NO CARRIER`. `rings` is at least 1. `from` keeps only `0-9 + * #`.
- **Results of the forwarding commands.** An ok `set_call_forward` reports `on +977XXXXXXXXXX/<after_sec>`, an ok `clear_call_forward` reports `off`, and `check_call_forward` reports `on +977…/<time>` (just `on +977…` when the network gives no time) or `off`. Only `+CCFC` lines with class bit 1 (voice) count. A failure reports the modem's error text (for example `+CME ERROR: …`) or `timeout`. `after_sec` is clamped to 5..30 (default 15). The number goes through the same normalisation as `test_sms`. These commands are refused at once when the SIM is not ready or not registered.
- **Inbound and dropped counts are local.** The inbound queue length and the number of items dropped as overflow are shown on the web page and in `/status.json`, but they are not sent in the heartbeat.

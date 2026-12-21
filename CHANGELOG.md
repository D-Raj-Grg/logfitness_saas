# Changelog

What changed in the Lord of Gyms staff console, newest first.

No release has been cut yet, so entries are grouped by the day the work landed
on `main` rather than by version. Each one names the commit, because the commit
messages carry the reasoning and this file only carries the outcome.

Two conventions worth knowing while reading:

- **Security** entries describe holes that existed in this repository's history
  and are now closed. Nothing here shipped to a paying gym; the project has been
  in Phase 0-2 development throughout.
- Anything under **Database** changes the Supabase project. Migrations live in
  `supabase/migrations/` and are applied through the Supabase MCP, so they are
  already live by the time the commit lands.

---

## 2026-12-21 — Front desk reader keeps its card list up to date (fw 1.4.5)

- **Fixed** The front desk reader saved the card list only once after each restart, so a removed
  card or a frozen member could still get in until the next one. It held a file open during the
  request, and a bug in the ESP32 network library closed that file. Files are now never open
  during a request.
- **Fixed** The same mistake in the tap upload could drop waiting taps when more than 50 were queued.
- **Added** The reader's page and `status.json` say why the last list update failed.

## 2026-12-21 — A new reader key no longer locks the door

- **Fixed** Turning the SIM modem on, or making a new key, no longer stops the reader. The new
  key waits and the old one works until the reader first connects with the new one. On
  2026-12-20 a 14 second on/off shut the front desk reader out for 20 hours.
- **Security** SMS now needs a key only an owner has seen (`devices.key_owner_only`), whatever the
  SIM switch says.
- **Added** *Block old key now* for a leaked key or stolen reader, *Cancel* for a waiting key, and
  a dashboard and Devices warning for a reader that is offline or still uses a replaced key.
- **Security** Changing a reader needs the Devices permission in the database too, not only in the console.
- **Database** `20261221100000_safe_device_keys`, `20261221110000_device_permission_guard`.

## 2026-12-18 — Faster-feeling screens, announcement templates, auto app invite

- Phone, Payments, Visitors, Cards, Check-in, Staff and member pages answer a click at once: the tab or filter moves straight away and the body shows a skeleton until the server replies.
- Visitors: an "Already members" tab replaces the banner and popup; a match drops off 14 days after the member joined.
- Settings → Notifications: "Invite to member app" sends the app invite with a PIN to a new member, once. On by default.
- Announcements: the table fits the screen with a "More" for long messages, the composer offers ready-made messages, and no dialog is taller than the screen.
- The gym's logo shows in the sidebar; Revenue and Attendance compare the period with the one before.

## 2026-12-18 — Women Gate SMS no longer goes silent on low memory (fw 8266-1.3.2)

- **Firmware (8266-1.3.2):** the SMS gateway needed a 20 KB free block before each server call. With the heap fragmented it skipped every call for 40 minutes without an error, so the console showed the SIM offline while the board page and the card sync looked fine. It now needs 17.5 KB in one block and 26 KB free (what TLS really takes). If it still has to wait 10 minutes, the board restarts itself when idle (door shut, no tap for 15 s, no SMS, USSD or call in flight, at least 15 min after boot). The board page shows the largest free block, a "SMS waiting: low memory" line and a note after such a restart; `/status.json` adds `max_block`, `heap_frag`, `boot_after_low_memory` and `sim.low_memory_wait_s`. Includes 8266-1.3.1. Flashed OTA 2026-12-18.

## 2026-12-18 — Staff trash

- Staff: a bin icon on each row (and on their page) moves a person to the trash. They lose access, cannot sign in, and leave the team list; their payments, check-ins and sessions stay. "Trash (n)" lists them with Restore (they come back Deactivated) and, for owners, Delete forever, which only works for someone with no history.
- Adding someone whose email belongs to a trashed person says to restore them instead.
- Database: `staff.deleted_at` / `deleted_by`, trigger `a_staff_trash` (forces inactive, refuses self, needs staff.edit, same reach as other staff edits: non-owners only front desk/trainer at their branches, never the last owner), `guard_staff_hard_delete` (delete only from the trash).

## 2026-12-17 — Custom roles without a base role, and activating staff directly

- Roles: a custom role is any mix of permissions, so one person can be trainer and front desk. "Add all from" copies a default role's ticks. Managers can now edit front desk and trainer level roles; owners edit every role but Owner.
- Anyone whose role has "My sessions" can be picked as a trainer and completes or marks their own sessions.
- Staff: the list is the page now; "Add staff" opens a side panel, where "Activate now" sets a password so they are active at once, and unticked leaves them Invited. Invited people are listed first, with Activate and Copy invite. The form no longer claims an email was sent when the gym has no email set up.
- Database: `staff_role_level`, `can_manage_role`, `save_staff_role` (ignores the base role it is sent), role policies. Managers cannot edit a role used at a branch they do not run, or delete one that still has people (`role_within_reach`).

## 2026-12-11 — When each message goes

- Notifications: "Waiting" is now Queued (place and rough wait), Sending, Retrying, Scheduled or On hold; sent rows show sent and delivered times. A line above the table says how long the queue takes.
- "Send next" moves a waiting SMS to the front of the SIM's queue. Database: `priority_at`, `prioritise_notification`.
- "Sent" and "Delivered" are separate: Delivered only once the network confirms. Database: `pin_messages_waiting` returns the times.

## 2026-12-11 — Retry from the Failed pill

- Notifications: the "Failed" pill opens a list of what can be sent again, one tick per person, newest 25 ticked. The table's checkboxes are gone; bulk retry covers failed messages only.
- The page says when the mobile network is refusing the SIM's SMS (owner).
- Fixed: a message the paused SIM never tried used up one of its tries. Database: `sms_modem_report`, retry-window trigger.

## 2026-12-11 — Retry options and invite again

- Bulk retry: tick reasons to send; old, already paid or renewed, and left members are held back unless ticked; send 25 / 50 / 100 / all.
- Invite to app can be sent again: five audiences, a reminder that keeps the PIN, choice of gap (none to 30 days) and batch size; bulk sends skip opted-out members.

## 2026-12-11 — Member profile, visitors, toasts

- Security: writing a member note now needs access to the member's branch.
- Users & Roles opens on the Staff tab.

- Header: check in, call, WhatsApp, SMS, photo from phone, what is missing from the record.
- Key numbers, a 12-week visit calendar, and one activity timeline; six tabs instead of seven.
- Visitors is now a call-back list: tabs with counts, waiting time, call / WhatsApp / log call, edit, mark already-members as joined. Database: `visitors.follow_up_on`, `last_contacted_at`, `visitor_member_matches`.
- Saves show a toast (top right); editing a member returns to the profile.
- Undo a check-in clicked by mistake (today, desk check-ins only); the check-in answer is one line. Database: `undo_check_in`.
- Softer focus on text boxes.
- Staff notes with a follow-up date, listed on the dashboard under "Follow-ups due". Database: `member_notes`.
- Fixed: camera photos were too big for the member form; a photo change refused by branch access reported success and deleted the old photo.

## 2026-12-11 — Compact screens

- Less padding and smaller corners; report links moved to the top; blank space under report charts removed.

## 2026-12-11 — Dashboard rebuilt around today

- Tiles compare today with a normal day of the same weekday, and carry money at stake (reports permission only).
- "Do today" tap-to-call lists: renewal requests, expiring in 7 days, walk-ins, not seen, PIN resets; empty ones are hidden.
- This month's money against last month's, check-ins by hour against usual, one latest-activity list. Database: `dashboard_today`.

## 2026-12-11 — Reports with charts and "contact today" lists

- **Reports front page:** who to contact (expiring in 14 days, lapsed in 30, not seen 14+ days, walk-ins not followed up, slow new joiners) with tap-to-call, money against last month, joined vs lost, busy hours, walk-in funnel. Database: `reports_overview`.
- **Charts** on Revenue, Movement, Plan mix, Attendance, Absent, Trainers, Daily collection and Arrears.
- **Fixes:** Plan mix value ignored discounts; report date ranges ended on yesterday between midnight and 05:45 Nepal time.

## 2026-12-11 — Search boxes (branch `feat/search-ux`)

- **All list searches** (Members, Cards, Visitors, Notifications, Phone): search box first, searches as you type (no Enter), skeleton until rows land. Shared in `components/app/url-search.tsx`.
- **Type-ahead boxes** (check-in, assign card, class booking, new message): one request at a time, only the newest answer shown, "could not search" is not "no matches" (`hooks/use-debounced-search.ts`, test `scripts/latest-only.test.mjs`).
- **Fixes:** special characters in a search (`lib/db/like.ts`); Visitors "Everyone" showed only "To call back"; Members page past the end errored; Cards "Rows" selector did nothing; a double Enter at check-in could check a member in twice.

## 2026-12-11 — Bulk retry, reader IP link, SMS centre number

Migrations applied and `rfid-sync` v5 deployed 2026-12-11. Firmware not flashed yet; see TASKS.md.

- **Notifications:** tick failed messages, or "Select all failed" under the current filters, then Retry. A confirm box shows how many go, how many are older than 7 days, and how many app invites / PIN texts get a new PIN (needs `members.app_invite_bulk`). A member gets at most one new PIN per press, an older text is never sent once a newer copy exists, and a member who has signed in since keeps their PIN. Test: `node --test scripts/bulk-retry.test.mjs`.
- **Settings → Devices:** the reader's LAN IP with an "Open settings" link (works on the gym WiFi only). Database: `devices.lan_ip` (private IPv4 only), `device_report_ip` (migration `20261211100000`); `rfid-sync` reads `x-device-ip`.
- **Phone → Settings:** "SMS centre number" card, read from the SIM or change it (owner only). Database: commands `check_smsc` / `set_smsc`, `sms_modems.smsc` (migrations `20261211100100`, `100200`).
- **Not built, on purpose:** a country-code option. The reader already sends every number as +977, the normal form.

## 2026-12-11 — Door readers report their LAN IP (fw 1.4.3, 8266-1.3.1)

- **Firmware:** every `rfid-sync` request from both door readers carries `x-device-ip`, the reader's LAN IPv4 address. Compiled, not yet flashed.
- **Firmware (8266-1.3.1):** SIM modem commands `check_smsc` and `set_smsc` read and set the SIM's SMS centre number (`AT+CSCA`); `set_smsc` accepts only 12-13 digits starting 977 and confirms by reading it back. Compiled, not yet flashed.

---

## 2026-12-10 — Custom staff roles and permissions

- **Roles:** an owner can make roles beyond owner / manager / front desk / trainer. Each is built on one of those four base roles, which stays the ceiling; a role can only switch permissions off inside it. The four built-in roles start with everything their base role allowed, so nothing changes until a role is edited. An owner always keeps Team and Roles.
- **Database:** `permissions` (43 keys), `staff_roles`, `staff_role_permissions`, `staff.role_id` kept in step with `staff.role` by trigger; `get_my_permissions()`, `has_permission(key)`, `save_staff_role(...)`. Staff rows: inviting, role / status / branch changes need `staff.edit`; nobody changes their own role (migrations `20261210100000`..`100600`).
- **Database:** permission checks inside `record_payment`, `renew_membership` (payments.collect), `refund_payment`, `reverse_payment`, `freeze_membership` / `unfreeze_membership`, `cancel_membership`, `adjust_membership_dates` / `adjust_membership_discount`, `send_member_notification`, `invite_members_to_app_bulk`, the four PIN RPCs and `create_card_stock_range`; service and cron callers are unaffected (migration `20261210100100`).
- **Fix:** deleting an org was refused by the built-in-role guard; `staff.role_id` was not writable by signed-in staff.
- **Gate:** `supabase/tests/staff_permissions.sql`.
- **Password reset and account linking need `staff.edit`** (found while merging the provenance work): `link_staff_account_by_email` (migration `20261210100900`, applied) and the `staff-password-reset` Edge Function now refuse a manager whose custom role lacks it. The function change takes effect once it is redeployed; built-in roles are unaffected.
- **Security:** `link_staff_account_by_email` let a token with no staff role (a members'-app login) through, because `null not in (...)` never raises. Refused now (migration `20261210101000`, applied).

---

## 2026-12-10 — Staff logins carry their provenance (adopt-then-reset closed)

- **Security (console and function):** "adopt, then reset" took over any login nobody had linked to staff. A manager can edit the email of an unlinked staff row, so they pointed it at an unreferenced auth user (a member-app login, a stray sign-up); the first *Reset password* linked that user to the row (it only sent a reset email), and the second passed the account check (email matches, no other staff or member on it) and wrote a password the manager chose. Now the database records **how** each link was made and a password is written only to a login the row's own person made or this flow created. Anything else gets the reset email, however clean the account looks.
- **Database (applied to production 2026-12-10, before the function deploy):** migration `20261210083338_staff_account_provenance.sql` adds `staff.account_link` (`'self'` the account holder linked themselves, `'created'` the reset flow made the account, `'adopted'` an existing user attached by email, null not linked). Not client-writable: no `anon`/`authenticated` INSERT/UPDATE grant, asserted in the migration. Set by the SECURITY DEFINER writers: `create_org_with_owner` -> `self`, `link_staff_account` -> `self` or `adopted` (below), `link_staff_account_by_email` -> `adopted`; the service role promotes `adopted` -> `created` right after it creates an account (guarded by row id, auth user and the `adopted` label). `create_org_with_owner` existed only in production and is now in the repo. Existing rows are backfilled: signed in -> `self`, never signed in and the auth user created after the row -> `created`, else `adopted` (production: 8 `self`, 3 `created`).
- **A claimed invitation is `self` only for an account created after the invitation.** `/auth/link` calls `link_staff_account()` for any signed-in console user with no staff row, so a manager could invite (or retarget an unlinked row to) the email of a pre-existing login, wait for that person to open the console, and then reset their password. Now `link_staff_account` labels the claim `self` only when the auth user was created after the email was put on the row (the person signed up in answer to the invitation); an older account is linked as `adopted` (reset email only). The clock is a new server-maintained `staff.email_attached_at` (set at insert, restarted when the email changes, not client-writable), **not** `invited_at` / `created_at`: managers can write those two, so they could back-date a row.
- **Member logins are never adopted as staff:** `link_staff_account_by_email` refuses an auth user that a member row references and any staff email ending `@members.invalid` (the synthetic logins the members' app mints), even before such a login exists.
- **A linked row's email can no longer be edited by anyone signed in except its own account holder** (new trigger `staff_guard_linked_identity`; unlinked rows stay editable for invite typos; the service role and SECURITY DEFINER code are unaffected). Clearing the link instead would silently log the person out of the staff app, and let a manager do that to a covered colleague. The trigger also nulls `account_link` whenever `auth_user_id` becomes null (auth user deleted).
- **Edge Function `staff-password-reset` and console `resetStaffPassword`:** a row linked as `adopted`, unlabelled or unknown never gets a password written: the standard reset email goes to the row's email and the answer is the existing `200 linked_reset_email_sent` (same message). The label is checked before the account check and before any side effect. The create path now also refuses to report "Account created" if the relink found a different account than the one just created (the row's email can change in between).
- **Tests:** `supabase/tests/staff_account_provenance.sql` (in `db:test`; the attack step by step, the writers, the email rule, the service-role promotion, the back-dated-invitation case, the member refusals) and 12 new `deno test` cases in `supabase/functions/staff-password-reset/handler_test.ts` (53 in all). Dry-run against production inside a rolled-back transaction passed with the other session's `a_staff_*` triggers in place.

---

## 2026-12-10 — Staff password reset for Gym Tross (Edge Function deployed, migration applied)

- **Edge Function `staff-password-reset`** (`verify_jwt: true`): the Gym Tross app's twin of the console's *Reset password*. `POST {staff_id, password}` with the staff member's own session token. Same rules and sentences as `resetStaffPassword`: owner/manager only, not yourself, a manager only resets front desk and trainers on branches they cover, the target is read through the caller's RLS, a linked account gets the new password, an unlinked row with no account gets one created, and an existing account found by email is linked and sent a reset email instead of having its password overwritten. The caller comes from `current_staff()` on their own JWT, never from the body; the service role is used only after every check. The password is never echoed or logged.
- **Security (console and function):** a manager could set a front-desk row's `staff.auth_user_id` to the owner's auth user and then reset "that person's" password, taking over the owner's login. Now: a password is written only to an account whose email is the staff row's and that no other staff row or member references (`lib/staff-account.ts`), refused with the generic "You cannot reset that person's password."; and a manager may only reset staff whose branches are all branches they cover (`coversBranches`).
- **Fix:** the "linked, reset email sent" path pointed at `/auth/callback`, which could never complete; it now lands on `/forgot-password` and the message says they can use "Forgot your password?".
- **Database (applied to production 2026-12-10):** migration `20261210060000_staff_auth_user_id_not_client_writable.sql` revokes INSERT/UPDATE on `staff.auth_user_id` from `authenticated` and `anon` (the other columns are granted back); only `link_staff_account`, `link_staff_account_by_email` and `create_org_with_owner` (all SECURITY DEFINER) write it. Test: `supabase/tests/staff_auth_user_id_locked.sql`. The table-level INSERT/UPDATE grant on `staff` is gone, so a column added to `staff` later must be granted to `authenticated` explicitly (noted in the migration).
- **Tests:** `supabase/functions/staff-password-reset/handler_test.ts` (41 `deno test` cases over the decision logic with fake ports; also checked case by case against the real zod schema). First function in the repo with automated tests: run `DENO_NO_PACKAGE_JSON=1 deno test --no-lock supabase/functions/staff-password-reset/`.
- **Housekeeping:** `.claude/worktrees/` is git-ignored.
- **Shipped 2026-12-10** with the owner's go-ahead: the migration was applied to production first, then `staff-password-reset` was deployed (`verify_jwt: true`), then this branch merged for the console.

---

## 2026-12-10 — SIM send pacing

- **SMS routing card:** two new SIM settings, *Gap between SMS* (default 30 s, shows "about N SMS an hour") and *Pause after network refusal* (default 30 min). A `Network out of order` error now carries a plain explanation (operator block for sending fast; call Ncell 9005 if it lasts).
- **Firmware 8266-1.3.0:** waits the gap between SMS and between the parts of a long one (was a fixed 4 s, parts back to back); after a network refusal takes no work for the pause time instead of failing the whole queue; board page shows the pace, a countdown and *Resume sending now*; a test SMS that gets through lifts the pause.
- **Database:** `sms_modems.send_gap_sec`, `network_pause_min`; `update_sms_modem_settings` takes both; the heartbeat returns them (migration `20261210051000`).

---

## 2026-12-10 — SIM modem stuck on a failed send; waiting PIN messages visible

- **Fix (sms-modem v4):** a send that failed before its first part (`+CMS ERROR: Network out of order`) was reported by the board with `parts: 0`; the function only took 1..10, answered 400, and the board kept re-sending that report and claimed nothing new. 64 app invites sat queued. Now 0..10 is accepted; rejected requests are logged.
- **Notifications:** app invites and Forgot PIN texts still waiting are listed above the log with the PIN masked (`pin_messages_waiting`, migration `20261210050900`) and counted in Waiting, instead of looking missing.

---

## 2026-12-10 — Who is on the member app

- **Members list:** each row shows "On app" (signed in) or "Invited" (not signed in yet); the header counts active members signed in, invited and waiting, and not invited.
- **Member page:** "App activity" under App & door access lists each invite (SMS/email, which link, sending / sent / delivered / failed) and first and last app sign-in.

---

## 2026-12-10 — Invite many members to the app at once

- **Members:** owners and managers get "Invite to app" on the Members page. Choose who (not on the app yet, or all active members), the wording and SMS or email; it shows how many will get it and a sample of the text. Each member gets their own new PIN. Anyone invited in the last 7 days is skipped, so pressing it again only reaches new people.
- **Database:** `app_invite_bulk_count`, `invite_members_to_app_bulk`, migration `20261210050800`.

---

## 2026-12-10 — Invite to the app with PIN, download links, APK upload

- **Members:** "Invite to the app" now makes a new PIN and texts (or emails) the member the download link, their login (card no or phone) and the PIN. Four formats: download page, iPhone link, Android link, or custom text. Live preview with the PIN hidden, QR for a member at the desk. The Mobile app line shows Not invited / Invited by SMS / Signed in to the app. (6d32e82, 585a4fb, 515dcd9)
- **Settings:** new Member app card (owner): iPhone link, Android APK upload or link, download page link; public `/get-app/<gym>` page sends each phone to the right place. Three new rows on Notifications → Wording. (ecac1d9)
- **Security:** invite PINs follow the Forgot PIN rules; `{{pin}}` must stand alone, never in a subject; whole digit runs scrubbed; typed links and over-long rendered invites refused. (e9ae9aa, 4608987)
- **Database:** migrations `20261210050000`..`050300`; bucket `app-builds`.

## 2026-12-10 — SMS: one route, no fallback; Notifications settings in tabs

### Changed

- **SMS goes one way only** (branch `feat/sms-single-route`). Settings -> Notifications -> Sending
  has **Send SMS through: SIM / Gateway**. With SIM picked, the paid gateway is never used for SMS,
  even when the SIM is offline: messages wait and go out when it is back. This fixes a welcome SMS
  that went to Sparrow (and failed, no token) while the SIM was off for a minute.
- **Automatic retries, owner-set.** Retries (1-10, default 4) back off 1, 5, 15, 60 minutes; a
  message still not out after "Give up after" (1-72 hours, default 24, counted from its send time)
  is marked Not sent. An invalid or barred number fails at once, with no retries.
- **Send again** gives a message a fresh set of tries and a fresh window, on the route picked now.
- **Settings -> Notifications** is three tabs (Sending, Automatic messages, Wording) instead of
  one long page. Switches and inline fields save on their own; gateway credentials keep Save.
- Message log and Announcements say why SMS cannot go out on the chosen route (SIM not set up,
  SIM offline since, gateway not connected).

### Database

- `20261210010000_sms_single_route`: `sms_route` / `sms_retry_max` / `sms_give_up_hours` settings,
  `notification_messages.retry_window_started_at`, routing, claim, report, reaper and retry rewritten.
- `20261210020000_sms_give_up_from_send_time`, `20261210030000_sms_retry_window_future_only`:
  give-up clock starts at the send time; rows over a lowered retry limit fail.
- `sms_modems.fallback_after_min` and `max_sim_attempts` are no longer read.

---

## 2026-12-09 — Freeze: 7 days, once per membership, a plan perk

### Changed

- **Freeze** (PR #26, `8aa9838`) is limited to 7 days, once per membership, only on plans that
  include it (`plans.freeze_days`). The owner can switch freezing off for the gym. The member page
  shows freeze days left.

---

## 2026-12-09 — Forgot PIN: requests, SMS delivery, auto-send (branch `feat/pin-reset`)

### Added

- **Forgot PIN.** Members ask from the app's sign-in screen (Edge Function `pin-reset`); the desk sees
  "App PIN resets" on Member requests, a badge, a dashboard card and a live toast, and can text a new
  PIN to the phone on record (never shown to staff) or hand one over. Owner setting "Auto-send a new
  PIN by SMS when a member asks" texts it automatically, at most once a day per member.

### Database

- `pin_reset_requests`, `pin_reset` event, `public_pin_reset_request`, `send_member_pin_sms`,
  `handle_pin_reset_request`, `pin_reset_auto_sms` setting (migrations `20261209150000`, `150100`, `20261210040000`..`040003`).

### Security

- A texted PIN is hidden from staff while queued, scrubbed to `******` once final (incl. failed), masked
  on the Phone page, and cannot be re-queued. The public endpoint answers the same for members and
  strangers, with a fixed reply floor against timing.

---

## 2026-12-08 — Women gate opens: low-trigger relay (fw 8266-1.2.1)

### Fixed

- **Women-gate door never opened** (branch `fix/relay-active-low`). Cards were read and allowed,
  but the relay board is low-level trigger: idle LOW held it on, and a 3.3 V "open" could not
  release a 5 V board. `RELAY_ACTIVE_HIGH 0` now drives IN open-drain (input = off, LOW = on),
  which also keeps the door shut while the chip boots. Flashed over USB; door confirmed opening.

---

## 2026-12-08 — "Send now" for automatic messages

### Added

- **Send now** (branch `feat/send-now`) next to the renewal reminder, dues reminder, birthday
  greeting and visitor follow-up in Settings -> Notifications. The owner sees how many people it
  reaches, a real rendered sample and a test send, and chooses whether people who got the same
  message in the last 3 days get it again. Wording is the saved template, rendered per person in
  Postgres. Owner only.
- Settings' gateway **Send test** works on the SIM alone.

### Database

- `20261208150000_send_now.sql`, `20261208150100_send_now_review_fixes.sql`:
  `send_now_candidates` / `send_now_recent` (internal), `send_now_preview`,
  `send_notification_now`. Test: `supabase/tests/send_now.sql`.

---

## 2026-12-08 — SMS on the gym's own SIM alone; women-gate board sync fix

### Fixed

- **SIM-only SMS** (branch `fix/sim-only-sms`). With an SMS modem and no paid gateway, every
  send path refused ("There is no sms gateway configured yet, so nothing would go out") and no
  automatic message was queued. `public.org_can_send(org, channel)` now accepts an active gateway
  **or** an enabled SIM modem; the 13 functions that gated on a gateway call it. With no SMS
  gateway, a queued SMS waits for the SIM up to 24 h (batch leaves it, SIM claims past the
  10-minute fallback window), then is skipped as before. Email still needs an email gateway.
- **Women-gate board crashed on card sync** (fw 8266-1.2.0, ESP8266). TLS leaves ~6.5 KB heap;
  a 100-card page came back empty, then `Unhandled C++ exception: OOM`. `SYNC_PAGE_LIMIT` 100 → 25.

### Database

- `20261208140000_sim_only_sms.sql`: `sms_sim_only()`, `org_can_send()`, `sms_left_for_sim()`
  widened, `sms_modem_claim()` 24 h window in SIM-only mode, gateway gates patched in place.
  Test: `supabase/tests/sim_only_sms.sql`.

---

## 2026-12-07 — App visit bookings on the Visitors list

### Added

- **Visits booked in the members' app** (branch `feat/visit-requests`). A signed-out person
  picks a day in the app and the booking lands on **Visitors** as a row marked **App**, reading
  "Wants to visit {date}" (and "Wanted to visit" once the day has gone by without them). The new
  **Source** filter "From app" lists the soonest day first. **Arrived** (owner, manager, front
  desk) is one tap when they walk in: the visit is dated today, a new row becomes contacted and
  the welcome SMS goes out if the gym's rule is on. A sidebar badge on Visitors counts app
  bookings still `new`.
- **Match hint for the desk**: an app row says "Matches member M00xxx" when the number is a
  member's and "Visited before" when an earlier desk visitor (or arrived booking) has it, matched
  on the normalised number. Staff only; the booking endpoint answers a member and a stranger
  identically.
- **Edge Function `visit-request`**: `GET ?org=<slug>` (or `POST {action:"days"}`) returns the
  bookable days, a `POST` books. Per-IP limits of 60 reads and 5 bookings an hour; keyed on
  `sb-forwarded-for`.

### Changed

- **No text reaches an app booker before Arrived** (owner decision). The welcome on insert, the
  daily follow-ups and visitor announcements (and their audience count) skip an un-arrived app
  booking, and so does a by-hand send: `visitor_message_target` now refuses an un-arrived
  booking, which covers the console and Gym Tross alike. The row menu hides "Send welcome SMS"
  and "Send message…" for it.

### Database

- Migrations `20261207100000` … `20261207100300` (applied): `visitors.source` and
  `visitors.arrived_at`, `public_visit_days`, `public_visit_request` (service role only),
  `mark_visitor_arrived`, `send_visitor_welcome`; `visitor_message_target` refuses an
  un-arrived app booking. LOG's Saturday weekly-off is set. Gate:
  `supabase/tests/visit_requests.sql`.

---

## 2026-12-06 — Phone: SMS replies, call log, call forwarding, delivered ticks

### Added

- **Phone page** (`/phone`, owner + manager): SMS threads per number with the member's
  name, replies from the console (SIM first, gateway fallback), ✓ sent / ✓✓ delivered /
  ✗ not delivered on each message, a call log of who rang the gym SIM, and live toasts
  plus a sidebar badge for new SMS and missed calls. Settings: forward unanswered calls
  to the owner's phone after 5–30 s (operator call forwarding), delivery reports on/off,
  and the list of numbers opted out of offers.
- **STOP / UNSUBSCRIBE / BAND / बन्द** from a member opts their number out of
  announcements (reminders and receipts still go); START opts back in. Both send one
  confirmation SMS.
- **Firmware 8266-1.2.0**: reads incoming SMS and delivery reports off the SIM, logs
  calls (no more auto hang-up, so the network can forward), runs the forwarding
  commands, and relays everything through a LittleFS queue that survives reboots. PDUs
  are decoded in the `sms-modem` Edge Function with `node-pdu`, not on the board.

### Database

- Migrations `20261206130000` … `20261206130300` (applied): `sms_inbound`,
  `sms_inbound_parts`, `sim_calls`, `sms_opt_outs`, `sms_modem_receipts`, delivery
  columns on `notification_messages`, forwarding columns on `sms_modems`, the
  `sms_modem_inbound` device RPC and the `phone_*` staff RPCs. Gate:
  `supabase/tests/sms_phone.sql`.

---

## 2026-12-06 — SIM800L SMS gateway on the women-gate board

### Added

- **The gym's own SIM as SMS route** (d37798c, eb7fc02, a935418). The women-gate
  NodeMCU drives a SIM800L and pulls queued SMS through the `sms-modem` Edge
  Function with its device key. SIM goes first while online and under its daily
  limit; the paid gateway takes anything older than `fallback_after_min` or past
  `max_sim_attempts`. Console: Settings → Notifications → SMS routing card with
  live status and Restart SIM / Check balance / Test SMS, a "Via" column in the
  delivery log, and a SIM modem toggle on Devices. Firmware 8266-1.1.0 adds the
  AT engine, PDU (GSM-7 + UCS2 Nepali, multipart), network time in place of the
  DS1307, and a SIM section on `http://women-gate.local/`. Wiring guide:
  `firmware/door-lock-8266/wiring.pdf`.

### Security

- **SIM modem control is owner-only** (b550ad0, 51926a6, f7e7a34). A modem reads
  every SMS of the org, so only the owner can turn it on, change its settings or
  rotate its key; turning a reader into a modem replaces its key (shown once to
  the owner), and a row lock closes the race with a concurrent manager rotation.

### Database

- Migrations `20261206120000` … `20261206120700` (applied).

---

## 2026-12-06 — Door lock for the women-side gate (ESP8266)

### Added

- **`firmware/door-lock-8266/`**, a screenless card lock for a second door on a
  NodeMCU (ESP8266) + RC522 + 5 V relay + optional DS1307. It speaks the same
  `rfid-check` / `rfid-sync` protocol as the Front Desk reader, so the backend
  needs no change: same allow/deny rules, attendance and staff clock-in. Ported
  from fw 1.4.2: cache-first taps, offline queue, sync backoff, RC522 health
  check, daily 04:00 reboot, OTA (port 8266), and a password-protected status page.
  The relay sits on D1 because it is one of only two ESP8266 pins that stay LOW at
  boot, so the door cannot click open on power-up. Bench-checked on a bare board
  (WiFi, NTP, HTTPS); not yet wired or fitted to the door.

---

## 2026-12-02 — Cards in use, and a clearer Freezes tab

### Added

- **Cards screen counts every card members carry**, not only printed stock.
  New tiles: members with a card (split old / printed), old cards with no
  number, current members with no card, and staff cards. A **Cards in use**
  view lists each member with their card (printed number, "Old card, no
  number", or "No card") and chip UID, searchable and filterable. Printed
  stock is the second view, unchanged.

### Changed

- **Freezes tab** opens with a summary panel: total days frozen (large), number
  of freezes, and whether the member is frozen right now with the resume date
  and days left. Days from freezes before history started are counted and
  called out, so the total matches the rows.

### Database

- New view `member_card_holders` (security_invoker; staff-only via the
  members / member_cards / card_stock RLS).

## 2026-12-02 — Freeze for a set number of days, unfreezes on its own

### Added

- **Freeze now asks how long.** Quick buttons for **3, 7, 14 and 30 days**, or
  pick any resume date (up to a year). The dialog shows the day count, the
  frozen span, the day the member is active again and where the end date moves.
- **Auto-unfreeze.** The nightly sweep (02:00 Nepal time) unfreezes the
  membership on its resume date and adds exactly the booked days to the end
  date. Unfreezing early still works and credits only the days actually paused.
- **Freezes tab** on the member profile: total days frozen, and one row per
  freeze with plan, dates, days and how it ended (Auto, Unfrozen early,
  Cancelled). The current-plan panel shows "Frozen 7 days, 3 left" and the
  resume date.

### Database

- `memberships.frozen_until`; `freeze_membership` gains `p_frozen_until`;
  `sweep_membership_expiry` unfreezes due freezes first and returns `unfrozen`.
- New `membership_freezes` history table (RLS, staff read only), written by a
  trigger on `memberships`. Freezes before 2026-12-02 were never stored one by
  one; their days still count in the total via `frozen_days`.

---

## 2026-12-04 — RFID reader firmware 1.4.2: taps never wait for WiFi

### Fixed

- **Door taps were slow again (3-5 s).** The Front Desk reader sits at -85 to
  -88 dBm WiFi; its card-list sync kept failing (retried every minute, 55 times
  an hour), so the list was never "fresh" (under ~7 minutes) and every tap fell
  back to the HTTPS call. Cache-first now needs only a valid clock and a list
  synced within the last 3 org days, measured from the sync day kept in flash,
  so it also works right after a reboot with no WiFi.
- **Why the sync failed:** it gave up after 4 s. On that WiFi the TLS handshake
  plus the edge function (0.7-2.3 s; the query itself is 60 ms) often took
  longer, so the server answered 200 and the reader had already dropped the
  reply. The list sync now waits up to 10 s (`SYNC_TIMEOUT_MS`).
- A failed sync backs off 1, 2, 4, 8, then 10 minutes instead of every minute,
  and no background request starts within 15 s of a tap.

### Added

- Web page: "Last good sync" (minutes ago, failures in a row) and whether
  cache-first taps are ON. `/status.json`: `last_sync_ok_s_ago`,
  `sync_fail_streak`, `fast_path`.

### Trade-off

- A card frozen, newly in arrears or removed keeps opening the door until the
  next good sync (at most 3 days). End dates are still enforced locally.
- The WiFi itself is still weak; a closer access point is still worth doing.

---

## 2026-11-27 — RFID reader firmware 1.4.1: reliable reads, auto reboot, WiFi updates

### Fixed

- **The door reader stopped reading cards until power was cut.** The RC522
  could lose its antenna/gain settings after a supply dip while still answering
  the once-a-minute check. Firmware 1.4.1 checks antenna and gain every 10 s,
  re-initialises the chip every 5 min while idle, runs it at full receive gain,
  and reads a new card during the result screen.

### Added

- **Auto reboot schedule** (off / daily / weekly at a chosen hour, default daily
  04:00, only when idle) and a **Reboot now** button on the reader's web page.
- **Firmware updates over WiFi** (ArduinoOTA, password = the web page password),
  so the reader no longer needs a USB cable to update.
- Card-reader health (repairs, refreshes) on the web page and in `/status.json`.

### Changed

- **Door QR is off by default** until the member app that scans it ships. Turn it
  on from the reader's web page (Door QR ON) or the keypad menu.

---

## 2026-11-11 — Balance page shows first name, phone hint and last payment

### Changed

- **`lordofgyms.com/balance` now shows more of the card's owner**: their first
  name with the rest hidden (`Subhadra xxxx`, instead of initials), the first five digits of their mobile number with
  the rest as `x` (`98252xxxxx`), and the **last payment** — amount and date
  (`Rs 2,500 on 24 Oct 2026`), or "No payment on record yet". It is still only
  reachable with the card's random link, so it is what whoever holds the card
  can see. The console's own `/balance` fallback page still shows the masked
  name only.
- "Last payment" is the newest payment that still has money standing: a payment
  taken back by a reversal is skipped (the one before it shows), and a partial
  reversal shows what is left. Refunds are not counted.

### Database

- `20261111120000_balance_member_details.sql` (`first_name_of`, `phone_hint`,
  extra fields on `public_card_balance`: `first_name`, `phone_hint`,
  `last_payment_on`, `last_payment_paisa`, `currency`),
  `20261111120200_balance_name_display.sql` (`name_hidden_surname`, field
  `name_display`) and `20261111120100_member_last_payment.sql` (`member_last_payment` pairs each
  reversal with the payment it undoes; fixes the first version, which let one
  reversal cancel every earlier payment). Gate `public_balance.sql` extended.

---

## 2026-11-11 — Card QR links carry a random token, not the card number

### Changed

- **The QR on a printed card now opens `…/balance?c=0004_k3x9q2mf`** — the card
  number, an underscore and eight random characters — instead of
  `?card_no=0004`. Before, anyone could type 0001–9999 into the balance page and
  read every member's masked name, plan and days left, or file renewal requests
  against them. Now only someone holding the card knows its link. Nothing had
  been printed, so there is no legacy link: a `?card_no=` URL asks the visitor
  to scan their card again and looks nothing up.
- **No public page takes a typed card number any more** — the "enter your card
  number" box is gone from `lordofgyms.com/balance` and the console's own
  `/balance`. A visitor without the QR is sent to the front desk.
- **Card designer:** the PDF's QR carries each card's own token; "Download
  again" fetches the run's tokens and rebuilds the same QR codes. The designer
  preview shows a token-shaped sample. Settings → "Card balance link" now also
  refuses a base link that already carries `c=`.

### Database

- `20261111100000_card_qr_token_links.sql`: `card_stock.qr_token` is now
  `<number>_<8 random chars>` (format + number-prefix check, set by an insert
  trigger, still immutable); the 70 existing cards were re-keyed. New
  `new_card_token`, `public_card_lookup_by_token`, `card_batch_qr_tokens`
  (owner/manager). `create_card_stock_range` also returns each card's token.
  `public_card_balance` / `public_renewal_request` take the token; the
  number-keyed versions are dropped. `public_card_lookup(slug, card_no)` is kept
  for the PIN-gated member login. Gates `card_stock.sql`, `public_balance.sql`,
  `card_designs.sql` updated.
- Edge Function `public-balance` v4 (`GET ?org=&c=`, `POST /renew-request
  {org, c}`; a bare `card_no` is a 400).

---

## 2026-11-09 — Member PIN is exactly six digits

### Changed

- **A member's app PIN is now exactly six digits** (was 4-6), matching the app's
  six-box sign-in that signs in on the sixth digit. The desk's custom-PIN dialog
  asks for exactly 6 digits and the server refuses anything else; generated PINs
  were already six digits. `member-login` also rejects a PIN that is not six
  digits. PINs already set are unaffected.

## 2026-11-09 — Gym schedule, attendance calendar, renewal read (backend)

### Added

- **Gym schedule (org-wide, every branch).** Weekly off days live in
  `orgs.settings.weekly_off` (ISO weekdays 1=Mon..7=Sun, stored sorted and
  deduplicated, `[]` = open every day), set through `set_org_setting`; owners and
  managers may set it. Closed dates live in the new `org_holidays` table, added and
  removed through `add_org_holiday(date, name)` / `remove_org_holiday(id)` (owner or
  manager; audited; staff read their own org's rows).
- **`my_attendance_calendar(year, month)`** for the members' app: every day of the
  month as present / absent / off / holiday / none in the gym's timezone, with
  present/absent counts and today's date. Only a member's own data; staff are refused.
- **`my_renewal_request()`**: the member's own pending renewal request (or null), so
  the app can keep showing "requested" after a restart. `renewal_requests` is now in
  the `supabase_realtime` publication for the console's live toast.

### Security

- **`set_org_setting` let a member through.** The owner check was null-unsafe: for a
  member principal `jwt_is_owner()` is null, so the guard never fired and a signed-in
  member could change their gym's settings (`track_check_out`, `balance_url`, ...).
  Fixed in `20261109130100`; the new gate asserts desk, trainer and member are refused.

### Database

- `20261109130000_gym_schedule_and_calendar.sql`, `20261109130100_set_org_setting_null_guard.sql`,
  `20261109130200_org_holidays_revoke_anon.sql`; gate `supabase/tests/attendance_calendar.sql`.
## 2026-11-09 — Door-display QR check-in (backend)

### Added

- **Rotating door QR, server side.** A member can scan the code shown on a door reader's screen (every 30 s a new 8-digit code) in the app; the server checks it, applies the same membership/dues rules as a card tap, records the visit as a QR check-in and tells the reader to open the door. Opening hours of the branch are respected, repeat scans the same day open the door without a second visit, and a member who types or scans 10 bad codes in 10 minutes is paused. Firmware 1.4.0 and the app's scan screen are still to come; firmware 1.3.0 readers are unaffected.
- `rfid-poll` Edge Function (reader asks for a pending unlock; each unlock is handed out once and expires after 20 s) and `rfid-sync?qr=1` (reader fetches its QR number and secret). Plain `rfid-sync` and `rfid-check` answers are unchanged.
- `scripts/door-qr-sim.mjs`: plays the phone and the reader against the live backend for an end-to-end check without hardware.

### Database

- `20261109131000_door_qr.sql`: `devices.qr_id`, `device_qr_secrets`, `device_unlock_requests`, `door_qr_failures`, `door_qr_code`, `door_member_tap` (extracted from `rfid_check_in`, card behaviour unchanged), `member_door_check_in`, `rfid_poll_unlock`, `rfid_qr_config`; `rotate_device_key` also rotates the QR secret. Gate `supabase/tests/door_qr.sql`.

---
## 2026-11-09 — Renewal alerts and gym schedule (console)

### Added (console)

- **Renewal-request alerts.** The Members link in the sidebar carries a badge with the
  number of pending renewal requests (hidden at 0, "9+" above 9, labelled for screen
  readers) for owner, manager and front desk. The dashboard has a "Renewal requests"
  card with the newest five (name, member code, phone, how long ago) and a View all link.
  A live pop-up ("<name> asked to renew", with an Open action) appears when a request
  arrives or is re-asked, and refreshes the badge and card; it listens through Supabase
  Realtime as the signed-in staff member and falls back to refreshing every 45 s if the
  socket fails. `countPendingRenewalRequests` now takes the same branch filter as the list.
- **Settings -> Gym schedule** (`/settings/schedule`, owner and manager): weekly days
  off and a dated holiday list. The members' attendance calendar shows these as off
  instead of absent.

## 2026-11-09 — Member app PIN login (backend)

### Added

- **PIN login for the members' app.** Desk, managers and owners can set a
  member's six-digit PIN (exactly 6 digits, or have a random one generated and shown
  once), reset it (also clears a lock) and clear it. Members sign in with the
  printed card number or phone plus the PIN; five wrong PINs lock the member for
  15 minutes, doubling on each repeat lock (up to about 16 hours) until a correct
  PIN or a desk reset. Nothing about the PIN reaches the audit log. Sign-in only
  ever works for app accounts made for PIN login, never for an email-invited or
  staff account.
- **Member self-calls:** `my_card()` (printed number of the member's live card)
  and `request_renewal()` (the same one-pending-request rules as the public
  balance page, from inside the app).

### Added (console)

- **Member app PIN controls.** The member profile has a "Member app PIN" card
  (owner, manager, front desk; hidden from trainers) showing No PIN, PIN set
  on a date, or Locked until a time, with Generate new PIN, Set custom PIN
  (exactly 6 digits) and Remove PIN. A generated PIN appears once in a dialog with a
  copy button and a warning; closing the dialog drops it. The Cards list has a
  compact PIN button on every row held by a member, opening the same flow. The
  PIN never goes into a URL, toast, log or revalidated page state, and any
  message the database raises (for example a refused member) shows as the form
  error.

### Database

- `member_pins` (+ `lock_level`, hardening migration `20261109120100`), `verify_member_pin`, `member_login_lookup` (service role
  only), `set_member_pin`, `clear_member_pin`, `member_pin_status`, `my_card`,
  `request_renewal`, internal `file_renewal_request`. Migration
  `20261109120000_member_pin.sql`; gate `supabase/tests/member_pin_login.sql`.
- Edge Function `member-login` (`verify_jwt` off).

---

## 2026-11-09 — Printed card numbers, a public balance page, renewal requests, a card designer

### Added

- **Cards** (`/cards`, owner/manager/front desk). Every printed RFID card
  (`NO. 0004`) is a row of stock: its chip, whether it is free, in a member's
  hand, lost or retired, and who holds it. Owners and managers number a new
  run; the desk links a chip from the reader inbox or by typing the UID, marks
  a card lost or found, and hands it to a member. Taking a card back (revoke)
  frees it for the next member with nothing else to do. The member profile's
  assign dialog now takes the printed number first and only asks for the chip
  when the card has none yet; members search matches card numbers.
- **Card designer** (`/cards/designer`, owner/manager). Upload the card
  artwork, drag the number and a QR into place, pick the run (e.g. 0001–0100)
  and download one PDF page per card for the print shop. The QR opens the
  gym's balance page with that card's number. Past runs can be downloaded
  again. First use of a PDF library in the console (`pdf-lib`, browser only).
- **Public balance page.** Scanning a card opens `…/balance?card_no=0004` —
  the gym's own site (`lordofgyms.com/balance`, set under Settings → "Card
  balance link") or the console's own `/balance?org=<slug>&card_no=` — and
  shows a masked name, the plan, whether it is active and how many days are
  left, to anyone holding the card. No login, no phone, no dues. "Request
  renewal" leaves a note for the desk. Served by the new `public-balance`
  Edge Function (`supabase/functions/README.md`).
- **Renewal requests.** One pending request per member; a repeat within ten
  minutes is refused and a later one is counted on the same row (the first
  phone and note stand). Renewing the member at the desk closes it by itself;
  the desk can also mark it done or reject it. `/members` shows how many are
  waiting; `/members/requests` lists them.

### Database

- `card_stock`, `card_batches`, `card_designs` (+ private `card-templates`
  bucket), `renewal_requests`; `member_overview.card_no`; view
  `card_stock_overview`; RPCs `create_card_stock_range`, `next_free_card_no`,
  `link_card_stock_uid`, `assign_card_stock_to_member`,
  `set_card_stock_status`, `save_card_design`, `delete_card_design`,
  `handle_renewal_request`; service-role-only `public_card_balance`,
  `public_renewal_request`; `orgs.settings.balance_url`. Gates
  `card_stock.sql`, `public_balance.sql`, `card_designs.sql`.

### Security

- `card_uid_holder_kind` was briefly callable by any signed-in user for any
  org; it now answers only for the caller's org, and the unguarded lookup has
  no API grant. A repeat renewal request from the public page could overwrite
  the phone the desk would call; the first values now stand. Renewal requests
  follow the member's branch like the rest of the desk.

## 2026-11-05 — Check-out is a setting, off by default

### Added

- **Settings → Preferences → "Record when members leave (check-out)"**, owner
  only, **off by default** (no stored value reads as off, so every existing gym
  starts with it off). While it is off the web console hides the Check out
  button, the "In the gym now" list and tile, and the Out and Duration columns
  (desk log, "who came" list, member Attendance tab, a staff member's
  check-ins tab). Visits are still recorded either way, and the desk refuses a
  stray check-out request. Without an exit reader nobody was ever checked out, so
  "In the gym now" only grew and every visit looked unfinished.
- Staff clock-out (their own shifts) is a separate feature and is not affected.

### Database

- `set_org_setting` accepts `track_check_out` (boolean). Test:
  `supabase/tests/track_check_out_setting.sql`.

### Not yet

- The Flutter staff app still shows its own check-out; it does not read this
  setting. See `TASKS.md`.

---

## 2026-11-06 — Faster door taps, and staff cards work offline (firmware 1.3.0)

### Changed

- **Cache-first taps.** A card the reader's cached list says is allowed now opens
  the door at once, with no round trip to the server. Every tap used to do a
  fresh HTTPS call (TLS handshake plus the edge function, 1-2 s server-side by
  the edge logs and 3-5 s at the door) even though the reader already held the
  answer. The tap is queued and uploaded in the background (backdated, so
  attendance is unchanged). Anything that is not a clean allow still asks the
  server: unknown cards, expired, dues, staff cards, no cache, a cache older
  than about 7 minutes, or no trusted clock. The screen shows the card UID and
  `CARD OK` instead of the member's name on this path.
- The reader syncs its list every **3 minutes** (was 15) while it holds up to 500
  cards, 8 minutes up to 2,000 and 15 minutes above that, because a cached allow
  is trusted until the next sync. A card revoked or newly in arrears can still
  open the door for up to that long (plus the length of any outage).
- **Card lookup is a binary search**, not a scan of the whole file. The list is
  already sorted by card UID, so 5,000 cards take about 13 reads instead of 313.
  The reader verifies the order while syncing and falls back to the old linear
  scan if it is ever wrong. The cache metadata format changed, so each reader
  re-syncs once after it is flashed.

### Added

- **New result screens.** The card number stays small at the top left and the
  holder's name sits at the top right (a long name is shortened, `Ramesh S.`). An
  allowed tap shows the days left as the biggest number with `DAYS LEFT` under it,
  instead of the word `ALLOW`; the member code, `CARD OK`, `ALREADY IN` and `See
  front desk` are gone. A denied tap shows the reason as big as it fits (`PAY DUES`
  with the amount, `FROZEN`, `NO PLAN`, `UNKNOWN CARD`, ...); an expired membership
  shows `EXPIRED` over the day it ended (`12 OCT`, with the year only when it was
  an earlier year).
- **The reader's list carries each holder's name** (and the end date for an
  expired card), so cached taps greet by name and an offline reader can show
  `EXPIRED ON`. The cache record grew from 28 to 48 bytes (about 240 KB for 5,000
  cards) and each reader re-syncs once after it is flashed. Names sit in the
  reader's flash; the web page is behind a password.
- **Reader timing is a setting.** "Result screen" (how long the result stays;
  nothing is read meanwhile) and "Same card again" (a card just read is ignored
  if tapped again within this) were fixed at 3 s each. Both now default to 0.5 s
  and can be set to 0.5 / 1 / 2 / 3 s on the reader's web page or its settings
  menu. The reader's saved settings reset to defaults once after this flash.
- **Staff cards work offline.** The synced list carries staff cards (status `S`,
  only for active staff who may enter at that reader's branch). Offline, the
  door opens and shows `STAFF`; the tap is queued and replayed as a clock-in or
  clock-out stamped with the tap time (source `offline_card`).
- Staff taps are fast too: with a fresh list the door opens from the cache and
  the screen says `STAFF` (no IN/OUT, since the server decides that when it
  records the tap). The clock-in/out is queued with the real tap time. A staff
  card removed from the list can still open the door until the next sync, like a
  member card. When the server does answer, the screen shows `CLOCK IN` /
  `CLOCK OUT` / `ALREADY IN` instead of `WELCOME`.

### Database

- Migration `20261106110000_sync_expired_date.sql` (applied as
  `sync_expired_date_and_name`): `rfid_sync_cards` adds the holder's name as a 4th
  element of each entry and, for an expired card, the day it ended. The
  `rfid-sync` function sends `UID,DATE,C,Name` lines.
- Migration `20261106100000_staff_cards_offline.sql`: `staff_clock_tap` takes an
  optional tap time and drops a replayed tap that is not newer than what is
  already recorded for the person; `rfid_sync_cards` merges staff cards into the
  same `card_uid`-ordered scan; `rfid_log_offline` replays staff taps oldest
  first and reports `staff_clocked`. Test: `supabase/tests/staff_cards_offline.sql`.

### Upgrade order

Migration (live) -> flash each reader with 1.3.0. A reader still on 1.2.x reads
the new `S` code as expired, which is what it did before.

---

## 2026-11-04 — Staff cards and clock-in, staff screen, last visit, date ranges

### Added

- **Staff cards**: a staff member can hold an RFID card. Tapping it at the door
  opens the door for active staff at their own branches (owners anywhere) and
  clocks them in; a later tap clocks them out. Shifts live in `staff_attendance`,
  separate from member attendance. A shift open for 16 hours is closed as
  "no clock-out recorded" instead of inventing an end time, and a tap within two
  minutes of clocking in is ignored so a door double-tap cannot clock out.
- **Staff screen** (`/staff/[id]`): click a row in Staff. Details, card panel,
  Edit / Reset password (shown as Activate for staff awaiting signup) and
  Deactivate, plus tabs for their own Attendance, Check-ins they did, Payments
  collected and Trainer work, each with a date filter.
- **Last visit**: a column on the members list, a tile on the member screen, and
  an Attendance tab that is no longer capped at 60 rows (true total, date filter,
  paging).
- **Who came** (`/check-in/history`): the people behind any day or range of
  attendance, reached by clicking a date in Reports → Attendance.
- **Daily collection date range**: From / To with Today / Last 7 / Last 30
  shortcuts; the CSV exports follow it.
- **Staff Activate**: set a password for someone awaiting signup and they are
  Active at once, no email needed.

### Changed

- Automatic messages (was "Reminders") are grouped by purpose and each says what
  it is and when it goes out.
- Reports → Attendance says it counts visits per day, with a range total.

### Database

- `daily_collection*` functions take an optional `p_to`.
- `member_overview.last_visit_on`; index `attendance (checked_in_by, attended_on)`.
- `staff_cards`, `staff_attendance`, `staff_attendance_detail`,
  `assign_staff_card`, `revoke_staff_card`, `staff_attendance_summary`,
  `staff_clock_tap`, `assert_card_uid_free` (one holder per UID across members
  and staff). `rfid_check_in` gained step 2b for staff cards; the member path is
  unchanged. `clear_unassigned_card_scans` now also recognises staff cards.

### Planned next (Phase 3, nothing built yet)

Written up in full in `TASKS.md` under "Staff cards, Phase 3". In short:

- **Offline readers learn staff cards.** `rfid_sync_cards` sends staff UIDs as
  status `S` (active staff who may enter that branch), in the same global
  card-UID order as members. `rfid_log_offline` replays offline staff taps in
  time order through `staff_clock_tap`, stamped with the tap time, source
  `offline_card`, and reports a `staff_clocked` count.
- **`staff_clock_tap` takes the tap time** (`p_at`) instead of always using now(),
  so a batch uploaded in the evening does not stamp a 9 am tap as 6 pm.
- **Firmware 1.3.0**: `S` in the cache, "STAFF" on the offline screen, no
  one-per-day event dedupe for staff (it would drop the clock-out), and
  "CLOCKED IN / CLOCKED OUT" on the reader for online staff taps. Every reader
  must be re-flashed; the server changes ship first and old readers keep working.
- **Until then:** an offline reader answers a staff tap as an unknown card, and
  an online clock-out shows "WELCOME" on the reader (the web screen is correct).
- **Also open:** a manual correction for forgotten clock-outs, staff cards in the
  Flutter app, and staff hours in reports.

---

## 2026-10-06 — Personal training, attendance and trainer utilization

### Added

- **PT sessions** (`/pt`): schedule a one-to-one session with a trainer, complete
  it (uses one session from a session-pack membership, refused at 0) or cancel it.
- **Mark attendance** (`/trainer-sessions`): trainers (their own classes),
  managers and owners mark booked members attended or no-show.
- **Trainer utilization** (`/reports/trainers`, CSV via `/api/reports/trainers/csv`):
  class fill, attendance and PT hours per trainer and branch.

### Database

- `pt_sessions` table with RLS and audit; RPCs `book_pt_session`,
  `complete_pt_session`, `cancel_pt_session`, `mark_session_attendance`,
  `reschedule_class_session`, `generate_class_sessions`; report function
  `trainer_utilization`.
- Nightly `pg_cron` job `materialize-class-sessions` fills `class_sessions` 60 days
  ahead from each class's recurrence in the org's timezone. `class_sessions` gains
  `original_starts_at` so a rescheduled session is not regenerated at its old slot.
- `class_sessions.booked_count` now counts attended and no-show seats as held.

---

## 2026-10-06 — Classes UI

### Added

- **Classes** (`/classes`): owners and managers add and edit classes (branch,
  trainer, capacity, room, weekly slots matching `validate_class_recurrence()`);
  everyone can read the list. The `Classes` sidebar entry is back, with `PT
  sessions` (`/pt`) and `My sessions` (`/trainer-sessions`) entries ahead of
  those routes.
- **Timetable** (`/classes/timetable`): week view of sessions for the selected
  branch scope. Owners and managers drag a session to another day/hour; the move
  is optimistic and rolls back with a toast if `reschedule_class_session` refuses.
- **Front-desk booking**: from a timetable session panel or `/classes/[sessionId]`,
  search a member, book (reports booked vs waitlisted) and cancel bookings.

---

## 2026-09-27 — Passwords can be reset

### Added

- **"Reset password" on the Staff page** (`4cfdf52`, `83eba46`). Beside Edit on
  any row the signed-in owner or manager may edit, under the same role ceiling.
  Type a new password twice and it takes effect at once; the old one stops
  working. For someone who never signed up it reads "Create account" instead
  and makes the account with the password you chose, so a colleague who cannot
  get an invitation email still gets in. Nobody resets their own password here.
- **"Forgot password?" on the sign-in page** (`4cfdf52`). Enter an email, get
  a link, set a new password, land signed in. The confirmation reads the same
  whether or not the address belongs to anyone, so the form cannot be used to
  find out which emails are on a team.

### Fixed

- **An invited colleague could show as Active with no account behind them**
  (`83eba46`). Deactivate followed by Reactivate wrote `active` without asking
  whether anyone had ever signed up, and the row lost its "Awaiting signup"
  badge. Reactivate now sends an unlinked row back to "Awaiting signup".
- **Someone who signed up after a reactivate could never be linked**
  (`83eba46`). The self-service link only adopted rows still marked `invited`,
  so a reactivated row was refused forever and its owner bounced to onboarding.
  Any unlinked row for the email is now the invitation, whatever its status.

### Security

- **The reset link's origin came from the request** (`0fef647`). A forged Host
  or Origin header could have put another domain in front of the reset token.
  Supabase's redirect allow-list would have refused it; the origin now comes
  from configuration so the link is trustworthy before it gets there.
- **Reset password could take over an account at another gym** (`dc2eabb`).
  For a few hours on `main`, inviting an email that already had an account and
  pressing Reset adopted that account and overwrote its password. An account
  already signing in as staff anywhere is now refused outright; one that exists
  but is nobody's staff login is linked without touching its password, and its
  owner receives a reset email instead. A password is only ever written to an
  account this gym already held before the call or created inside it.

### Database

- `link_staff_account()` adopts any unlinked row matching the email, not only
  `invited` ones; a deactivated row stays deactivated after linking. New
  `link_staff_account_by_email(p_staff_id)` does the same on a colleague's
  behalf for an owner or manager, and returns null when no account exists
  (`20260927120000_staff_account_can_be_linked_by_a_manager.sql`).
- `link_staff_account_by_email()` refuses an account that is already staff
  anywhere
  (`20260927123000_link_by_email_refuses_someone_elses_staff_account.sql`).
- The app needs `SUPABASE_SERVICE_ROLE_KEY` for the Staff page reset, and the
  Supabase redirect allow-list needs `<app>/auth/callback` for the emailed one.

---

## 2026-09-21 — The dashboard names names

### Added

- **Four activity panels below the dashboard charts.** The charts said how much
  and how many; the panels say who. Recent payments (money in and out, named,
  with method and time), new and renewed memberships (plan and what was billed
  after discount), recent visitors (phone and where the follow-up stands), and
  memberships expiring within seven days (phone and days left, the closest ones
  in red). Every row links to the record behind it, and every panel links to the
  table it is a window onto.
- Payments and sales sit behind the same reports gate as the charts, so a
  trainer sees the two panels that are a call list and not the two that are the
  takings. The whole strip follows the branch switcher.

### Fixed

- **The sidebar called every gym "Lord of Gyms".** The line under the gym name
  was a literal typed into the component rather than anything the gym had ever
  entered. It now shows the registered name from Settings, and shows nothing at
  all when that name would only repeat the one above it.

### Database

- `current_staff()` returns `org_legal_name`. Dropped and recreated rather than
  replaced, because the return type gained a column
  (`20260921093000_current_staff_knows_the_registered_name.sql`).

---

## 2026-09-21 — The drawer sheet says more than one number

### Added

- **Five figures on `/payments` instead of one.** Net collected, refunded and
  reversed, what should physically be in the cash box (with the digital total
  beside it, so `cash + digital = net` is checkable by eye), how many members
  paid, and what was billed today with the part of it still owed. Each carries
  a comparison with the day before.
- **Every collector's rows expand** to the payments behind them: time, member,
  method, reference number, invoice, and a link to the receipt. The sheet could
  previously say "twelve FonePay transactions" and never name one of the twelve.
- **A "members who paid" table**, always visible, one row per person rather than
  per transaction, sorted by what they paid: name and code, phone, when they
  paid, method, invoice or reference, the amount, and what they still owe
  altogether. The last two answer the questions the list provokes -- how do I
  reach them, and are they square -- which previously meant opening each member
  in turn.
- **A discount strip** showing what was given away that day, broken down by
  reason. Discounts have been recordable since 10 September and givable from two
  places since yesterday, and nothing had ever totalled them.
- **A second export, `collection-detail`** — the day line by line, with the
  reference numbers an accountant reconciles against a bank statement. The
  grouped export gains a `Date` column, because until now the day it covered
  survived exactly one rename of the file.

### Fixed

- **The headline transaction count counted refunds as sales.** It summed
  `txn_count` across every payment kind, so a day with one refund read as one
  transaction busier than it was. It now reads the payment count.
- **Printing any console screen put the sidebar on the paper.**
  `app/(app)/layout.tsx` had no print handling at all, which mattered most on
  the one screen that gets printed at the end of every shift. The sheet now
  prints without the navigation, carries its detail lines whether or not anyone
  expanded them, repeats its column headings and totals onto a second page, and
  ends with a counted-by / handed-to / variance strip that exists only on paper.

### Database

- Migrations `20260920130000` and `20260920130200` add `daily_collection_summary`
  and `daily_collection_detail`. `daily_collection` is untouched: its grain is
  right for the table body, and the new facts are at two different grains, so
  widening it would have meant null-padded columns and a discriminator.
  `distinct_payers` on the totals row is deliberately re-counted rather than
  summed — a member who paid at two branches is one member who paid.
- Migration `20260920130300` adds the member's phone and total outstanding
  balance to `daily_collection_detail`. The balance is everything they owe, not
  this invoice's remainder: a member who cleared one bill while another runs is
  not square. It is read from `member_overview`, so the sheet cannot disagree
  with the member's own page or with the arrears tab.
- Migration `20260920130100` adds `discount_report(branch_ids, from, to)`,
  closing a backlog item. It reads `invoices` rather than `memberships`, so a
  sale re-priced after the fact is counted as it was finally billed.
- New gate `supabase/tests/daily_collection_summary.sql` ties the summary to
  both `daily_collection` and `revenue_report`, so the three cannot drift.

### Changed

- `StatTile` moved from inside `components/dashboard/status-tiles.tsx` to
  `components/app/stat-tile.tsx`. The arrears tab had grown a hand-copied twin
  of the same markup; both tabs now use the one component.

---

## 2026-09-20 — A price agreed after the sale

### Added

- **"Adjust price"** on a member's current plan, for owners and branch
  managers. The desk types the price that was agreed -- "make it 6,000" -- and
  the console records what actually happened: the same membership, sold at a
  discount agreed late. The plan's price and the invoice subtotal stay where
  they were, the discount grows to meet the new number, and the invoice total
  and the member's dues follow. A reason for the discount is required and
  prints on the invoice; a sentence saying why it was agreed is appended to the
  membership notes. Until now the only way to re-price was to cancel the
  membership and sell it again, which burned an invoice number and broke the
  renewal chain.
- The price can only come down -- putting it back up is a new charge, which is
  a sale -- and never below what has already been collected: that money leaves
  by the refund door, where it is counted. A part-paid invoice that lands
  exactly on the new total settles itself.

### Security

- **Any front-desk account could rewrite any invoice through the API.**
  `invoices` carried an UPDATE policy for every member-facing staff member and
  nothing behind it, so a `PATCH` setting `total_paisa` to 0 would clear a due
  with no payment, no refund and nothing but an `audit_log` row to show for it.
  No application code ever did this. `guard_invoice_money` now freezes the
  money and identifying columns against every UPDATE except the one the new RPC
  makes, and freezes `paid_paisa`/`status` against everything except the
  settlement rule. Invoice notes stay editable.

### Database

- Migration `20260920120000` extracts the settlement rule out of
  `sync_invoice_totals()` into `settle_invoice()`, so one place decides whether
  an invoice is paid; `20260920120300` makes it an invoker function the RPC can
  call. `20260920120100` adds the `invoices_guard_money` trigger.
  `20260920120200` opens a door in `guard_membership_immutability` for the
  discount trio and adds `adjust_membership_discount(...)`, owner and
  branch-manager only.
- New gate `supabase/tests/adjust_membership_discount.sql`.

---

## 2026-09-20 — A discounted invoice can be paid again

### Fixed

- **Payments against any invoice discounted before 10 September were
  refused.** The desk saw only "The payment could not be recorded." Behind it,
  `invoices_discount_reason_present` -- added `NOT VALID` on the day reasons
  were introduced, meaning to leave history alone -- was rejecting the invoice
  row. `NOT VALID` skips the back-scan but still binds every later write to a
  row, and recording a payment updates the invoice totals, so fifteen invoices
  on the first gym could never be settled.
- **Every RPC failure in the payment and check-in actions read as the generic
  fallback.** `rpcErrorMessage` tested the thrown value with `instanceof
  Error`, and the data layer throws PostgREST's error object, so the sentence
  the RPC raised for the person at the desk never reached them. It now reads
  the message off whatever shape it is given, and lives in `lib/rpc-error.ts`
  instead of being copied into two action files.

### Database

- Migration `20260920110000` drops the four discount-reason check constraints
  on `invoices` and `memberships` and replaces them with
  `guard_discount_reason()`, fired before insert and before the update that
  actually touches `discount_paisa`, `discount_reason` or `discount_note`. The
  rule was always about the act of discounting, not the row it left behind:
  nothing new can be discounted without a reason, and history stays as it was
  sold -- and payable.
- `supabase/tests/discount_reason.sql` gains the case that was missing: an
  invoice discounted with no reason takes its payment to zero, while raising
  that same invoice's discount is still refused.

---

## 2026-09-20 — Three things worth saying thank you for

### Added

- **Three notification rules an owner can switch on** at
  `/settings/notifications`, all of them off by default: a **welcome** when
  somebody buys their first membership, a **receipt** every time money is
  handed over, and a **balance cleared** message when a member has nothing left
  outstanding. Every event before these chased something -- a membership about
  to end, money still owed -- and a gym that only ever texts to ask for money
  is a gym whose members stop reading the texts.
- Each has its own wording under the **Templates** tab, in English and Nepali,
  with the placeholders that carry a value for it listed above the box.
- The receipt carries a floor. **Only over (Rs)** now appears on
  `payment_received` as well as on the dues reminder: a Rs 50 top-up need not
  cost a message.

### Database

- `member_welcome`, `payment_received` and `dues_cleared` added to
  `notification_event` (migration `20260920100000`), and wired up in
  `20260920100100`: three rules seeded disabled for every existing org, six
  built-in templates, and three triggers -- on `memberships`, on `payments` and
  on `invoices` -- each wrapped whole in an exception handler, because a
  membership sale and a cash receipt are the product and the SMS is a courtesy.
- `payments_then_enqueue_receipt` is named to sort after
  `payments_sync_invoice`. Postgres fires row triggers of one timing
  alphabetically, and the receipt reads `invoices.due_paisa`: the other order
  would quote every closing receipt the balance as it stood before the payment.
- `dues_cleared` refuses to fire while the member has another invoice still
  `unpaid` or `partial`. "Nothing is outstanding" has to be true.

### Security

- `member_is_contactable(uuid)` shipped granted to `authenticated` in
  `20260920100100` and is revoked again in `20260920100200`. It reads any
  member row by id, definer-rights and with no tenant check -- the triggers
  that call it have already established the org -- so on the REST surface it
  was a boolean oracle over every gym's members: ask it about a uuid and learn
  whether that member exists, is archived, or has opted out.

---

## 2026-09-18 — The desk may announce

### Changed

- **Announcements are open to the front desk** (`/announcements`, previously
  owner and manager). Yesterday's rule read well and did not survive contact
  with the thing the feature is for: the person standing at the door on the
  morning the gym is shut is the one who knows. What did not widen is the
  reach -- `announcement_branch_scope` already resolves a non-owner to their own
  branches, so a desk announces to its own gym and not to the chain. A trainer
  is still refused everywhere.

### Database

- `jwt_can_announce()` (migration `20260918100000`) is now the single authority
  behind `send_announcement`, `send_announcement_test`,
  `announcement_audience_count` and `cancel_announcement`. It admits owner,
  manager and front desk, and refuses a desk whose `branch_ids` claim is empty
  -- an empty claim means "every branch" to the scope function, which is exactly
  the hole the old role rule was standing in front of.
- `announcement_audience()` remains revoked from `authenticated`. It takes an
  org id as an argument and would hand any caller another gym's phone numbers.

---

## 2026-09-17 — One message, everybody

### Added

- **Announcements** (`/announcements`, owner and manager). A gym that is
  closing for Vishwakarma Puja tells every member and every open walk-in in one
  send. Audience is members, visitors or both, narrowed by branch, by member
  status, and by how recently a visitor came in. The composer counts the
  recipients and the SMS credits *before* the button, because that is the last
  moment the number can still be changed, and it counts segments rather than
  characters -- a Devanagari message is three segments where an English one is
  one. Send now, or schedule it for a date and cancel it up to the hour.
- **Send test** in the composer. One number, typed by hand, worded exactly as
  it will go out. The things that go wrong with a broadcast -- a variable that
  renders empty, a Nepali sentence that arrives as three messages, a sender ID
  the operator never registered -- are all obvious on a handset and invisible
  in a textarea. `send_announcement_test`, migration `20260917100400`.

### Database

- `announcements` (RLS on, org-scoped, read-only to staff -- every write goes
  through an RPC), `notification_messages.announcement_id`, and the RPCs
  `send_announcement`, `announcement_audience_count`, `cancel_announcement`,
  plus the `announcement_overview` view. Migrations `20260917100000`,
  `20260917100100`, `20260917100200`, `20260917100300` — the last two close
  defects found while writing the gate: a stored status that stopped being true
  once a scheduled hour passed, a cancel that relabelled a finished send, a
  branch id from another chain that reached the foreign key instead of the
  refusal, and an email audience that addressed members by telephone and
  included walk-ins who have no email address at all.
- No new pipeline and no new cron. An announcement is a pile of ordinary outbox
  rows, so it inherits the gateway, the one-minute worker, retry and backoff,
  and the delivery log; scheduling is a future `next_attempt_at`, which
  `send_notification_batch` already declines to claim.

### Consent

- Members who opted out are excluded from the audience entirely, not queued and
  skipped. Visitors marked "not joining" are excluded, and a walk-in who has
  since joined is texted once, as a member, rather than twice.

---

## 2026-09-13 — The dashboard says something, and the phone stops scrolling sideways

### Added

- **Three charts under the dashboard tiles.** The tiles answer "what is true
  right now" and nothing answered "which way is this going": revenue over the
  last 30 days, footfall over the last 14, and membership movement over six
  months, each linking into the report that holds the detail. Revenue plots
  **net**, matching the tile above it, because a day with a large refund on it
  is exactly the day the dashboard should not be showing a record. Attendance is
  bars rather than a line — a closed day should read as a gap, not as a line
  sagging through zero — and carries check-ins beside distinct people, since one
  member training twice is two visits and one person. Movement stacks new and
  renewed above the axis and expiries below it, so a month where the gym shrank
  looks like one however good the sales number was on its own.
- **Days with no rows are drawn as zero**, not dropped. A gap the line runs
  straight through flatters a bad week.
- Each panel is its own Suspense boundary — three reports at three speeds, and
  the tiles never wait on any of them — and recharts loads on demand, as it
  already did on `/reports/attendance`. It is the heaviest dependency in the
  console and the dashboard is the first screen every shift opens.
- Owners and managers only, off the same rule the reports read. A trainer's
  dashboard is unchanged: who is in, who is about to lapse, no takings.

### Fixed

- **The whole console scrolled sideways on a phone.** `SidebarInset` is a flex
  child with `w-full` and no `min-w-0`, so its automatic minimum size was its
  content's min-content width. Every table that scrolls inside its own box was
  therefore setting the minimum width of the page instead: the member profile's
  message history at 860px dragged the header, the dues banner and everything
  else off to the left with it. `min-w-0` on the inset, the shell's `main` and
  `header`, and on the profile's two columns — the tables now scroll in their
  own box, as they were always meant to.
- **The delivery log's message column ran under the Status badge.** `TableCell`
  is `whitespace-nowrap` by default, so the two-line clamp had nothing to wrap
  and 160 characters of SMS ran straight across the column boundary. The table
  is `table-fixed` now with stated column widths, the body wraps and clamps at
  two lines with the full text on hover, and Status and Actions are wide enough
  for "Not sent · Send again".
- **The mobile menu stayed open after you chose something.** The sidebar is a
  sheet over the page on a phone, so tapping Members left the menu covering the
  screen that had just loaded. It closes on tap now, on touch only — the desktop
  sidebar is permanent and stays put.

### Changed

- **The member profile is laid out for the phone it is opened on.** Stacked, the
  membership panel comes first: renewing a plan or taking a payment is why the
  desk opened the record, and it was a scroll past five tabs of history. It
  returns to the right-hand column on a wide screen, where it now follows the
  scroll. The header stacks, the small desk-sized buttons get a taller hit area
  on touch, the details grid drops to two columns before three, and the five
  history tabs scroll sideways rather than wrapping into a second row of pills.
- **Chart colours are the brand's.** `--chart-1` through `--chart-5` were
  greyscale placeholders from the scaffold while the product's own colour is
  emerald. They are now five hues anchored on it and spaced around the circle
  so neighbouring series stay apart for red-green colour blindness, with
  lightness rather than hue shifting in the dark theme so a series keeps its
  identity across both.

### Security

- **`enqueue_notification` was the widest door in the notification surface.**
  SECURITY DEFINER, granted to `authenticated`, and its only role test was
  `jwt_is_staff()` — every other guard in the body was conditional on an
  argument that defaults to null. Called with its four required arguments and
  nothing else, a trainer could send, `members.notifications_opt_out` was never
  consulted (the opt-out `docs/notifications.md` calls "not overridable" was
  overridable one function lower down), and the row landed with a null
  `branch_id`, which the read policy treats as org-wide. Neither gap was
  reachable through the console or the Flutter app, but PostgREST exposes the
  function to any staff JWT whatever the client chooses to call, so the client's
  restraint was never the control. Both checks are transcribed from the wrapper
  that already had them. Nothing that worked before stops working: the nightly
  sweeps insert into `notification_messages` directly, and the two callers are
  themselves SECURITY DEFINER, which does not change whose JWT the `jwt_*`
  helpers read. Migration
  `20260912110000_enqueue_notification_role_and_consent.sql`, applied through
  the MCP and mirrored by hand; regression tests in
  `supabase/tests/notifications.sql` cover the trainer, the opted-out member and
  the branch-less row.

## 2026-09-12 — The walk-in gets a text

Phase 5's three sweeps are all about a member: a membership ending, money owed,
a birthday. The person who walked in, asked what a month costs and left was the
one contact the product held a mobile number for and never used. Two new events
close that, and the visitor log gets the same by-hand send the member profile
got this morning.

### Added

- **A welcome the moment a walk-in is logged.** Not a sweep — an `after insert`
  trigger on `visitors`, so the message is with the outbox worker within the
  minute. "Thanks for coming in" arriving at 02:30 the following morning is a
  different, worse message. The trigger swallows its own errors and logs a
  warning: the visit is the product and the SMS is a courtesy, so a null
  template or a mangled variable cannot take the counter down.
- **A follow-up a few days later**, as a fourth nightly sweep inside
  `enqueue_notifications()`. Three days after the visit by default, only for
  visitors still new or contacted — converted is a member now and gets a
  member's messages, and "not joining" said no. Keyed on the visitor id alone,
  so a gym that moves the offset from three days to five does not text somebody
  who already had one.
- **Both are switches in Settings → Reminders**, beside the renewal, dues and
  birthday rules, with the follow-up's own send time. The welcome shows "Goes
  out within a minute" rather than a time picker, because there is no hour to
  choose.
- **Both messages are editable wording**, in the same editor as the member
  templates, with English and Nepali built-ins and `{{visitor_name}}`,
  `{{gym_name}}`, `{{branch_name}}`, `{{plan_name}}` and `{{visited_on}}`
  bound. Neither default mentions the plan: a walk-in who asked about nothing in
  particular has none, and a sentence with a hole in it reads worse than one
  that never promised the detail.
- **Two by-hand sends on the visitor row.** **Send welcome SMS** is one click
  with no dialog — the gym's own wording, rendered in Postgres, for a desk
  clearing a morning's callbacks. **Send message…** opens the member dialog's
  twin: welcome, follow-up or free text, a preview that can be edited before it
  goes, the recipient's normalised number, and a GSM/UCS-2 segment count because
  segments are what turn into money. Owner, manager and front desk; a trainer
  logs a walk-in and does not text one.
- **`notification_messages.visitor_id`**, so "has this walk-in been told
  anything" has an answer, and the delivery log names both new reasons.

### Fixed

- **A phone too short to store made the welcome vanish.** `visitors.phone`
  accepts anything from 1 to 30 characters — the desk types what it was given —
  while `to_address` carries a CHECK of 3 to 254. A visitor logged as "12"
  therefore raised a CHECK violation inside the trigger, which the trigger's own
  handler swallowed: no row, no warning, and a walk-in the log claimed had never
  been texted for a reason nobody could see. An unusable number now falls back
  to `unknown` and lands as `skipped` with the reason on it. Caught by the new
  gate, not in production.
- **A back-dated visit was thanked for coming in today.** `visited_on` is
  editable precisely so the desk can log yesterday evening's enquiry this
  morning, and the trigger fired on those inserts too. The automatic welcome is
  now the day's own event; a back-dated row is left alone, and the desk can
  still send one by hand, which is a decision rather than an accident.

### Database

Four migrations, applied and mirrored in `supabase/migrations/`: the two enum
values alone (Postgres refuses to use a value added by the same transaction),
the column, trigger, sweep, templates, rules and the three RPCs, then the two
corrections above. `enqueue_notification` was dropped and rebuilt to take
`p_visitor_id` — a parameter cannot be added by `create or replace`, and a
nine-argument function sitting beside a ten-argument one makes every named call
ambiguous — so every send in the system still passes through exactly one INSERT
into the outbox. `visitor_message_target` is internal and callable by no client
role; it refuses a trainer, another gym's visitor, a branch the sender does not
cover, and a visitor who has already joined. `get_advisors(security)` reports no
new findings.

Gate: `supabase/tests/visitor_messages.sql`, wired into `npm run db:test` —
the disabled rule queueing nothing, the trigger's row and dedupe key, the
unusable number, the back-dated skip, sweep idempotency across a changed offset,
converted and lost excluded, the trainer, cross-branch and cross-org refusals,
the two-minute double-click guard, and the grant assertion on
`visitor_message_target`.

### Verified

Both screens walked in the browser against the live SMSPasal gateway: the row
menu, the dialog rendering a real visitor's welcome at 143 characters and one
segment, the two new checkboxes arriving unticked, and both template cards with
their variables and previews. No SMS was sent to a real visitor's handset.

### Known limits

- **Both automatic rules ship disabled**, unlike the member rules, which seed
  enabled. Those shipped with the feature; these arrive at gyms that already
  have a live gateway and a full visitor log, and switching them on would spend
  an owner's credit on a decision they never made.
- **A visitor cannot opt out.** `members.notifications_opt_out` has no visitor
  equivalent and this work did not add one: a walk-in gave the desk their number
  minutes ago for exactly this. Someone who asks not to be contacted is marked
  "not joining", which takes them out of the follow-up sweep.
- **The follow-up's offset is not editable on screen**, only its enabled state
  and send time — the same limit every other rule has had since Phase 5, because
  `offset_days` is part of the rule's identity.

## 2026-09-12 — A gateway a Nepali gym can actually send from

The notification pipeline shipped on 09-09 with four adapters written from
published documentation and no account behind any of them. A gym account now
exists, and the first real SMS left the system today — which is also how three
silent bugs surfaced, one of them a year-zero defect that had made *every*
gateway unsavable since the settings screen was built.

### Added

- **SMSPasal** (sms.smspasal.com, a ThemeNepal reseller) as a fourth SMS
  gateway. One GET with the API key as an ordinary parameter, and a plain-text
  reply rather than JSON: `SMS-SHOOT-ID/<id>` when accepted, `ERR: <reason>`
  when not — and the refusal arrives inside an HTTP 200, so the body is the
  verdict and the status code is not. The account's optional `campaign` and
  `routeid` live in `notification_providers.config` and are omitted from the
  request entirely when blank, because `campaign=` with no value is not the same
  request as no campaign at all.
- **A sender ID per carrier.** Operators register sender IDs separately and a
  reseller routinely ends up with different words on each — this account sends
  as `smsbit` on NTC and `TN_ALERT` on Ncell — while the API takes exactly one
  `senderid` per request. `nepal_mobile_carrier()` reads the operator off the
  recipient's own number (digits only, last ten, so `+977 984-1234567` and
  `9841234567` are the same number) and the adapter picks `config.sender_ntc` or
  `config.sender_ncell`, falling back to the gateway's own sender. Smart, UTL and
  Hello are revoked licences, not a third case: 961, 962, 988, 972 and 963 match
  nothing and take the fallback.
- **Remaining credits, on demand.** The API key lives in Vault and no client
  role can read it, so the console cannot call the gateway itself: the database
  makes the call with pg_net and a second call collects the reply, parked on the
  provider row. A **Check balance** button fires the first and polls the second.
  Throttled to one live request per gateway per 20 seconds, and
  `notification_balance_url` — which builds a URL with the key inside it — is
  callable by no client role at all, exactly where `notification_credential`
  stands.
- **Channel tabs** on `/settings/notifications`. Three stacked gateway cards
  became SMS / Viber / Email tabs, each tab carrying its own state — Connected,
  Paused, or Not set up — so the state of the other two channels is legible
  without a click.
- **A saved token looks saved.** The write-only token field is replaced by a
  masked pill and a **Saved** badge once a key is stored, with **Replace** to
  swap it back for an input, and a gateway with no key carries a **No token yet**
  badge next to Connected. Nothing is ever echoed back — the mask is fixed-width
  dots, not the key's length.
- **The delivery log keeps itself current.** A message sits in `sending` for up
  to a minute — the outbox cron hands it to the gateway on one tick and reads the
  reply on the next — so the row that matters is precisely the one that is stale
  by the time the page renders. While anything on screen is queued or going out,
  the table re-fetches every eight seconds and on tab focus, stops the moment
  nothing is in flight, and gives up after fifteen minutes with a "check again"
  link rather than polling a stuck message all afternoon.
- **Colour on the statuses.** Green delivered, blue going out, amber waiting, red
  failed, grey for cancelled and not-sent — with a dot as well as a colour, so it
  still reads without colour. Grey for those last two is deliberate: "not sent"
  is the gym choosing not to send or a number nobody can deliver to, and red
  would send someone hunting a gateway fault that does not exist.

- **Send one member a message, now.** Everything the pipeline did was a
  schedule: a member standing at the desk owing Rs 3,400 was outside it
  entirely, and a text sent from someone's own handset reached no log at all, so
  "was this member told" had no answer for the one message that mattered most.
  **Send SMS** now sits on the member profile beside Edit and in the member
  list's row menu. The dialog composes nothing itself — the wording is rendered
  in Postgres from the gym's own template and this member's real figures, the
  same sentence the 02:30 sweep would have produced — and the desk may edit it
  before sending, because the body stored in the log is the body that went out.
  Dues, renewal, birthday, and a free-text `custom_message`: a new event with no
  default wording and no slot in the template editor, exactly where
  `test_message` stands.
- **Every reason it would not go is on screen before the button is.** The same
  preview call reports an opted-out member, a number that will not normalise and
  a channel with no gateway, and Send is disabled carrying that sentence rather
  than offered and then refused. Consent is not overridable: `notifications_opt_out`
  stops a manual send the way it skips a sweep.
- **The log answers "who texted this member".** `notification_messages.created_by`
  records who pressed Send — null for anything a sweep raised — and the delivery
  log shows the name under the reason. The member profile gains a **Messages**
  tab reading the same rows, so the history sits where the member is rather than
  only in the org-wide log.

### Fixed

- **Every gateway save failed silently, and always had.** `formData.get()`
  returns null for an input the current gateway does not render, and the optional
  fields were `.optional()`, which in zod v4 rejects null. So a save was refused
  over `configJson` — a field only the custom-HTTP gateway shows — and the field
  error had nowhere on screen to appear: the button did nothing, wrote nothing,
  and said nothing. Sparrow and Aakash were never savable either, and the
  template editor's `subject` had the same hole. Optional fields are now
  `.nullish()`, a parse failure returns a readable summary as well as per-field
  text, and every gateway action raises a toast, so a silent outcome is no longer
  possible on that screen.
- **The delivery log's summary chips rendered `: 2` with no word.** The label
  maps were exported from `notification-filters.tsx`, a `'use client'` module: a
  Server Component importing a plain constant across that boundary gets the
  client reference rather than the object, so every lookup was undefined. The
  filter dropdowns read them correctly, which is why it went unnoticed. Labels
  now live in `lib/notifications/labels.ts`. This is the second time this
  boundary has bitten — `e3c843c` moved the pagination constants for the same
  reason — and any other constant exported from a client module and read on the
  server will fail the same silent way.
- **A Nepali reminder would have arrived as boxes.** `type=text` is the GSM
  alphabet; SMSPasal has a separate `type=unicode` for Devanagari, and the
  product ships Nepali templates. Caught in review before it sent anything: the
  type is now derived from the message body, and the unicode endpoint — which
  documents no campaign — is sent none.
- **The balance reaper read a missing row as a present one.** It tested the
  record for null, which is also true of a found row whose columns happen to be
  null. It tests `FOUND` now, and a response carrying no status code is an error
  rather than falling through to the body check.

### Database

Six migrations, all applied and mirrored in `supabase/migrations/`: the
`smspasal_sms` enum value alone (Postgres refuses to use a value added by the
same transaction), the request/response arms plus the four balance columns and
their two RPCs, the unicode and reaper corrections, `nepal_mobile_carrier()`
with the carrier-aware sender, the `custom_message` event (alone again, for the
same enum reason), and the manual send itself.

The manual send adds three functions and one column. `member_message_target` is
internal — callable by no client role — and holds every check in one place:
owner, manager or front desk; the member is in this org, not archived, and at a
branch the sender covers; plus the template variables, read from
`member_overview` so what a reminder quotes has one source rather than two.
`member_notification_preview` renders what would be sent and reports what would
stop it. `send_member_notification` refuses an opted-out member, a channel with
no gateway, a blank custom body and the two events not addressed to a member at
all — then delegates the write to `enqueue_notification`, so there is still
exactly one INSERT into the outbox and normalisation, the `skipped` row and the
dedupe key are not reimplemented beside it. A manual send has no deterministic
dedupe key, so a double click is caught by a two-minute window instead.
`get_advisors(security)` reports no new findings — the balance RPCs and the two
callable send RPCs are SECURITY DEFINER with hand-rolled checks, standing
exactly where the credential RPCs do, and the guard behind them is granted to
nobody.

Gate: `supabase/tests/notifications.sql` grew the SMSPasal request shape with and
without the account ids, the three plain-text response shapes, Devanagari
selecting unicode, the carrier prefix table, sender selection per carrier and its
fallback, cross-org denial on both balance RPCs, and the grant assertion on
`notification_balance_url`. It also grew a manual-send block: the desk sends and
the row lands rendered with its author, a trainer is refused and cannot even
preview, the desk is refused a member at a branch it does not cover, another gym
is refused outright, an opted-out member is refused, a blank custom message is
refused, a second send inside the window is refused, and a member whose number
will not normalise produces one `skipped` row that says so.

### Performance

- **Every console screen streams** (`daf5345`). There was no `loading.tsx`,
  `error.tsx` or `not-found.tsx` anywhere, and all twenty pages under `(app)`
  awaited their data at the top level, so TTFB was total server work and the
  screen stayed blank until the slowest query landed. Page bodies moved into
  Suspense-wrapped children on the dashboard, members, payments and all five
  reports, each boundary re-keyed on its query so changing a filter swaps in a
  skeleton rather than stranding the previous result. Skeletons mirror the
  components they stand in for — same grid, same column count — so nothing
  shifts when the data arrives. `getCurrentStaff` and `listBranches` are wrapped
  in React `cache()`: a single `/members` request was issuing `current_staff`
  twice and `listBranches` three times.

### Verified

A real SMS left the system through SMSPasal and arrived on a handset. The log
row carries `provider_status` 200 and the gateway's shoot ID, and the balance
call answered live with the account's own route and credits. Both were driven
through the browser, not curl.

### Known limits

- **Delivered means the gateway accepted it**, not that a handset received it.
  SMSPasal publishes a DLR API keyed by the shoot ID already stored; it is not
  wired up, so the log cannot yet distinguish accepted from delivered.
- **The NTC sender is unproven.** The test send went to an Ncell number, and
  `smsbit` is not selectable as a sender in the account's own panel, which
  suggests the reseller's route substitutes it rather than accepting it on the
  request. If NTC comes back `ERR: INVALID SENDER ID`, clearing the NTC field
  falls back to the registered sender.
- **SMSPasal caps a message at 720 characters** while a template may hold 1000.
  An over-long message is refused by the gateway and lands as `ERR:` in the log
  rather than being caught at save time.

## 2026-09-11 — The list the front desk actually reads

### Added

- **The member list opens on the entry feed** (`33f4ca8`), newest member code
  first, instead of A-Z — the person just registered was landing somewhere in
  the middle. Code, Name, Plan and Dues sort from their headers, sorting is URL
  state so a sorted view is a link, and every order tiebreaks on `member_code`
  so a row cannot appear on two pages while another appears on none.
- **A serial number that continues across pagination**, and a per-row action
  menu: quick edit, full edit, the membership forms, check in, and the
  archive/restore/delete confirmations shared with the profile.
- Quick edit writes through a narrow `quickUpdateMember` rather than
  `updateMember`: the list reads `member_overview`, which does not carry the
  address, notes, date of birth or emergency contact, and a full-record update
  from a dialog that cannot show those fields would blank them. The membership
  items are links to the profile with `?action=`, not dialogs on the row — they
  need that member's memberships, invoices, payments and the branch's plans,
  which the profile already loads and a row would have to fetch twenty-five
  times a page.

## 2026-09-10 — What the member reads on the paper

### Added

- **A waived joining fee is visible** (`726c95c`). A member who paid no
  registration fee had no way to see that one applied and was not taken, and the
  amount was recorded nowhere — not recoverable afterwards, since the plan may
  have been repriced. It is now written at the point of sale
  (`memberships.signup_fee_waived_paisa`), with `orgs.standard_signup_fee_paisa`
  as the gym's list fee so a tier sold as "joining fee waived" has something to
  strike out. The waiver is a memo throughout: outside `price_paisa`, outside the
  invoice subtotal, outside every revenue report. Gate:
  `supabase/tests/waived_signup_fee.sql`.

### Changed

- **The invoice and receipt were redesigned, and a discount now explains
  itself** (`5a00b21`). The waived-fee lines printed a contradiction — "Joining
  fee NPR 500 / charged once, on the first membership", for a fee that was never
  charged. The gym owner's verdict was that "waived" is a word his customers do
  not understand: the fee now shows and comes back off with a minus, the way a
  discount reads, with a plain line underneath saying why. The discount had the
  opposite problem — honest but invisible, a grey row with no reason attached
  anywhere in the system. `discount_reason` is now an enum with an `other`
  escape carrying a note, stored on both memberships and invoices, immutable
  once sold, and `renew_membership` refuses money coming off without one. The
  table constraints are `NOT VALID` on purpose: discounted rows predate the
  column, and back-filling them with a reason nobody chose would be inventing a
  financial record.

## 2026-09-09 — The reminder that goes out on its own

### Added

- **Notifications**. Renewal reminders at T-7 and T-1, a dues chase, and a
  birthday greeting, worked out once a night and sent over SMS, Viber or email.
  Every number the console already computed — expiring in seven days, arrears
  with age buckets — was a screen somebody had to remember to open. Now it
  leaves on its own.
- **`/notifications`**, the delivery log: what was sent, to whom, why, and what
  the gateway said back, with filters and a resend. The outbox and the log are
  one table, so there is exactly one answer to "was this member told".
- **`/settings/notifications`** (owner only): connect a gateway, choose when
  reminders go out, and edit what they say. The wording editor previews the
  message and counts SMS segments rather than characters, because a Nepali
  reminder is UCS-2 and bills two to three times an English one.
- **A member can say no.** `members.notifications_opt_out`, on the member edit
  form, checked by every sweep. The PRD does not mention consent; sending
  automated SMS with no way to stop is not shippable.
- **Staff invitations are emailed.** Previously an invited person was told, by
  whoever invited them, to go and sign up — nothing was sent. With no email
  gateway configured the message lands as `skipped` and the invite behaves
  exactly as before.

### Database

- Four tables — `notification_providers`, `notification_rules`,
  `notification_templates`, `notification_messages` — all RLS-enabled with
  cross-tenant negative tests, plus `members.notifications_opt_out` and an
  expression index for the birthday sweep. Gate:
  `supabase/tests/notifications.sql`.
- **Sending lives in Postgres**, on `pg_net` and `pg_cron`, not in an Edge
  Function. An Edge Function needs a Supabase project secret, and a project
  secret can only be set from the dashboard or a logged-in CLI — the wall that
  left `qr-token` answering 503 and still leaves `push-fanout`'s FCM path
  unverified. Gateway tokens live per-org in `supabase_vault`, written by an
  owner and readable only by the sender. Nothing is provisioned by hand, which
  is what let the whole path be proven against live HTTPS traffic before it was
  committed: a 200 marked sent, a 500 retried with backoff, a DNS failure
  recorded, a missing gateway skipped rather than failed.
- The gateway abstraction is two pure functions, `notification_request` and
  `notification_response_ok`. Adding a provider is two `case` arms.

### Security

- `get_advisors(security)` caught `resolve_notification_template` shipping as a
  SECURITY DEFINER that took an org id — any signed-in user could have read any
  gym's message wording through `/rest/v1/rpc`. The gate had tested the table's
  RLS and missed the RPC that stepped around it. Fixed to SECURITY INVOKER with
  an explicit org check, and the gate now covers it.
- Two trigger functions were `anon`-callable SECURITY DEFINER functions, a new
  advisory category for this project rather than one of the standing accepted
  ones. EXECUTE revoked.

### Known limits

- The Sparrow, Aakash, Viber and Resend adapters are written from published
  documentation and have never been run against a real account. The
  echo-endpoint test proves the plumbing, not the provider's acceptance.
- Delivery is at-least-once: pg_net's queue and response tables are UNLOGGED,
  so a crash can lose a response and force a retry. A member may, rarely,
  receive the same message twice.

## 2026-09-07 — The chain layer

Phase 3. The console could only ever show one branch at a time; it now shows a
chain, and a manager who runs three branches can finally ask it for their own
total.

### Added

- **One branch scope the whole console reads** (`6dbd2dc`, `992eaf5`). Resolved
  once server-side from a `?branch=` parameter plus a cookie that remembers the
  last choice, so a drill-down is an ordinary link and a link is shareable. The
  switcher sits in the app shell and does not render for a single-branch desk.
- **An HQ dashboard** (`2bd2911`). `org_snapshot` answers for every branch in
  scope in one round trip, where the dashboard used to issue one collection
  query per branch. Every number in the branch table links into the screen that
  already shows that detail -- no new detail pages were built.
- **`/branches`** (`e4b1f0a`), owner-only: list, create, edit, deactivate.
- **Role and branch reassignment** (`fdd3156`), so moving a front-desk hire to
  another branch no longer means deactivating them and starting over.
- **Four chain reports** (`eb31a7a`, `58fb6b4`, `eda875c`): revenue by branch,
  period and method; new members, renewals and churn; the attendance trend; and
  the plan mix.
- **CSV export on all seven report screens** (`37d0835`). The handler re-runs
  the report as the caller through the same cookie-bound client the page used,
  so RLS applies to the file exactly as it applied to the screen, and the file
  is the whole report rather than the page on screen.

### Security

- **A manager could promote someone into a peer manager** (`f40f7a9`). The RLS
  update policy on `staff` restricted a manager only to `role <> 'owner'`, so a
  manager could raise any front desk or trainer they covered to `manager` by
  calling PostgREST directly -- the Flutter app, curl, anything that was not the
  Server Action, which correctly refused it. The invite policy already had the
  right ceiling; the update path never got one. It now lives in
  `guard_staff_assignment()`, alongside guards that the last active owner cannot
  be demoted or deactivated and that nobody changes their own role.
- **`branches` still carried a delete policy** (`e4b1f0a`). Dropped. Nothing in
  the application ever used it.

### Fixed

- **The dashboard lied to multi-branch managers** (`e41c4ac`). Every report
  function took a single branch id, so a manager covering three branches was
  shown the first one with no indication the others were missing. They take
  `p_branch_ids uuid[]` now.
- **Check-in broke for single-branch desks** (`992eaf5`), briefly, during this
  phase: routing the page through the new scope made the write branch null for
  exactly the commonest case, and the desk was told "You do not work at that
  branch" for any member whose home branch differed from theirs.
- **A cross-branch renewal counted as a new member** (`3e2d3f8`), and the member
  who came back at another branch counted as churn. Sequence and churn are facts
  about a member's whole history, not about the branch in view.
- **A cancelled membership was counted on its old end date** (`3e2d3f8`), so a
  year-long plan cancelled in month two surfaced ten months later in a month
  where nothing had happened -- or never.
- **A mistyped date in the URL returned a 500** (`73fbd3f`). `2026-13-01` is
  shaped like a date; Postgres does not roll it over, it raises.

### Database

Six migrations: the branch-list report signatures, `org_snapshot`, the branch
write policies, the staff assignment guard and its manager ceiling, and the four
report functions. Gate: `supabase/tests/chain_layer.sql`.

### Verified

Statically, and against the live database — there is no seeded login on this
machine, so nothing here was clicked through in a browser.

`revenue_report` was reconciled against `daily_collection` on every branch-day
of real data, refund and reversal days included, and `net = gross − refunds −
reversals` held on every row. `org_snapshot`'s totals equal the sum of its
branch rows across all five columns. `attendance_trend` agrees with
`attendance_day_summary`. An empty `uuid[]` means no branches rather than every
branch — the mistake that would quietly show a manager the whole chain. All
twelve functions are `security invoker` bar the one trigger, and `anon` can
execute none of them.

What that leaves untested: the two URL controls composing on screen, the chart,
and the numbers as a person actually reads them.

`npm run db:test` now names all twelve gate files. It named four of nine before,
which is worse than a script that cannot run: it looked like it had passed.

---

## 2026-09-08 — The walk-in who is not a member yet

### Added

- **Visitors** (`008fb45`). A log for everyone who walked in without a
  membership: the enquiry who asked what a month costs, and the guest who
  trained for a day. Name, mobile, the org's own today, branch, kind, one note,
  the plan they asked about, and a status of new / contacted / converted / lost.
  It replaces the paper pad the callback used to die on. Every role can log one,
  trainers included — a walk-in asks whoever is standing there.
- **Register a visitor as a member** (`008fb45`). The row's Register button
  opens the registration form with the name and mobile already filled, and marks
  the visitor converted once the member exists. `converted` is not a status
  anyone can pick: `convert_visitor()` sets it after `register_member()` has
  returned a member, the check constraint refuses it without one, and it cannot
  happen twice.
- **Rows per page on the member and visitor lists** (`008fb45`). 10, 25, 50 or
  100, in the URL like every other filter. `/members` had accepted a `pageSize`
  parameter since it was built with no way to set one.

### Changed

- `Pagination` moved from `components/members/` to `components/app/` and takes a
  `basePath`, because two lists now use it (`008fb45`).
- The visitor list is paged rather than capped. It briefly returned the newest
  200 rows and silently dropped the rest (`008fb45`).

### Fixed

- **A page boundary that moved under the desk** (`4a97afe`). The member list
  sorted by name and the attendance log by check-in time, and neither is unique
  — names repeat, and two people can be checked in at the same instant. Postgres
  guarantees nothing about tied rows across separate `LIMIT`/`OFFSET` queries,
  so a member could appear on page one and page two while another appeared on
  neither, which reads at the desk as a record that has gone missing. Both lists
  now end on `id`, as the visitor list does.
- Following up a visitor logged at another branch (`008fb45`). Reads are
  org-wide but the update policy was not, so a desk could see an out-of-branch
  enquiry, register the member, and then fail to mark the row — silently,
  because the Server Action swallows a failed link rather than throwing away a
  completed registration. Logging stays branch-scoped; following up does not.

### Database

- `visitors`, the `visitor_kind` and `visitor_status` enums, RLS, an audit
  trigger, and `set_visitor_defaults()` filling `visited_on` from
  `org_today(org_id)` and `created_by` from the JWT (`20260908110100`).
- Visitor phone length raised to 32 to match every other phone in the product
  (`20260908110150`).
- Visitor follow-up widened from branch-scoped to org-wide for staff
  (`20260908110200`), and `convert_visitor()`'s refusal message reworded to
  match (`20260908110300`).

### Tests

- `supabase/tests/visitors.sql` (`008fb45`). Branch rules per role, the auto
  date, cross-tenant reads, a member's token reading nothing, and conversion
  happening exactly once. Run through the Supabase MCP, like the rest.

---

## 2026-09-08 — Part of an entry can come back

### Added

- **Take back part of a payment that never arrived** (`47b1678`).
  `reverse_payment()` takes an amount, for the sale rung up at the full price
  when the member handed over less. One negative row for the difference, not a
  full undo plus a fresh payment; the invoice falls to part paid and the balance
  lands on the profile, in the members list and in arrears. Left empty it takes
  the whole entry, which is what it always did. What the invoice still holds is
  the ceiling on any correction, so part reversals cannot be repeated past the
  original entry. Owner and branch manager only, as before.

### Changed

- **The "never received" dialog asks what was actually paid** (`47b1678`), not
  what to take back, and subtracts it itself. Doing that arithmetic at the till
  is how the wrong number gets typed.

---

## 2026-09-07 — Corrections the front desk actually needs

The day's theme is the gap between what the desk records and what happened:
money that never arrived, a plan that starts on Tuesday, a member entered twice.

### Added

- **Archive a member instead of deleting them** (`cbd96a4`). `members.archived_at`
  hides a member from the list, the check-in search, the dashboard tiles and the
  absent-members call list, and changes no membership, invoice or derived status.
  Restore is one click from the new Archived filter. Everything financial still
  counts them — a due is a due whether or not the row is on screen.
- **Owner-only permanent delete** (`cbd96a4`). The RLS policy always refused
  everyone else; the profile now has the door, behind `requireRole('owner')` and
  a typed-name confirmation, because it takes the member's memberships, invoices
  and payments with it.
- **Paid in full / part paid / unpaid at the point of sale** (`d330e54`).
  Registration and renewal ask what actually came in. "Unpaid" unmounts the
  amount and payment-method fields entirely, so nothing false can be submitted;
  the invoice is still raised in full and the due lands on the profile and in
  arrears.
- **A sale can start on a future date** (`d330e54`). `register_member` takes
  `p_start_date` and the membership is created `upcoming` — the member who pays
  on Friday for a batch that begins Sunday.
- **Move the window of a membership already sold** (`f9b3d02`).
  `adjust_membership_dates` extends, corrects, or pushes back a membership.
  Owner or the branch's manager only, reason required, appended to the
  membership notes and recorded in `audit_log`. An expired membership returns to
  active when its new end date is ahead.
- **Reverse a payment that was never received** (`d280d14`). A third
  `payment_kind` beside `payment` and `refund`, for "I'll pay tomorrow" said
  after the sale was rung up. Mechanically a negative row the invoice totals
  follow back into a due, but reported separately so the collection sheet can
  tell money given back from money that never arrived. Owner and branch manager
  only.
- **Preset reasons on every reason box** (`a16bf1c`). Four one-tap chips above a
  textarea that stays visible and stays editable, on reversal, refund, cancel,
  freeze, mark-as-left, archive and date changes.

### Changed

- The old 15-argument `register_member` signature is dropped rather than left
  beside the new one: two overloads differing only by a trailing default make a
  named-argument call from PostgREST ambiguous (`d330e54`).
- `absent_members()` skips archived members. Financial reports deliberately do
  not (`cbd96a4`).
- Receipts print as "Payment correction" for a reversal, and the payments tab
  labels reversals "Never received" rather than lumping them in with refunds
  (`d280d14`).

### Database

- `members.archived_at` / `archived_reason` / `archived_by`, a partial index,
  `archive_member()` and `restore_member()` (`20260907120000`).
- `absent_members()` filters archived rows (`20260907120300`).
- `register_member(p_start_date)` (`20260907120100`).
- `adjust_membership_dates()`, superseding the same day's
  `adjust_membership_end_date()` (`20260907120200`, `20260907120400`).
- `payment_kind` gains `reversal`, `payments_kind_shape` widened, and
  `reverse_payment()` (`20260907120500`, `20260907120600`).

Moving a start date is the one exception to the append-only rule, and
`guard_membership_immutability` remains the enforcement point: it opens for
`start_date` only when `adjust_membership_dates` has set a flag on the
transaction, which a direct PostgREST update cannot do. It is refused once
anyone has checked in against the membership, and while the membership is
frozen. Plan, price, discount, branch and member stay immutable.

### Tests

- `supabase/tests/member_archive_and_dates.sql` and
  `supabase/tests/reverse_payment.sql` (`46b2eb3`). Both run through the
  Supabase MCP rather than psql, so neither is wired into CI yet.

---

## 2026-09-06 — Printed documents, and the gym's own details

### Added

- **A4 invoices and receipts on the org letterhead** (`9a363d8`). An invoice
  existed only as a database row; in a cash-heavy market where partial payment
  is normal, the paper slip *is* the receipt. Printed by the browser's own print
  engine rather than a PDF dependency, so real printers work. Verified at A4
  exactly, on one page.
- **An owner-only Settings screen** (`0b4a1c6`) for the gym's address, phone,
  PAN and logo — the letterhead the printed documents read. `currency` and
  `timezone` are deliberately not editable: changing either retroactively
  reinterprets every amount and timestamp already stored.
- **Print links where the desk is standing** (`287216b`) — after a sale, on the
  invoice row, beside a payment.
- **The joining fee as its own column** (`1e802f3`). `renew_membership` folded it
  into `price_paisa`, so the split existed in no row and a printed invoice could
  not name it as a line. Rows written before this carry 0, meaning "not
  separated" — never guessed back from the plan, which may have been repriced.
- **A public `org-logos` bucket** (`1e802f3`), unlike the private member-photos
  bucket, with owner-only writes. A signed URL adds three ways to print a
  logo-less invoice — an open tab past expiry, a cached render with a dead
  signature, a re-request after it lapsed — and a gym logo is on the shopfront
  already. SVG is excluded: storage serves objects from its own origin, and an
  SVG can carry script.
- **"New" instead of "Expired"** for a member who has never been sold anything
  (`63cc0c8`). The trigger-derived status does not move, because the Active
  tile, arrears and the churn list all depend on it; `member_overview` gains
  `has_membership_history` and only the badge reads it.

### Fixed

- **The inline plan dialog wiped the registration form** (`d2aa66f`).
  `createPlan` revalidated `/members`, which remounted the uncontrolled inputs
  and threw away whatever the desk had half-typed — the exact loss the inline
  dialog exists to prevent. The plan it created also failed to select itself: the
  pending id lived in the effect's dependency array, so clearing it queued a
  second transition that rebased on empty state and overwrote the selection.

---

## 2026-09-05 — The member spine, the front desk, and the mobile backend

### Added

- **Member spine** (`4ad26b5`): members, membership plans, append-only
  memberships, invoices, immutable payments. `members.status` is
  trigger-derived; invoice totals follow payment rows; renew, record payment,
  refund, freeze, unfreeze and cancel are SECURITY INVOKER RPCs so RLS stays the
  boundary. A nightly `pg_cron` sweep expires memberships in the org's own
  timezone.
- **The Phase 1 screens** (`a14a08a`): member list, registration, profile with
  full history, plan catalogue, sell/renew/refund/freeze from the profile, the
  daily collection sheet, arrears with age buckets, dashboard tiles.
- **Member photos** (`12dd74a`) in a private bucket keyed `<org_id>/<member_id>/`,
  read through short-lived signed URLs batched once per page. Plus
  `scripts/smoke.mjs`, which signs in through the API and asserts seeded data
  reaches all 18 Phase 1 routes — the gap `next build` cannot cover.
- **Attendance and check-in** (`77bd4e9`). The verdict lives in Postgres
  (`attendance_banner`, `in_gym_now`), not in the screen, so the Flutter front
  desk gets the same answer as the console. A duplicate same-day check-in is
  refused by a partial unique index and can only be overridden with a stated
  reason.
- **The member principal** (`f4db42d`): invite by email, adopt the row on first
  sign-in, `current_member()`. QR check-in moved out of the Edge Function into
  Postgres, signed with a key that provisions itself in Vault. Class schema with
  self-booking and waitlist promotion; device tokens and a push-fanout function
  (the FCM send path is written but unverified — the service account cannot be
  set from this tooling).
- **Register and sell in one submit** (landed inside `b72192d`, documented in
  `000723a`). One RPC, one transaction: a refused sale registers nobody, so the
  desk corrects one field and submits the same form again.
- **Staff invites** (`7a3ec58`) with branch assignment that mirrors the database
  rule, and a three-branch demo seed.
- **Tenant schema and staff auth** (`66c1591`): orgs, branches, staff,
  `audit_log`, RLS on all four, and an access-token hook that puts
  `{org_id, staff_id, staff_role, branch_ids}` in the JWT so policies read
  claims instead of sub-selecting the staff table on every row.

### Security

- **Members could read the whole gym** (`f4db42d`). Every "staff read X in their
  org" policy tested `is_org_member(org_id)` alone, which was airtight only
  while `org_id` could not appear in a non-staff token. Member tokens carry
  `org_id`, so each of those policies would have handed a member the roster,
  invoices and attendance. They now require `jwt_is_staff()`.
- **Four holes the member-principal audit found** (`b72192d`): the member-photos
  storage policy still tested `is_org_member()` alone, so any member could
  download another's photo; `link_member_account()` trusted an unconfirmed
  email, so signing up with someone else's address adopted their membership;
  push-fanout only branch-scoped the `branch_id` target, so naming `member_ids`
  pushed to the whole chain; `book_class_session` skipped `has_branch_access()`
  on the override path and read a membership row instead of the derived member
  status.
- **A manager could invite a peer manager** (`e96526b`). RLS held — no
  cross-tenant or owner-escalation path existed — but the insert policy was
  wider than the product. Now limited to front desk and trainer, with
  `assignableRoles()` shared by the form and the action.
- **Open redirect on login** (`cd9a8c1`). The `next` parameter was accepted
  whenever it began with a slash, so `//evil.example` resolved off-site.

### Fixed

- **Invited staff signed in to an empty gym** (`66f8d41`). Tenant claims are
  stamped when a token is issued, so adopting a staff row only takes effect
  after a refresh — and that refresh was happening in a Server Component, where
  cookie writes are swallowed. Linking moved to a route handler, and
  `requireStaff` heals sessions already in that state.
- Two colliding migration timestamps renamed, so replay order is defined
  (`000723a`).

### Documentation

- `PLANNING.md` as the architecture contract, `TASKS.md` as the phased backlog,
  `docs/PRD.md` for product context (`40078dd`). Shared-schema multi-tenancy
  isolated by RLS, cash-first billing, staff-only console, integer paisa,
  append-only financial history — with the alternatives that were rejected.
- The scope decision letting the front desk create plans, scoped to branches
  they work at (`000723a`).

---

## 2026-09-04 — Scaffolding

- The shadcn dashboard shell moved to the root route to serve as the index for
  `app.lordofgyms.com`; create-next-app and demo scaffolding stripped; login and
  signup pages added (`48592f9`).
- Initial commit from Create Next App (`8b9a49b`).

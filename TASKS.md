# TASKS — Lord of Gyms

Check this before starting work. Mark tasks `[x]` the moment they are done.
Add newly discovered tasks under the phase they belong to, or under **Discovered**.

Context: `PLANNING.md` (architecture) · `docs/PRD.md` (product).

---

## Phase 0 — Foundation

- [x] Migration: `orgs`, `branches` tables with `created_at` / `updated_at` triggers
- [x] Migration: `staff` table (`org_id`, `auth_user_id`, `role`, `branch_ids[]`, `status`)
- [x] Migration: `audit_log` table + generic audit trigger function
- [x] Supabase auth hook injecting `{org_id, role, branch_ids[]}` as custom JWT claims
- [x] RLS policies for `orgs`, `branches`, `staff` reading JWT claims
- [x] Cross-tenant isolation test suite (org A staff must not read org B rows) — release gate
- [x] `lib/supabase/{server,client,proxy}.ts` with `@supabase/ssr`
- [x] Proxy (`proxy.ts`): session refresh + redirect unauthenticated users to `/login`
- [x] Wire `app/login` to real Supabase email/password auth
- [x] Staff invite flow: owner invites by email → accept → `staff` row created
- [x] Replace `app/signup` with org onboarding (create org + owner + first branch)
- [x] `app/(app)` shell: sidebar, role-aware nav, user menu
- [x] Branch switcher in the app shell header — `lib/scope.ts` resolves scope once
      server-side from `?branch=` plus an `lg_branch` cookie; the switcher renders
      in the shell only when the caller covers more than one branch.
- [x] Generate TypeScript DB types via Supabase MCP; wire into `lib/db`
- [x] Currency (NPR paisa) and date/time (Asia/Kathmandu) formatting helpers
- [x] Seed script: demo org, 3 branches, staff across all four roles (`supabase/seed.sql`, `npm run db:seed`)

## Phase 1 — Member spine

- [x] Migration: `members` (`phone` unique per org, `auth_user_id` nullable, status enum)
- [x] Migration: `membership_plans` (`time` | `session_pack`, price in paisa, branch scope)
- [x] Migration: `memberships` (append-only history, `sessions_remaining`)
- [x] Migration: `payments` (method enum, `reference_no`, `collected_by`) + `invoices`
- [x] Trigger: recompute `members.status` from memberships
- [x] RPC: `renew_membership` — membership + payment + invoice + audit in one transaction (+ `record_payment`, `refund_payment`, `freeze_membership`, `unfreeze_membership`, `cancel_membership`, `set_member_left`, `reactivate_member`)
- [x] RLS + isolation tests for all Phase 1 tables (`supabase/tests/member_spine.sql`)
- [x] Member list: server-side search by phone/name/ID, pagination, filters, empty state
- [x] Member registration form (zod-validated Server Action, photo upload)
- [x] Member profile: memberships, payments, attendance, outstanding dues on one screen (attendance is a Phase 2 placeholder tab)
- [x] Member edit screen (`/members/[id]/edit`) — same zod-validated form as
      registration, minus the sale. A manager or the desk keeps the member's
      current home branch selectable even when they could not register into it,
      so an unrelated edit never forces a branch move.
- [x] Plan catalogue CRUD (owner/manager only)
- [x] Assign plan / renew / upgrade flow using the RPC
- [x] Freeze and unfreeze with automatic expiry extension (RPC; UI in member action panel)
- [x] Record payment — full and partial, all methods
- [x] Refund as a negative payment row with reason (RPC `refund_payment`; UI in member action panel)
- [x] Daily collection sheet per branch per staff member
- [x] Arrears report with age buckets
- [x] `pg_cron` nightly expiry sweep (`sweep_membership_expiry`, 02:00 Asia/Kathmandu)
- [x] Dashboards: expiring in 7 days, expired, frozen (plus dues and today's collection)

## Phase 2 — Front desk

- [x] Migration: `attendance` (`method` enum, `checked_out_at` nullable) + RLS + isolation tests (`supabase/tests/front_desk.sql`)
- [x] Check-in screen: fast search, ≤3s to complete (`/check-in`)
- [x] Check-in result banner: active / expiring / expired, and dues outstanding (`attendance_banner` in Postgres, so the Flutter app gets the same verdict)
- [x] Prevent duplicate same-day check-in; allow explicit override (partial unique index + a required reason)
- [x] "In the gym now" live count (`in_gym_now`, with check-out)
- [x] Attendance history on the member profile
- [x] Absent 14+ days report (churn early warning) — `/reports/absent`
- [x] QR token design (mint/verify) — `mint_qr_token` / `verify_qr_token` RPCs, HMAC-signed with a Vault key created on first use; used in Phase 6
- [ ] RFID card check-in at the door (2026-10-12; explicit scope decision, see
      Discovered). ESP32 + RC522 reader, OLED + buzzer; allow iff the membership
      is active/expiring and nothing is owed. Enrollment = tap an unknown card,
      then assign it from the member profile.
  - [x] DB: `devices`, `member_cards`, `unassigned_card_scans`, `attendance.device_id`;
        `register_device` / `rotate_device_key` / `update_device`;
        `attendance_snapshot`, `assign_member_card`, `revoke_member_card`,
        `rfid_check_in` (service-role only). Gate: `supabase/tests/rfid_check_in.sql`
  - [x] Edge Function `rfid-check` (`verify_jwt: false`, device key hashed and
        handed to `rfid_check_in`)
  - [x] Web: `/settings/devices` (owner + manager; one-time key display, rename,
        enable/disable, rotate), "Access card" row on the member profile (assign
        from recent unknown taps or by UID, replace, revoke with a reason),
        "Device · <name>" as the actor on door check-ins
  - [x] Flutter staff app: card assignment on the member profile (`logfitness_flutter`)
  - [ ] Firmware: `config.h` (gitignored) for WiFi + device key, project
        `hefptanjhwxcuhikuhwd`, OLED/buzzer states
  - [ ] Offline mode (2026-10-14; sized for 5,000 members). Reader caches the
        allow-list in flash and decides from it when the server is down.
        Trade-off, accepted: the cache is trusted until the next sync, so a
        revoked card or new arrears still opens the door during an outage.
    - [x] DB: `rfid_sync_cards` (keyset-paged allow-list, same rule as
          `rfid_check_in`), `rfid_log_offline` (backdated, idempotent backfill;
          strangers go to the enrollment inbox), both service-role only.
          Migration `20261014100000_rfid_offline_sync.sql`; gate
          `supabase/tests/rfid_offline_sync.sql` (incl. 5,000-member sync)
    - [x] Edge Function `rfid-sync` (`GET` pages as `UID,YYYYMMDD` text,
          `POST` events), `verify_jwt: false`, device key auth
    - [x] Firmware 1.1.0: LittleFS cache + tap queue, sync every 15 min,
          online-first with cache fallback, compiles on core 2.0.17
    - [ ] Flash 1.1.0 and walk the offline checklist on the real reader (tap
          online, pull WiFi, tap enrolled / unknown card, reboot offline,
          reconnect, check backdated attendance rows)
    - [ ] Fit the DS3231 battery (offline boots without it have no date)
  - [x] Door relay (2026-10-14): fw 1.1.0 now pulses GPIO26 on every allowed
        tap (3 s default, active-HIGH HW-482). It was never driven before.
        Verified on the bench: relay clicks and releases.
  - [x] Distinct beep patterns per outcome + menu/serial Sound test (2026-10-14)
  - [x] Code review of offline mode / relay / menu / web page (2026-10-14): fixed
        signed-millis deadline bugs (sync backoff, web lock), background calls
        blocking the door during an outage, `Rs 0` shown for offline dues, unchecked
        flash writes + remove-before-rename of the cache, 401/403 keeping a stale
        cache, queue-full not surfaced, backfill snapshot taken at upload time
        (migration `20261014100200`), archived-with-dues mismatch, and a real
        password in `config.h.example`. Unknown-card taps are intentionally NOT
        queued offline (a member enrolled after the last sync would get a visit
        recorded for a tap the door refused).
  - [x] WiFi settings page (2026-10-14): password + one-use token + lockout, no
        door-open route; offline test, relay on/off, open time, sound, sync,
        recent taps. Verified from curl: 401/403/429 paths, toggles, no relay route.
  - [ ] Settings menu on the OLED keypad (hold K4 + code): offline test, relay,
        open time, relay test, sound, sync. Code done and flashed; the OLED
        board's K1..K4 pins were not connected to the ESP32. Wire K1..K4 to
        GPIO13/14/16/17 and test the menu.
  - [x] Exit switch (2026-11-02): fw 1.2.0. Doorbell-style button(s) inside the
        door on GPIO32 (+ optional GPIO33) release the relay for a separate
        "Exit time" (3/5/10 s, default 5; menu + web page). No card, no network;
        obeys the Relay ON/OFF master switch. GPIO16/17 stay K3/K4. Compiles on
        core 2.0.17. Settings magic bumped (LOS3): `/settings.bin` resets once.
    - [x] Bench-tested on the real reader (2026-11-02): exit press opens the relay. OLED
          now shows GATE OPEN + countdown bar (ST_EXIT) while the door is released.
    - [ ] Walk the rest of the checklist: hold = one release, WiFi off still
          opens, Relay OFF ignores it, works from the settings menu, K3/K4 still
          work, then fit the real doorbell button.

## Phase 3 — Chain layer

- [x] HQ dashboard: active members, today's collection, today's check-ins, expiring — all branches.
      One `org_snapshot(p_branch_ids uuid[])` RPC returns a row per branch plus a
      totals row, replacing the one-collection-query-per-branch N+1 the dashboard
      used to issue.
- [x] Per-branch drill-down from every HQ metric — every number in the branch
      table links into the screen that already shows that detail, scoped by
      `?branch=`. No new detail pages.
- [x] Branch CRUD (owner only) — `/branches` lists, creates, edits and
      deactivates. **Never deletes:** an `owners delete branches` policy left over
      from the foundation migrations was found still in place and dropped
      (`20260908100200_branch_write_policies.sql`), so the rule is enforced by the
      database rather than by the absence of a button.
- [x] Staff management — invite, role and branch assignment, deactivate/reactivate
      (`/staff`, `inviteStaff` / `setStaffStatus`). Role and branches are set at
      invite time.
- [x] Edit an *existing* staff row's role or branch list — `updateStaffAssignment`
      plus a guard trigger. Closed a real escalation while doing it: the RLS
      update policy restricted a manager only to `role <> 'owner'`, so a manager
      could promote a covered front_desk or trainer into a peer manager by
      calling PostgREST directly, bypassing `assignableRoles`. The ceiling now
      lives in `guard_staff_assignment()`, matching the invite policy's own.
- [x] Revenue report by branch / period / payment method — `/reports/revenue`.
      Refunds and reversals stay in their own columns: a refund says cash left
      the drawer, a reversal says a note that was rung up never arrived, and a
      branch with a problem has a different problem in each case. Reconciled
      against `daily_collection` on real data as a release gate.
- [x] New members, renewals, and churn per period — `/reports/movement`.
      Sequence and churn are read from a member's whole history, not from the
      branch in view: a member who joins at one branch and renews at another is
      a renewal, not a second signup, and is not churn at the branch they left.
      Churn is an expiry with nothing sold after it. A cancelled membership is
      counted on the day it was cancelled, not on the end date it still carries.
- [x] Attendance trend report — `/reports/attendance`, check-ins and the
      distinct members behind them. One member training six times is six
      check-ins and one person still using the gym; the second number is the one
      that says whether the branch is growing.
- [x] Plan mix report — `/reports/plans`. `plan_mix.share_pct` is each row's
      share of every active membership **in scope**, not of its own branch, so
      the screen and the export both recompute the share per branch rather than
      printing a percentage that means something other than its column header.
- [x] CSV export on every report — all seven, including the collection sheet,
      arrears and absent screens. `/api/reports/<report>/csv` re-runs the report
      as the caller through the same cookie-bound client the page used, so RLS
      applies to the file exactly as it applied to the screen, and the file is
      the whole report rather than the page on screen. Cells beginning `=`, `+`,
      `-`, `@`, tab or CR are quoted: these land in Excel.
- [x] `/reports` index page — a thin catalogue so the nav item resolves, listing
      the reports that exist today (absent members, daily collection, arrears).
      Phase 3 fills it out with the chain-layer reports.

## Phase 4 — Classes

- [x] Migration: `classes`, `class_sessions`, `class_bookings` + RLS + isolation tests.
      `pt_sessions` is not part of this migration -- see the unchecked line below.
      Gate: `supabase/tests/classes.sql`.
- [x] Member self-booking RPCs: `book_class_session(p_session_id, p_member_id default null)`
      and `cancel_class_booking(p_booking_id, p_reason default null)`. Capacity
      overflow waitlists instead of failing; cancelling a booked seat promotes
      the oldest waitlisted booking in the same transaction. Both are
      `security definer` (members hold no direct insert/update policy on
      `class_bookings`) with every RLS-equivalent check made by hand inside.
- [x] `pt_sessions` table + RLS + audit; RPCs `book_pt_session`,
      `complete_pt_session`, `cancel_pt_session`. Gate: `supabase/tests/pt_sessions.sql`
      (written, not yet run).
- [x] `pg_cron` job materializing `class_sessions` 60 days ahead from recurrence rules
- [x] Class CRUD: trainer, capacity, room, recurrence (Next.js UI; the underlying
      owner/manager write policies on `classes` already exist). **Restore the
      `Classes` entry in `components/app/nav-items.ts` when `/classes` exists** --
      it was removed on 2026-09-07 because the link 404'd on every prefetch.
- [x] Timetable calendar view (dnd-kit for reschedule)
- [x] Front-desk booking into a session, with waitlist at capacity (Next.js UI;
      the backend RPC it will call -- `book_class_session` with the staff
      `p_member_id` override -- is done)
- [x] Trainer marks session attendance (`mark_session_attendance`, `/trainer-sessions`)
- [x] PT sessions decrementing `sessions_remaining` on session-pack memberships (`/pt`)
- [x] Trainer utilization report (`trainer_utilization`, `/reports/trainers`, CSV)

## Phase 5 — Notifications

- [x] Choose Custom/Nepali SMS/Viber gateway; document cost per message —
      `docs/notifications.md`. Not one gateway: the choice is a per-org setting,
      because every chain buys its own credits and registers its own sender ID
      with the NTA. Adapters ship for Sparrow SMS, Aakash SMS, Viber Business,
      Resend (email) and a generic `custom_http`. Costs are quoted, not
      contracted, and the Nepali-template multiplier (UCS-2, 70 characters a
      segment) is documented with them.
- [x] Provider abstraction behind a single interface — two **pure** functions,
      `notification_request()` and `notification_response_ok()`. No network and
      no writes, so the gate asserts both against real provider payloads;
      adding a gateway is two `case` arms and an enum value.
- [x] Per-org editable templates — `notification_templates`, keyed by
      (event, channel, locale), English and Nepali built-ins from
      `notification_default_template()` when an org has edited nothing. Wording
      is rendered at **enqueue** time, so editing a template never retroactively
      changes what a member was already told.
- [x] Renewal reminders at T-7 and T-1 — not two events: two
      `notification_rules` rows for one `renewal_reminder` with different
      `offset_days`, so a chain that wants T-3 adds a row.
- [x] Dues reminder — one message per member, not per unpaid invoice, with a
      minimum amount and a cadence guard so chasing is not a daily habit.
- [x] Birthday greeting — from `members.date_of_birth`, which had existed since
      Phase 1 and which nothing had ever read.
- [x] Delivery log and failure retry — `notification_messages` is the outbox
      *and* the log, one table, so there is one answer to "was this member
      told". `/notifications` reads it; retry is 5/25/125 minutes and gives up
      at four attempts.
- [x] Consent, which the PRD does not mention — `members.notifications_opt_out`,
      on the member edit form, checked by every enqueue job. Sending automated
      SMS with no way to stop is not shippable.
- [x] Staff invitations are actually emailed (was a Discovered item folded into
      this phase). With no email gateway configured the message lands as
      `skipped` and the invite behaves exactly as it did before, so this cannot
      regress the existing flow.

## Phase 6 — Flutter member app

- [x] Member invite flow (email) linking to `members.auth_user_id` — mirrors the
      staff invite flow; phone OTP deferred. DB side (`invite_member`,
      `link_member_account`, `current_member`, claim hook) and the staff-facing
      console UI (`app/(app)/members/actions.ts` `inviteMemberToApp`,
      `components/members/member-app-access.tsx`) are both done. The
      accept/link half of the flow is the Flutter app's job, out of scope here.
- [x] Member RLS policies (a member reads only their own rows) — `20260905150200_member_scope_rls.sql`.
      Also closed the hole the member principal opened: every "staff read X in
      their org" policy tested `is_org_member(org_id)` alone, which stopped
      being staff-only once members carried `org_id`. They now require
      `jwt_is_staff()`. Negative tests in `supabase/tests/member_app.sql`.
- [x] QR check-in — mint/verify live in Postgres (`mint_qr_token`,
      `verify_qr_token`), not an Edge Function, because the project secret one
      would need cannot be set from this tooling. `verify_qr_token` is
      staff-only (`20260905150400`). The Flutter screens that use it are Phase 3
      of the app repo.
- [x] Plan status, expiry, and dues screen
- [x] Payment history
- [x] Class browsing and self-booking — backend only: `classes`,
      `class_sessions`, `class_bookings` with RLS, plus `book_class_session`
      (capacity → waitlist) and `cancel_class_booking` (window + waitlist
      promotion). The app screens are Phase 3 of the app repo.
- [ ] Push notifications via Edge Function fanout (substrate done: `device_tokens`
      + RLS, `register_device_token` / `revoke_device_token` RPCs, `push-fanout`
      function deployed. FCM send path itself is unverified -- see Discovered.)
- [ ] iOS App Store and Google Play release pipeline

## Discovered

- [x] **2026-12-10** `staff-password-reset` Edge Function for Gym Tross (Gym Tross parity Task 3.4, backend half; branch `feat/staff-password-reset`). Port of `resetStaffPassword`, `verify_jwt: true`; tests `supabase/functions/staff-password-reset/handler_test.ts` (`deno test`); contract in the function's `index.ts` header and `supabase/functions/README.md`.
- [x] **2026-12-10** SECURITY: a manager could point a front-desk row's `staff.auth_user_id` at the owner's auth user (column grants + the update/invite RLS policies) and then reset "that person's" password, taking over the owner's login. Fixed in code; migration applied to production 2026-12-10: migration `20261210060000_staff_auth_user_id_not_client_writable.sql` (nothing signed-in writes `auth_user_id`; the three SECURITY DEFINER writers are unaffected), test `supabase/tests/staff_auth_user_id_locked.sql` (in `db:test`), and in both `resetStaffPassword` and the function: before writing a password the account must have the staff row's email and no other staff row or member on it (`lib/staff-account.ts`).
- [x] **2026-12-10** `resetStaffPassword` (console and function): a manager may only reset staff whose branches are all branches they cover (`coversBranches`, `lib/roles.ts`); owners unrestricted. Same copy as the role ceiling, "You cannot reset that person's password."
- [x] **2026-12-10** The "linked, reset email sent" outcome sent people to `/auth/callback`, which can never exchange a code created in the actor's session (and with the Edge Function's default implicit flow would have put the token in the URL fragment). It now redirects to `/forgot-password` (function: PKCE, so no usable token in the URL) and the message says they can use "Forgot your password?". A real one-click flow needs a `token_hash` callback and a custom email template.
- [x] **2026-12-10** `20261210060000` applied to production (before the function and console deploy).
- [ ] Run `supabase/tests/staff_auth_user_id_locked.sql` against a real database (no psql / local stack here; the grant semantics were checked on a model table in PGlite) and confirm in Gym Tross and the console that inviting staff, editing role/branches/status and Reactivate still work (they never write `auth_user_id`). A column added to `staff` later needs its own explicit INSERT/UPDATE grant to `authenticated`.
- [x] **2026-12-10** `staff-password-reset` deployed (MCP `deploy_edge_function`, `verify_jwt: true`, `index.ts` + `handler.ts` + `deno.json`; optional secret `CONSOLE_URL`). Unauthenticated smoke test done (401 at the gateway).
- [ ] Smoke `staff-password-reset` with a real owner JWT against a throwaway staff row.
- [x] **2026-12-10** SECURITY: "adopt then reset" -- a manager points an UNLINKED row's email at an unreferenced auth user, the first reset adopts it (recovery email only), the second passes the account check and writes a password. Fixed with provenance in the database: `staff.account_link` (`self` | `created` | `adopted`), not client-writable, set by the definer writers; password writes only for `self`/`created`, `adopted`/unknown get the reset email; a linked row's email is frozen for everyone but its holder. Migration `20261210083338_staff_account_provenance.sql` (dry-run against production in a rolled-back transaction passed; backfill 8 self / 3 created), test `supabase/tests/staff_account_provenance.sql`, function + console updated. Branch `fix/staff-account-provenance`.
- [x] **2026-12-10** `20261210083338` applied to production (backfill: 8 `self`, 3 `created`), then `staff-password-reset` redeployed (it selects `account_link`, so the order matters), then the console half merged (PR #38).
- [x] **2026-12-10** I-1 (independent review of #38): `link_staff_account` (called by `/auth/link` for any signed-in console user without a staff row) labelled every claim `self`, so a manager could invite the email of a pre-existing login and later reset its password. A claim is now `self` only when the auth user was created after the email was put on the row (`staff.email_attached_at`, server-maintained, not client-writable; `invited_at` / `created_at` are client-writable so they are not used), else `adopted`. Same migration `20261210083338`.
- [x] **2026-12-10** `link_staff_account_by_email` refuses an auth user that a member row references and any `@members.invalid` staff email (review minor M-1); `link_staff_account` (self-claim) is unchanged for member logins because they never sign in to the console.
- [ ] An `adopted` row only becomes `self` if its holder is re-invited and signs up fresh (or the row is unlinked and linked again), so an adopted or already-existing login keeps getting reset emails (safe, never a password write). Decide whether to let a signed-in holder confirm an adoption with an explicit "Yes, this is my staff account" step (never silently on any login, or a manager could pre-adopt and wait).
- [ ] `/auth/link` still claims a pending invitation silently for an account created after it (the invitee's own sign-up is the consent). A person who signs up for their own purposes with an email a manager has already invited is pulled into that org as `self`, and that manager can then reset their password. An explicit "accept invitation" screen would close it.
- [ ] `link_staff_account` and `link_staff_account_by_email` do not check `auth.users.email_confirmed_at`: an unconfirmed sign-up with someone's email can be adopted / can claim an invitation. Gate both on a confirmed email.
- [ ] `createUser` with `email_confirm: true` (console and function, kept on purpose) lets a manager pre-create a confirmed login with a password they chose on any email that has no account yet, e.g. a prospective member's. It cannot take over an existing login, but the real owner of that email then can't sign up with it. Consider creating the account unconfirmed and sending the invite/reset link instead.
- [ ] `create_org_with_owner` was missing from `supabase/migrations/` (production only); `20261210083338` now carries its definition. Check for other production-only functions with `supabase db diff` once a local stack is available.
- [x] **2026-12-10** `link_staff_account_by_email` now refuses an auth user that belongs to a member as well as one that is already staff (migration `20261210083338`). A person who is both staff and a member of the same gym with one email has to be linked by signing in to the console themselves.
- [ ] Still open from the same review: `email` and `role` stay client-writable on `staff` (RLS bounds them; the email of a LINKED row is now frozen for everyone but its holder by `staff_guard_linked_identity`, and the account check covers a changed email). Supabase's default `TRUNCATE` grant on `staff` and other tables is in the open schema-wide item above.

- [x] **2026-12-09** SIM send pacing: Ncell blocked the gym SIM (`+CMS ERROR: Network out of order` on every send from 16:25) after ~32 SMS in 10 min. Owner settings send gap (30 s) + pause after a network refusal (30 min); fw 8266-1.3.0; migration `20261210051000`; docs/sms-modem.md "Send pacing".
- [x] **2026-12-09** Flashed fw 8266-1.3.0 to the women-gate board over USB: heartbeat gives gap 30 s / pause 30 min, the held SMS to 98xxxxx125 went out with a delivery report (Ncell block lifted by 20:47).
- [ ] Women-gate first boot after the 1.3.0 USB flash printed `[sync] starting` hundreds of times with nothing between (seen once in a serial capture; the next boot was clean). Watch for a sync loop.
- [ ] Opening the women-gate USB serial port resets the board (DTR/RTS toggle on macOS despite dtr/rts False): read logs over the web page or OTA-era tools instead, or add a reset-free reader.

- [ ] **2026-12-09** `renewal_requests` (and likely other tables) still carry Supabase's default TRUNCATE grant to anon/authenticated; TRUNCATE bypasses RLS. Revoke across the schema.
- [ ] **2026-12-09** Advisor: `unconvert_visitors_of_deleted_member()` is executable by anon (security definer).
- [x] **2026-12-08** Women-gate relay is low-trigger: fw 8266-1.2.1 drives it open-drain; door opens on taps.
- [x] **2026-12-08** Settings -> Notifications: "Send now" for renewal, dues, birthday, visitor follow-up (owner; skip-or-include recently reminded). Tested: `supabase/tests/send_now.sql`.
- [ ] Women-gate ESP8266 still OOMs (~4.4 KB heap under TLS; SIM init alloc fails) and reboots every few minutes. Serialise SIM work with TLS calls or shrink buffers.
- [x] **2026-12-08** SIM-only SMS: an enabled SIM modem counts as a way to send (`org_can_send`); no paid gateway required. Migration `20261208140000_sim_only_sms`.
- [x] **2026-12-08** Women-gate ESP8266 sync OOM: `SYNC_PAGE_LIMIT` 100 → 25 (flashed OTA, 81 cards).
- [ ] Women-gate board reboots when the SIM transmits (registration, SMS) — suspected 5 V brownout; confirm on serial (reset reason) and fix power (cap at SIM, short thick wires).
- [ ] Run `supabase/tests/sim_only_sms.sql` against a DB (not run yet; manual test passed).
- [x] **2026-12-18** A member's number is not a visitor: desk/Flutter inserts (and moving a visitor onto a member's number) are refused by trigger `visitors_refuse_member_phone` (23505, hint `visitor_is_member`, detail = member id); the console toasts "Already a member: <name> (<code>)" with Open. Left/archived members and app bookings are not refused. "Already members" tab: 14-day window moved into `visitor_member_matches(p_joined_since)` before the one-per-visitor pick. Migration `20261218140000_visitor_is_member`; gate `supabase/tests/visitor_is_member.sql`.
- [ ] Flutter staff app: map hint `visitor_is_member` on a visitor insert to "Already a member" + open the member (details = member id).
- [x] Settings: route-based tab bar (General, Notifications, Fees, Gym schedule, Devices) in a shared `settings/layout.tsx`, role-filtered; replaces the link cards and per-page back links.

### Custom staff roles and permissions (2026-12-10)

Roles built on a base role (the ceiling); permission keys narrow inside it. Model in `PLANNING.md` §4.

- [x] Schema: `permissions` catalogue, `staff_roles`, `staff_role_permissions`, `staff.role_id` (synced to `staff.role`), `has_permission`, `get_my_permissions`, `save_staff_role`. Migrations `20261210100000`, `100200` (phone.reply), `100300` (staff.edit guard on staff rows), `100400` (delete fallback, case-insensitive names), `100500` (org delete no longer blocked by built-in roles), `100600` (`role_id` column grant).
- [x] Guard swap: console pages and Server Actions check permission keys (`requirePermission`) instead of fixed role lists.
- [x] Users & Roles UI: Team → Roles (create/edit/delete, permission matrix by group), role picker on invite and staff edit.
- [x] RPC guards: `has_permission` checks in the money, membership, messaging, PIN and card-numbering RPCs (migration `20261210100100`).
- [x] Gate: `supabase/tests/staff_permissions.sql` in `db:test`.

- [x] 2026-12-17: custom roles are a free mix of permissions with a derived access level; managers edit the roles below theirs; the trainer view works on any role (migration `20261217100000`).
- [x] 2026-12-17: staff form activates directly with a password; invited people listed first with Activate and Copy invite.
- [x] 2026-12-18: staff trash -- move to trash (soft delete, signs them out), restore, owner-only delete forever for people with no history (migration `20261218100000`).
- [ ] The gym has no email gateway, so staff invite emails are always skipped. Set one up in Settings -> Notifications or keep using Activate.

Discovered follow-ups:

- [ ] Flutter staff app: read `get_my_permissions` instead of `_capabilitiesByRole` (`lib/features/staff/staff_capabilities.dart`).
- [ ] Per-person permission overrides — not wanted for now (decided 2026-12-10).
- [x] `register_member` sells through `renew_membership`, so a role without `payments.collect` cannot register a member with a sale. Resolved 2026-12-10: /members/new hides the sale step without `payments.collect` and `createMember` refuses sale fields; registering without a sale still works.
- [ ] Money writes are gated per key only through the RPCs. Direct PostgREST writes to `payments` / `memberships` / `invoices` need *any* money permission (restrictive policies, `has_money_permission()`, 20261210100800), not the specific one -- a role with only `memberships.freeze` could still insert a payment row by hand. Full fix: make record/renew/refund/reverse/freeze/cancel/adjust SECURITY DEFINER with their own org/branch/role checks and revoke direct insert/update on the three tables from `authenticated`. Re-run every money gate after.
- [ ] Keys still enforced only in the app (RLS checks the base role): `members.edit`, `checkin.use`, `classes.book`, `visitors.manage`, `cards.*`, `announcements.send`, `settings.*`. Same RPC/restrictive-policy treatment when needed.
- [ ] Flutter: custom-role staff see buttons for their full base role and get a generic 42501 from guarded RPCs until the app reads `get_my_permissions`.
- [x] `invite_member_to_app`, `handle_renewal_request` and the phone RPCs are permission-guarded (20261210100700).
- [ ] Not yet permission-guarded in the DB (still base-role only): card designer RPCs (cards.designer), class/plan RPCs.
- [x] RLS policies on `staff_roles` / `staff_role_permissions` wrap `has_permission()` as an initplan (20261210100700).
- [ ] Pre-existing broken gates: `front_desk.sql` calls `in_gym_now(uuid)` (now `uuid[]`); `member_pin_login.sql` expects no triggers on `member_pins` (Forgot PIN added `member_pins_close_reset`).
- [ ] Redeploy the `staff-password-reset` Edge Function (source now checks `staff.edit`). Needed before any custom manager role without `staff.edit` is relied on from Gym Tross.
- [ ] **Security, pre-existing:** `jwt_is_owner()` / `jwt_can_serve_members()` return NULL (not false) for a token with no staff role, so `if not ...() then raise` lets a members'-app login through in `set_card_stock_status`, `link_card_stock_uid`, `clear_unassigned_card_scans`, `phone_set_opt_out` and `book_class_session` (booking another member). Fix: `coalesce(..., false)` in both helpers (no RLS policy negates them), plus a member-token gate.
- [ ] Browser check of Users & Roles as owner + a narrowed front-desk role (not done 2026-12-10: no browser session).

### App visit bookings: guest "Book a visit" in the members' app, console side (2026-12-07)

A signed-out person books a visit from the app; it lands on the Visitors list as a row with
`source = 'app'`. **No SMS of any kind until the desk taps Arrived** (owner decision): not the
welcome, not the follow-ups, not visitor announcements. Spec:
`../logfitness_membership_flutter/docs/superpowers/specs/2026-12-07-guest-marketing-home-design.md` §3, §4, §6.
Branch `feat/visit-requests`.

- [x] Migrations `20261207100000` … `100300` (applied): `visitors.source` ('desk' | 'app') + `arrived_at`,
      `public_visit_days` / `public_visit_request` (service role only: bookable days, 24 h per-phone dedupe, 30/org/hour cap),
      un-arrived bookings excluded from the welcome trigger, daily follow-ups and announcement audiences, `mark_visitor_arrived`;
      `100300`: `visitor_message_target` refuses an un-arrived app booking, so by-hand sends (preview / `send_visitor_notification`, which Gym Tross calls) are refused in Postgres too.
      Gate `supabase/tests/visit_requests.sql` (now in `npm run db:test`)
- [x] Edge Function `visit-request` (`verify_jwt: false`): `GET ?org=` / `POST {action:"days"}` list the bookable days, a POST books; per-IP 60 reads + 5 bookings an hour
- [x] Console Visitors: "App" badge; an un-arrived booking reads "Wants to visit {date}" ("Wanted to visit" once the day has passed); Source filter "From app" lists soonest day first
- [x] Row action **Arrived** (owner, manager, front desk) calls `mark_visitor_arrived`: visit dated today, new -> contacted, welcome SMS if the rule is on
- [x] "Send welcome SMS" / "Send message…" are hidden for an un-arrived booking; the console actions and Gym Tross are refused by the database itself (`100300`)
- [x] Staff-only match hint on app rows: "Matches member M00xxx" (links to the member) and "Visited before" -- looked up by normalised phone, only on this staff page, never on a public path
- [x] Under "From app": waiting bookings first (soonest day first), then arrived ones, latest arrival first
- [x] Sidebar badge on Visitors: app bookings with status `new` in the branch scope
- [ ] Walk it in a browser as staff (not done when built: no console login in the build session): book from the app, see the badge + row + hint, tap Arrived, confirm the welcome SMS is queued only then
- [ ] Live toast + realtime for new app bookings like `RenewalLiveAlerts` (the badge refreshes on navigation only); no migration adds `visitors` to the realtime publication
- [ ] A booking nobody turns up for stays `new` and keeps counting in the badge until the desk marks it "Not joining" -- decide whether the badge should count only today and later
- [ ] Dashboard card for un-actioned bookings (spec §4 allows badge + filter only; skipped)

- [ ] **Client-IP rule in `public-balance` and `member-login` is ineffective.** Both key their per-IP window on the *last* `x-forwarded-for`
      hop, which was Supabase's proxy appending the caller. That last hop is now a rotating proxy address (13.248.105.40-46); the caller is the
      two entries before it, so each window is split about seven ways and never trips. `visit-request` keys on `sb-forwarded-for` (set and
      overwritten by Supabase's gateway), then `cf-connecting-ip`, then the last hop as a last resort -- port `clientIp()` from
      `supabase/functions/visit-request/index.ts` to both and redeploy. (The DB-side lockouts and caps are the real backstop, so nothing is open today.)

### Women-side gate lock, ESP8266 fw 8266-1.0.0 (2026-12-06)

Second door, same branch, any valid member (no backend change). Screenless ESP8266 sketch in
`firmware/door-lock-8266/` speaking the same `rfid-check` / `rfid-sync` protocol as the ESP32 reader
(logic ported from fw 1.4.2: cache-first, offline queue, backoff, RC522 health, daily reboot, OTA 8266, web page).

- [x] Sketch + `config.h.example` + README (wiring: relay on D1 = boot-safe pin)
- [x] Compiles (esp8266 3.1.2, 160 MHz, 4M2M): RAM 46 %, flash 45 %
- [x] Bare NodeMCU on the bench: WiFi (-79 dBm at desk), NTP, HTTPS to `rfid-sync` answers (401 with placeholder key), heap 39 KB after TLS
- [ ] Register "Women Gate" reader in console (Settings -> Devices), put the key in `config.h`, re-flash
- [ ] Wire RC522 + relay + Tiny RTC (LIR2032 or remove charge diode) + exit button; check `[rc522] version 0x92`, sync N cards
- [ ] Door test: valid card opens < 0.5 s, expired card stays shut, attendance row "Device · Women Gate", WiFi off -> cache opens + queue uploads, reboot does not click the relay, one OTA update
- [ ] Measure WiFi RSSI at the actual gate (Front Desk sits at -85 dBm; add an extender if worse than -80)

### SMS single route, no fallback (2026-12-10)

A welcome SMS went to Sparrow (no token -> skipped) because the SIM was off for a minute,
and "Send again" never returned a row to the SIM. Owner decision: one route per gym, no
fallback. Contract: `docs/sms-modem.md` § Routing. Migration `20261210010000_sms_single_route`.

- [x] Org settings `sms_route` ('sim'|'gateway'), `sms_retry_max` (1..10, default 4), `sms_give_up_hours` (1..72, default 24) via `set_org_setting` (owner only, 22023 range checks)
- [x] `sms_route(org)` (staff-callable, security invoker, null for another org), internal `sms_retry_max`, `sms_give_up_hours`, `sms_retry_backoff` (1/5/15/60 min), `sms_error_is_permanent`
- [x] Backfill: derived `sms_route` written into every existing org's settings
- [x] `notification_messages.retry_window_started_at` (backfilled from created_at)
- [x] `sms_left_for_sim` = route is sim; `send_notification_batch` never takes a SIM-route SMS; `sms_sim_only` kept as a wrapper; `org_can_send` follows the route
- [x] `sms_modem_claim`: route sim, attempts < sms_retry_max, inside the give-up window; stops reading `fallback_after_min` / `max_sim_attempts`
- [x] `sms_modem_report` failure: permanent error -> failed at once; else failed after sms_retry_max; else requeue with backoff
- [x] `reap_notification_responses`: SMS use sms_retry_max + SMS backoff (email/Viber keep 4 tries, 5/25/125 min); stale SIM rows back off or fail, never fall back
- [x] `sweep_sms_give_up()` (invalid number + give-up window), called at the start of every batch
- [x] `retry_notification` resets tries, route, provider, device, delivery fields and the give-up window
- [x] Tests: new `supabase/tests/sms_single_route.sql` (in `db:test`); `sms_modem.sql`, `sim_only_sms.sql` updated for no fallback
- [x] `docs/sms-modem.md` routing section rewritten; `lib/types/database.ts` hand-updated
- [x] Console: route / retry / give-up controls in Settings -> Notifications (UI workstream)
- [x] Settings -> Notifications split into Sending / Automatic messages / Wording tabs (`?tab=`); on/off switches and inline fields save on their own (toast, revert on error); credentials keep Save
- [x] Message log + Announcements banner follows the route (SIM not set up / offline since / never seen; gateway not connected)
- [x] Review fixes: give-up clock starts at the send time (`20261210020000`, `20261210030000` trigger), rows over a lowered `sms_retry_max` fail as "Gave up after N tries", retry fields save one key each, banner for a SIM never seen
- [ ] Drop `sms_modems.fallback_after_min` / `max_sim_attempts` and their `update_sms_modem_settings` parameters once the console no longer sends them

### SIM800L SMS gateway on the women-gate board, fw 8266-1.1.0 (2026-12-06)

SIM first, paid gateway as fallback, owner-only control. Contract: `docs/sms-modem.md`.
Wiring: `firmware/door-lock-8266/wiring.pdf`.

- [x] Backend: `device_sim` provider, `sms_modems`, `device_commands`, routing in `send_notification_batch`, device RPCs, Edge Function `sms-modem`, gate test `sms_modem.sql`
- [x] Security: owner-only modem control and key rotation; enabling a modem replaces the key; row lock against the rotate/enable race
- [x] Console: SMS routing card (status, settings, Restart SIM / balance / test SMS), Via column + filter, SIM modem toggle with new-key dialog
- [x] Firmware 8266-1.1.0: AT engine, PDU GSM-7/UCS2 multipart, heartbeat/claim/report, SIM restart, network time, local SIM page; flashed to bench board
- [ ] Hardware: buck set to 4.0 V, wire per `wiring.pdf`, SIM PIN lock off, NET LED blinks every 3 s (2G registered)
- [ ] Owner registers "Women Gate", turns SIM modem on, flashes the new key
- [ ] First real SMS: local Test SMS, console "Send test SMS via SIM", a reminder shows "Via SIM"; unplug SIM -> falls back to the paid gateway after 10 min
- [x] Phone (2026-12-06): inbound SMS, call log, call forwarding, delivery reports, STOP/START opt-out. Migrations `20261206130000`..`130300`, Edge Function `inbound` op (node-pdu), gate `sms_phone.sql`, console `/phone` (Messages / Calls / Settings), fw 8266-1.2.0
- [ ] Flash fw 8266-1.2.0 (board does not boot: D4 held LOW at power-on -- check SIM TXD/RXD wires are not swapped, divider belongs on D2; add 10 kΩ D4 -> 3V3)
- [ ] Real SIM: text the SIM -> shows on Phone; call the SIM -> logged + forwarded after N s; SMS to own phone -> Delivered ✓✓; STOP -> opted out + confirmation
- [ ] Check +CDS / +CMGR PDUs from NTC/Ncell include the SMSC prefix as node-pdu expects

### RFID reader fw 1.4.1: read reliability, auto reboot, OTA (2026-11-27)

- [x] RC522 health check every 10 s (version, antenna, gain) + 5-min idle refresh + max gain
- [x] Read a new card during the result screen
- [x] Auto reboot schedule (off/daily/weekly + hour) and Reboot now on the web page
- [x] WiFi firmware update (ArduinoOTA, port 3232, password = WEB_PASSWORD)
- [x] Flashed to the Front Desk reader over USB, OTA update verified (2026-11-27)
- [x] Door QR defaults to OFF until the member app ships; toggle on the web page / keypad menu
- [ ] Watch "Repairs since boot" on the web page for a few days: climbing count = power problem (supply / capacitor)
### Cards in use + Freezes summary (2026-12-02)

- [x] View `member_card_holders` (member + live card + printed number if any; `card_kind` printed / old / none; current members without a card included). Cross-tenant assertion in `member_spine.sql`.
- [x] Cards screen: "Cards in use" tiles (with a card, old, current without card, staff) + Cards in use / Printed stock views.
- [x] Freezes tab summary panel (total days, freezes on record, right now).
- [ ] Old unnumbered cards (55 on 2026-12-02): swap for printed cards as members come in, or link each old chip into `card_stock` if they get numbers.

### Freeze with a resume date, auto-unfreeze, freeze history (2026-12-02)

- [x] `memberships.frozen_until` (resume date; null = legacy open-ended freeze) + check `frozen_until > frozen_on`.
- [x] `freeze_membership(p_membership_id, p_notes, p_frozen_until)` -- resume date after today, at most a year out; returns `days`. `unfreeze_membership` clears `frozen_until`.
- [x] `sweep_membership_expiry()` unfreezes on the resume date first, crediting exactly `frozen_until - frozen_on` (a late sweep never over-credits); returns `unfrozen`. Cron unchanged (02:00 NPT).
- [x] `membership_freezes` history (RLS staff read own org; no client writes), written by trigger `memberships_record_freeze` on freeze / staff unfreeze / auto unfreeze / cancel. Backfilled the 6 freezes running on 2026-12-02; earlier freezes survive only as `frozen_days`.
- [x] Console: freeze dialog with 3 / 7 / 14 / 30 day chips + resume date, live day count and new end date; panel shows "Frozen N days, M left" + Resumes; new **Freezes** tab (total frozen days, per-freeze rows, `?tab=freezes`).
- [x] Gate: `supabase/tests/member_spine.sql` freeze block (bounds, auto-unfreeze, early unfreeze, history rows, direct-write refusal, cross-tenant read).
- [x] Flutter staff app parity: freeze still calls the 2-arg form, which now books 7 days (2026-12-09).
- [ ] Member app / balance page could show "Frozen until <date>".

### Freeze capped at 7 days + owner switch (2026-12-09)

Members were stretching paid months with long freezes.

- [x] `freeze_membership` refuses a resume date more than 7 days out; the 2-arg call (no date) is booked for exactly 7 days instead of open-ended. Migration `20261209120000_freeze_seven_days`.
- [x] `orgs.settings.freeze_enabled` (boolean, absent = on) via `set_org_setting`; `freeze_membership` refuses while it is false. Running freezes unaffected.
- [x] Console: freeze dialog is a fixed 7 days (no chips, no date picker); Settings > Preferences "Allow freezing memberships"; Freeze button / row menu item hidden when off.
- [x] Gate: `member_spine.sql` freeze block updated (8-day refusal, 2-arg = 7 days, switch off refuses).
- [ ] Flutter staff app: hide Freeze when `freeze_enabled` is false and show "7 days" (the RPC already enforces both).

### Freeze as a plan perk, once per membership (2026-12-09)

Plan: free freezes defer renewal cash (live: 10 freezes, 60 days, about Rs 5,180 deferred), so freeze now comes with longer plans.

- [x] `membership_plans.freeze_days` (0..30, default 0). Backfill: time plans under 90 days 0, 90-179 7, 180-364 15, 365+ 30; packs 0. Migration `20261209130000_plan_freeze_days`.
- [x] `freeze_membership` refuses plan `freeze_days = 0`, a second freeze of the same membership, and more than min(7, freeze_days) days; the 2-arg call books min(7, freeze_days).
- [x] Plans form: "Free freeze days" (time plans). Member panel offers Freeze only when eligible, with the plan's length.
- [x] Seed: Quarterly 7, Annual 30, Monthly/PT 0. Gate: `member_spine.sql` (0 refuses, 3-day cap, once per membership).
- [ ] Run `npm run db:test` with `SUPABASE_DB_URL` (in-session: `freeze_rules.sql` and the member_spine freeze section ran rolled back against the live DB).
- [x] Members list row menu hides "Freeze membership" unless `member_overview.freeze_available > 0`.

### Freeze edge cases + freeze line (2026-12-09)

- [x] `memberships.freeze_days` copied from the plan at sale (BEFORE INSERT trigger) and guarded by `guard_membership_immutability`: editing a plan never changes a sold membership. Migration `20261209140000_freeze_edge_cases`.
- [x] `membership_already_frozen(id)` counts `frozen_days > 0` (freezes before 2026-12-02 left no history row) and ignores 0-day same-day mistakes; `membership_freeze_allowance(id)` is the one definition (RPC, `member_overview.freeze_available`, Flutter).
- [x] Queued renewal moves with the freeze: `unfreeze_membership` and `sweep_membership_expiry` shift the member's `upcoming` memberships starting after the frozen one's old end date (was an overlap that ate the frozen days).
- [x] Console: member panel "Freeze" line (N days available / Used: N days, date / Not on this plan / Turned off / once it starts); plans table Freeze column; sell/renew pickers show "7-day freeze".
- [x] Gate: new `supabase/tests/freeze_rules.sql` (in `db:test`); member_spine freeze block updated.
- [ ] With a renewal already queued, `member_overview` picks the upcoming row as current, so the panel hides Freeze for the active membership (pre-existing current-membership choice). Freeze before renewing, or teach the panel to offer the active row.
- [ ] Unfreeze shifts queued renewals the caller can update under RLS; a renewal sold at a branch the front desk does not work stays put. Rare; move the shift into a security definer helper if it shows up.
- [ ] Later, if wanted: paid freeze beyond the free days (charge + invoice + payment RPC).

### Invite to the app (2026-12-09)

Spec `docs/superpowers/specs/2026-12-09-app-invite-design.md`, plan `docs/superpowers/plans/2026-12-09-app-invite.md`.

- [x] DB: `invite_member_to_app` (new PIN + SMS/email invite; formats page / ios / android / custom), `app_invite_preview`, events `app_invite`, `app_invite_ios`, `app_invite_android` with en/ne defaults, `{{pin}}` required and standing alone, no `{{pin}}` in subjects, custom text cannot type links, rendered body must hold the whole PIN under 1000 chars. Migrations `20261210050000`..`050300`.
- [x] PIN rules generalised (`notification_carries_pin`): invites hidden from staff until final, scrub of 6+ digit runs in body and subject, Phone page mask, no re-queue.
- [x] Org settings `app_ios_url` / `app_android_url` / `app_download_url` (owner, https); `public_app_links(slug)` for download pages; bucket `app-builds` (public read, owner write under `<org_id>/`).
- [x] `members.app_invited_at/_via`, `app_first_login_at/app_last_login_at`; `member-login` stamps sign-ins (v4 deployed).
- [x] Console: invite dialog (format, channel, live preview, QR, masked destination), Mobile app status, Wording rows, Settings → Member app (APK upload / links / download page), public `/get-app/[slug]`.
- [x] Gate: `supabase/tests/app_invite.sql` (MCP rollback trick).
- [x] Android APK + download page link for LOG: APK is a GitHub release (`releases/latest/download/lord-of-gyms.apk` on the public membership repo), download page `https://lordofgyms.com/app` (2026-12-09).
- [x] Bulk invite (owner/manager) from the Members page: who = not on the app yet / all active; skips anyone invited in the last 7 days and members with no contact; same formats and preview. `app_invite_bulk_count`, `invite_members_to_app_bulk`, migration `20261210050800`, gate `supabase/tests/app_invite_bulk.sql` (2026-12-09).
- [ ] Bulk invite runs in one request (fine for LOG's ~65); past a few hundred members move it to a background job.
- [ ] Browser check of the invite dialog and Settings → Member app; a real invite SMS on the SIM.
- [ ] Settings notifications save action maps every check_violation to the gateway-URL message; make it return the DB message (template editor pre-validates invite rules for now).
- [ ] Staff Flutter app: `NotificationEvent` enum lacks `pin_reset` and the three invite events; a saved invite template may break its template list.
- [ ] Old `invite_member(uuid, text)` RPC is unused now; drop it later.

### Forgot PIN / PIN reset requests (2026-12-09)

Spec `docs/superpowers/specs/2026-12-09-pin-reset-design.md`, plan `docs/superpowers/plans/2026-12-09-pin-reset.md`.

- [x] `pin_reset_requests` (one pending per member, staff read at reachable branches, realtime, TRUNCATE revoked) + `notification_event` `pin_reset`. Migrations `20261209150000`..`150100`.
- [x] `public_pin_reset_request` (service role; same answer for unknown members; org cap 30/h; auto-send once per member per 24 h), `send_member_pin_sms`, `handle_pin_reset_request`, close-on-new-PIN trigger, `set_org_setting('pin_reset_auto_sms')` owner-only. Migration `20261210040000`.
- [x] PIN never stays readable: pin_reset rows hidden from staff until final; body scrubbed on sent/skipped/cancelled/failed; Phone page readers mask it; a scrubbed PIN SMS cannot be re-queued; texted PIN keeps `lock_level`. Migrations `20261210040001`..`040003`.
- [x] Edge Function `pin-reset` (verify_jwt false, per-IP 5 asks/h + 60 junk/h, ≥1.2 s reply floor). Deployed v2, prod smoke ok.
- [x] Console: Member requests page "App PIN resets", badge, dashboard card, live toast; member PIN dialog "Send new PIN by SMS"; Settings toggle.
- [x] Gate: `supabase/tests/pin_reset.sql` (run via MCP rollback trick).
- [ ] Browser check of console screens with a seeded request (not done by the build).
- [ ] Members' app 1.2 with the Forgot PIN sheet (branch `feat/pin-reset` in `logfitness_membership_flutter`) after 1.1 clears review.
- [ ] If abuse shows up: keep the old PIN valid until the texted one is first used (pending PIN in `member_pins`, promote in `verify_member_pin`).
- [ ] `phone_thread` / `phone_conversations` were patched in place to mask PINs; any future redefinition must keep the `pin_reset` mask.

### Gym schedule, attendance calendar, renewal read (backend B1, 2026-11-09)

- [x] `org_holidays` (RLS: staff read own org; audited) + `add_org_holiday(p_on_date, p_name)` / `remove_org_holiday(p_id)` (owner/manager only).
- [x] `orgs.settings.weekly_off` via `set_org_setting('weekly_off', '[6]')` (int array 1..7, deduped+sorted; owner or manager).
- [x] `my_attendance_calendar(p_year, p_month)` and `my_renewal_request()`; `renewal_requests` added to `supabase_realtime`.
- [x] Gate `supabase/tests/attendance_calendar.sql` (in `db:test`); `lib/types/database.ts` regenerated.
- [x] **Fixed:** `set_org_setting` null-unsafe owner guard let a member principal change org settings (`20261109130100`).
- [ ] Console: Settings "Gym schedule" section (workstream C). Calendar UI in the Flutter app (E2).
- [ ] Past freeze periods can still show red in `my_attendance_calendar` (only the *current* freeze is neutral). The freeze-period table now exists (`membership_freezes`, 2026-12-02); the calendar still has to read it.
### Door-display QR check-in, backend (built 2026-11-09; firmware 1.4.0 + member app pending)

The reader's OLED shows a QR that rotates every 30 s; the member scans it in the app, `member_door_check_in` runs the same allow/deny rules as a card tap, records a `qr` visit and queues an unlock that the reader fetches with `rfid-poll`. Protocol (code formula, test vector, JSON shapes): `firmware/rfid-check-in/README.md` "QR protocol". Migration `20261109131000_door_qr.sql`.

- [x] `devices.qr_id` (per-org unique, auto-assigned) and the per-device HMAC secret. **Deviation:** the secret is in `device_qr_secrets` (RLS on, no policy, no client grants), not a `devices.qr_secret` column -- `update_device()` returns `to_jsonb(devices row)`, the audit trigger copies inserted rows and `devices` is granted wholesale to `authenticated`, any of which would leak it to a front-desk user. `rotate_device_key` rotates the secret too.
- [x] `door_qr_code(secret, qr_id, window)`, `door_member_tap` (member half of `rfid_check_in`, extracted unchanged), `member_door_check_in`, `device_unlock_requests`, `door_qr_failures`, `rfid_poll_unlock`, `rfid_qr_config`.
- [x] Edge: new `rfid-poll`; `rfid-sync` gains opt-in `GET ?qr=1` (the plain GET is still the text card list, byte-identical).
- [x] Gate `supabase/tests/door_qr.sql` (in `db:test`); `staff_cards.sql`, `rfid_check_in.sql`, `rfid_offline_sync.sql`, `staff_cards_offline.sql`, `card_stock.sql` re-run green. `scripts/door-qr-sim.mjs` + a throwaway prod fixture proved scan -> poll once -> poll null, stale code, expired member.
- [ ] Firmware 1.4.0: draw the QR, derive the code, fetch the secret, poll `rfid-poll` (agent D).
- [ ] Member app scan screen (agent E3).
- [ ] Console: show a device's `qr_id` in Settings -> Devices (the column is staff-readable, not secret); a "Rotate QR secret" action separate from the key if wanted.
- [ ] A photo of the screen replayed within ~60 s still opens the door (rotating code is not proof of presence); mitigations are opening hours, one visit per day, the 20 s unlock window and the per-member throttle.
### Console: renewal alerts and gym schedule (2026-11-09, workstream C)

- [x] Sidebar badge on Members (pending renewal requests, branch-scoped via the header cookie); `countPendingRenewalRequests(branchIds)`.
- [x] Dashboard "Renewal requests" card (newest 5 + View all).
- [x] Live pop-up (`components/renewals/renewal-live-alerts.tsx`): Realtime INSERT/UPDATE on `renewal_requests`, toast + `router.refresh()`, 45 s polling fallback. **Not verified in a browser against live data yet.**
- [x] Settings -> Gym schedule (`/settings/schedule`): weekly days off + holidays, owner/manager.
- [ ] Regenerate `lib/types/database.ts` after the schedule migration merges, then drop the narrow local client types in `lib/db/org-schedule.ts`.

### Member app backend: PIN login and member self-calls (decided 2026-11-09)

The members' app (`../logfitness_membership_flutter`, LOG-branded, separate from Gym Tross) signs members in with **printed card number or phone + a PIN staff set**. Full contract in that repo's `PLANNING.md` §4–5; its `TASKS.md` Phase 0 is the same list. The PIN belongs to the member, not the card (cards are reusable stock). Gym Tross keeps its member shell and `current_member()`'s signature until the new app ships.

- [x] Spike: `member-login` can create a synthetic never-mailed auth user (`m-<member_id>@members.invalid`) linked via `members.auth_user_id` and mint a session; confirm GoTrue accepts it, `link_member_account` cannot adopt it, the access-token hook stamps the member claims, and `accepted_at` stays null (`members_accept_requires_invite`). **Done 2026-11-09:** `.invalid` domain accepted; `generateLink({type:'magiclink'})` + `verifyOtp({type:'magiclink', token_hash})` on an anon client returns a real session; hook stamps `org_id`/`member_id`/`branch_ids`; `accepted_at` untouched.
- [x] `member_pins` (bcrypt hash, `failed_attempts`, `locked_until`; RLS on, no client write) + `verify_member_pin` (service_role only; dummy hash when no PIN; 5 failures → 15 min lock).
- [x] `set_member_pin` / `clear_member_pin` (desk+, branch-scoped, audited without ever logging the PIN; generated PIN returned once; reset clears the lock and revokes the member's sessions). **Not done:** revoking the member's existing sessions on reset (a stolen refresh token outlives a PIN reset) -- add an admin sign-out in a follow-up.
- [x] `member-login` Edge Function (`verify_jwt` off): 1–4 digits = card number, 7+ = phone; org from build config; one generic `invalid`, plus `locked` / `rate_limited`; per-IP window on the **last** `x-forwarded-for` hop; per-org attempt ceiling in Postgres. **Deviation:** the per-org ceiling is in-memory (300 FAILED verifications per 10 min, best effort per instance; successes never counted), not in Postgres; the DB lockout (15 min doubling per repeat lock, capped about 16h, via `member_pins.lock_level`) is the real backstop. `member-login` only signs in synthetic member users (never an email-invited or staff-linked auth user); `set_member_pin` refuses a member whose auth user is a staff login (`20261109120100_member_pin_hardening.sql`).
- [x] Gate `supabase/tests/member_pin_login.sql` (lockout, reissued card, archived/left, 3- vs 7-digit ambiguity, cross-org, grants).
- [x] **PIN is exactly six digits (2026-11-09).** `set_member_pin` rejects anything but `^[0-9]{6}$` ('A PIN is exactly 6 digits', `check_violation`; migration `20261109140000_member_pin_six_digits.sql`); `member-login` answers 400 for a pin that is not exactly 6 digits (deployed v3); console custom-PIN input is 6 digits; gate updated (5-, 7-digit rejection). Existing PIN hashes untouched (only Maya M00094 has one, 6 digits).
- [x] Console: PIN controls on `/members/[id]` and the `/cards` row. **Done 2026-11-09** (`feat/console-member-pin`): "Member app PIN" card (status, Generate new PIN shown once in a dialog, Set custom PIN, Remove PIN) and a compact PIN button on assigned `/cards` rows, one shared client component. Not yet clicked through against the live database.
- [x] `my_card()` (additive) and member-callable `request_renewal(p_phone, p_note)` reusing `renewal_requests` rules. Shared internal `file_renewal_request` (not yet used by `public_renewal_request`; fold that in later).
- [x] Verify `attendance_snapshot` is callable by a member token for their own id only. Works as is for a member JWT (own id returns a row, any other id returns none) -- no `my_snapshot()` needed.
- [ ] Verify the FCM send path of `push-fanout` end to end (Firebase project for the member bundle id, `FCM_SERVICE_ACCOUNT_JSON`).
- [ ] After the member app ships: decide the fate of `invite_member` / `link_member_account` and the console "Invite to app" action.

### Random-token balance links for card QRs (2026-11-11)

The QR used to carry the printed number (`?card_no=0004`), so anyone could walk
0001..9999 and read every member's masked name/plan/days left. It now carries a
per-card random token (`?c=0004_k3x9q2mf`) and the public path finds a card by
token only. Hard cut (nothing printed). Branch `feat/card-qr-token-links`
(saas + web).

- [x] Migration `20261111100000_card_qr_token_links.sql`: `new_card_token`, insert
      trigger + format/prefix check on `card_stock.qr_token`, 70 existing cards re-keyed,
      `create_card_stock_range` returns `cards[]`, `card_batch_qr_tokens` (owner/manager),
      `public_card_lookup_by_token`, token-keyed `public_card_balance` /
      `public_renewal_request` (integer overloads dropped), `set_org_setting` rejects `c=`.
- [x] Edge Function `public-balance` v4: `GET ?org=&c=`, `POST /renew-request {org, c}`;
      shape-checks the token; a bare `card_no` is a 400.
- [x] Designer: PDF QR carries each card's token; "Download again" refetches tokens;
      console `/balance?org=&c=` has no number box; `balance_url` setting refuses `c=`.
- [x] `logfitness_web` `/balance?c=`: token only, no number box, old `?card_no=` links
      show "Scan the QR on your card" and make no request.
- [x] Gates updated: `card_stock.sql`, `public_balance.sql`, `card_designs.sql`.
- [x] Balance page shows first name, phone hint (`98252xxxxx`) and last payment
      (migrations `20261111120000` + `120100`, web `balance-lookup.tsx`).
- [ ] Print a card from the designer (re-download 0001-0070) and scan it before printing a run.
- [ ] Open: single-card QR view/download (only the batch PDF makes QRs); rotating a leaked
      card's token (tokens are immutable; retire the card and print a new one); any staff can
      still read `qr_token` via RLS on `card_stock` (they hold the cards; revoke column select
      if that is ever not acceptable); desk lookup of a member from a scanned QR.

### Printed card numbers, public balance page, renewal requests, card designer (2026-11-08)

**Status 2026-11-09.** Built on `feat/card-stock-balance`. Live migrations:
`20261108100000_card_stock.sql` (+ `100010` hardening), `100100_renewal_requests.sql`
(+ `100210` scope), `100200_public_card_balance.sql`, `100300_card_designs.sql`
(+ `100301` fix). Gates `supabase/tests/card_stock.sql`, `public_balance.sql`,
`card_designs.sql` pass and are in `db:test`. Edge Function `public-balance`
deployed (`verify_jwt` off; see `supabase/functions/README.md`). Types regenerated.

- [x] `card_stock` / `card_batches`: one row per printed card (`NO. 0004`), chip uid,
      reserved `qr_token`, free/lost/retired; "assigned" derived from live
      `member_cards`/`staff_cards`. RPCs `create_card_stock_range`, `next_free_card_no`,
      `link_card_stock_uid`, `assign_card_stock_to_member` (delegates to
      `assign_member_card`), `set_card_stock_status`; view `card_stock_overview`;
      `member_overview.card_no`.
- [x] `/cards`: list, number a run, link chip (reader inbox or typed UID), lost/found,
      assign to member. Member profile: assign by printed number first; members
      search matches card numbers; list + profile show `NO. 0004`.
- [x] `renewal_requests`: one pending row per member; repeat within 10 min →
      `too_soon`; later repeat counted on the same row (first phone/note stand);
      next `memberships` insert closes it; `handle_renewal_request` (done/rejected),
      branch-scoped like the desk.
- [x] Public API: `public_card_balance` / `public_renewal_request` (service role
      only) → `public-balance` Edge Function (`GET ?org=&card_no=`,
      `POST /renew-request`). Masked name, plan, status, days left, ends on. No
      phone, dues or member code. Enumeration of card numbers accepted by decision
      (**reversed 2026-11-11**: token links, see the block above).
- [x] Console public page `app/(public)/balance?org=<slug>&card_no=` (outside the
      staff session; `/balance` in `PUBLIC_PREFIXES`); `/settings` → "Card balance
      link" (`orgs.settings.balance_url`).
- [x] lordofgyms.com `/balance` page in `logfitness_web` (branch `feat/balance-page`;
      env `NEXT_PUBLIC_BALANCE_API`, `NEXT_PUBLIC_ORG_SLUG`).
- [x] Card designer `/cards/designer`: template upload (private `card-templates`
      bucket), drag number + QR, CR80 / CR80+bleed, range → `card_stock` rows +
      batch, one PDF page per card (`pdf-lib`, vector QR), download again per batch.
- [x] Staff UI for renewal requests: `/members/requests` list, badge on `/members`,
      panel on the member profile with Done / Reject.
- [ ] LOG cutover: set `balance_url` = `https://lordofgyms.com/balance` on
      `/settings`; number the printed run on `/cards`; add the two env vars to the
      Vercel project of `logfitness_web` (Production + Preview) and redeploy;
      optionally set `BALANCE_ALLOWED_ORIGINS` on the Edge Function.
- [ ] Open: staff push on a new renewal request (`push-fanout` has no staff target);
      phone-number lookup on the balance page needs OTP; `qr_token` unused until a
      signed link is wanted; per-IP rate limit in the Edge Function is per-instance;
      A4 imposition (many cards per sheet) for the designer; Flutter parity
      (show `card_no`).

- [ ] **2026-11-06** Reader sync is a full download every interval. Fine for the
      current ~50 cards; at thousands of members it is many blocking pages and a
      full flash rewrite each time (the interval now grows with the list: 3 / 8
      / 15 min). A real delta sync ("cards changed since X") needs server-side
      change tracking, because dues, freezes and expiry are derived state spread
      over memberships and payments. Not designed; do it if a gym passes ~2,000
      cards.

### Web fixes (2026-11-02)

- [x] Members list: "Last payment" column (date + amount, refunds excluded) via `lastPaymentsForMembers`, one query per page.
- [x] Visitors: refuse a second log entry for a phone already in the log (`findVisitorByPhone`, matches with/without spaces and hyphens) -- field error on the phone input.
- [x] Visitor + member forms: typed text survives a refused submit (action echoes `values`; inputs use them as `defaultValue`). File input (photo) cannot be refilled by the browser.
- [ ] Duplicate-visitor check is app-level; add a DB unique index on `(org_id, normalized phone)` after existing duplicates are merged, to close the race between two simultaneous submits.

### Fees catalogue (2026-10-27)

Supersedes the fixed registration + card fee columns of 2026-10-26, which never reached a staff device and are dropped.

- [x] `20261027100000_fee_catalogue.sql`: `fees` (owner-managed; name, amount, `once`|`every_sale`, all plans or chosen plans, active), `membership_fees` (immutable per-sale snapshot of what each fee charged and took back off), `sale_fees()` (the one definition of the fee arithmetic), and the per-org switch `orgs.fee_catalogue_enabled` (default false).
- [x] `20261027100100_renew_membership_fee_catalogue.sql`: `renew_membership` charges from the catalogue when the org's switch is on, and exactly as before when it is off.
- [x] `20261027100200_drop_card_fee_columns.sql`: drops the four never-used card columns.
- [x] `20261026100100_plan_mix_counts_fees_once.sql`: `plan_mix` counted the joining fee twice.
- [x] `20261026100200_log_fitness_flyer_2026_10.sql`: LOG Fitness repriced to the October flyer (8 tiers); fee held as one 700 joining fee until the cutover.
- [x] Console: Settings, Fees (owner only); plan form/table show the plan's fees; sale forms quote from the catalogue; invoice and receipt fee lines and savings banner read `membership_fees`, with a fallback for sales that predate it.
- [x] `supabase/tests/fees.sql`.
- [x] `20261027100300_fee_policies_authenticated_only.sql`: the fees policies are `TO authenticated` like every other table's; without it an anonymous read errored instead of returning nothing.
- [x] `20261027100400_membership_fees_only_with_the_sale.sql`: a fee line can only be written for a membership created in the same transaction, which only `renew_membership` is. Before this any seller could add a fee line to an earlier invoice through the API (money was never affected; the printed lines were).
- [ ] **Cutover for LOG Fitness** (not applied; gate G2 below): create the fees, assign them, set `fee_catalogue_enabled = true`.
  - Registration fee 500 (once) and Card fee 200 (once) on the 8 flyer plans; "Registration and card" 500 (once) on `Cardio Only - 1 Month` only. Daily passes, other Cardio Only and PT plans carry nothing and print no fee lines.
  - Apply only once the new Gym Tross build is on every LOG Fitness staff device: an older build quotes price only against the catalogue. Rollback is `update orgs set fee_catalogue_enabled = false`.
  - Leave `membership_plans.signup_fee_paisa` and `orgs.standard_signup_fee_paisa` as they are: old builds and the rollback read them.
- [ ] Other orgs (Lord of Gyms, demo Everest): convert each distinct non-zero plan joining fee into a fee, then flip the switch. Confirm with Lord of Gyms first: its other plans stop printing off-pairs. Use Everest as the canary.
- [ ] Later cleanup: remove the legacy fee branch from `renew_membership`, default `fee_catalogue_enabled` to true, zero the legacy plan and org fee columns, only after every org is switched and a minimum app version exists.
- [ ] Pre-existing, unrelated: `supabase/tests/discount_reason.sql` cannot run over the MCP role (`must be owner of table invoices`); `supabase/tests/daily_collection_summary.sql` step 9b still expects the 300000 shortfall from before `adjust_membership_discount` re-priced the sale to 90000 (should be 270000).

- [x] **2026-09-27** "Reset password" on Suraj's row said "They have not signed
      up yet" although the table showed him Active. Deactivate -> Reactivate
      writes `active` without checking `auth_user_id`, so an invited row loses
      its "Awaiting signup" badge; and `link_staff_account()` only adopted
      `invited` rows, so Taru (signed up, reactivated row) could never link.
      Migration `20260927120000`: `link_staff_account()` adopts any unlinked
      row for the email; new `link_staff_account_by_email(p_staff_id)` lets an
      owner/manager do it for a colleague. `resetStaffPassword` now links an
      existing account or, when none exists, creates it with the chosen
      password (`auth.admin.createUser`, email confirmed) -- the dialog reads
      "Create account" on invited rows. Reactivate sends an unlinked row back
      to `invited`.

- [x] **2026-09-27** Nobody could recover a lost password: no forgot-password
      page, and no way for an owner to set one for a colleague. Two flows now.
      Staff page: "Reset password" on any row the actor may edit (hidden while
      `invited`, since no account exists yet) -- `resetStaffPassword` reads the
      target through RLS, applies the `assignableRoles` ceiling, then calls
      `auth.admin.updateUserById` through the new service-role client in
      `lib/supabase/admin.ts`. Login: "Forgot password?" -> `/forgot-password`
      (`resetPasswordForEmail`, same notice whether or not the address exists)
      -> `/auth/callback` (PKCE `exchangeCodeForSession`) -> `/reset-password`
      (`auth.updateUser`). `safeNext` moved to `lib/safe-next.ts` so the
      callback shares it.
- [x] **2026-09-27** Set `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` and the
      Vercel project (all environments). Until then the staff reset reports
      "Password resets are not configured on this server yet."
- [x] **2026-09-27** Add `https://<app host>/auth/callback` (and the localhost
      equivalent) to Supabase Auth -> URL Configuration -> Redirect URLs, or
      the reset email's link is refused. Confirm the reset email template is
      sent from the custom SMTP sender, not the Supabase default.

- [x] **2026-09-21** The dashboard showed shapes and no names, and the sidebar
      called every gym "Lord of Gyms". Four activity panels below the charts --
      recent payments, new and renewed memberships, recent visitors, and
      memberships expiring within seven days -- each row linking to its record.
      Payments and sales sit behind `canViewReports`; visitors and expiries are
      the call list every role works from. No new report functions: two
      PostgREST reads (`recentPayments`, `recentMemberships`) plus the existing
      `listVisitors` and `listMembers`. The sidebar subtitle now reads
      `orgs.legal_name`, carried on `current_staff()`
      (`20260921093000_current_staff_knows_the_registered_name.sql`).

- [ ] **2026-09-21** A sale entered a day late is dated the day it was keyed in.
      `members.joined_on` defaults to `org_today()` and nothing can override it,
      `invoices.issued_on` is set by `prepare_invoice_row`, and `payments.paid_at`
      is `now()` -- so a member registered this morning for someone who walked in
      yesterday joins today, and the cash lands in today's drawer. The membership
      start date is already settable (`register_member.p_start_date`), which makes
      the gap visible: the plan can start on the 14th while the member "joined" on
      the 21st. M00051 was corrected by hand (joined_on, issued_on and paid_at
      moved back one day, `payments_immutable` disabled for the one update) --
      a hand edit to financial rows is exactly what this project is built to avoid,
      so the desk needs a supported way to say when the sale actually happened.
      Decide the shape: a backdate-only date on registration, whether it carries
      the invoice and the payment with it, and who may set it.

- [x] **2026-09-21** The drawer sheet says more than one number. `/payments`
      showed NET COLLECTED above a grouped table and nothing else, so a refund
      quietly shrank the net and inflated the transaction count, the cash that
      should be in the box was added to the FonePay that is not, and the sheet
      that exists to account for a day's money could not name a single member
      who paid. Five KPI tiles with a previous-day comparison, a discount strip,
      per-collector expansion down to individual payments, and a "members who
      paid" table. Three new functions rather than a wider `daily_collection`:
      `daily_collection_summary`, `daily_collection_detail` (migrations
      `20260920130000`, `20260920130200`) and `discount_report`. `StatTile` was
      lifted out of `components/dashboard/status-tiles.tsx` into
      `components/app/stat-tile.tsx` because the arrears tab had grown a
      hand-copied twin. The member table carries phone and outstanding balance
      (migration `20260920130300`) so chasing the day's shortfalls is one list
      rather than fourteen tabs.
      Gate: `supabase/tests/daily_collection_summary.sql`.

- [x] **2026-09-21** The app shell printed itself. `app/(app)/layout.tsx` had no
      print handling at all, so printing any console screen put the navigation
      sidebar and the org header on the paper -- including the drawer sheet,
      which is printed at the end of every shift. Sidebar and header are now
      `print:hidden`, `<main>` drops its padding, and the `thead`/`tfoot` repeat
      rules in `globals.css` were widened off `.doc-a4` so a two-page sheet
      keeps its column headings and its branch total.

- [ ] **2026-09-21** React DevTools logs "The children should not have changed
      if we pass in the same set" on `/payments`, from inside the extension's
      own `updateVirtualInstanceRecursively`. It is DevTools failing to walk an
      RSC tree whose server-rendered rows are passed as props into a client
      component (`ExpandableCollector`), not an app error: no hydration or
      DOM-nesting warning accompanies it and nothing misbehaves. Worth
      re-checking against a later DevTools release before treating it as ours.

- [ ] **2026-09-20** Two SQL test files no longer run, found while regression
      testing the price-adjust work. `tenant_isolation.sql:79-84` catches
      `insufficient_privilege` for a self-role-change, but
      `guard_staff_assignment()` (`20260908100300`) raises `check_violation`,
      so the exception escapes the block. `front_desk.sql` still calls the
      scalar forms `in_gym_now(uuid)`, `absent_members(uuid, int)` and
      `attendance_day_summary(date, uuid)` at lines 143, 146, 219, 237, 240,
      247, 256 and 261; `20260908100000` replaced them with branch-list
      versions and dropped the old signatures. Both files have been failing
      since 8 September, so `npm run db:test` stops at the first one and the
      suites after it were not running at all.

- [x] **2026-09-20** Re-pricing a membership after the sale. A gym agreed Rs
      6,600, the member negotiated again a week later and the owner accepted Rs
      6,000, and there was no way to record it: the discount is set at the
      point of sale and then frozen, so the only route was cancel and re-sell.
      New RPC `adjust_membership_discount` and an **Adjust price** dialog on
      the member's current plan, owner and branch-manager only. The plan price
      and the invoice subtotal do not move; the discount grows and the total
      follows. Increase-only, never below what has been collected, reason
      required and appended to the membership notes. Closed a real hole on the
      way: `invoices` had an UPDATE policy for every member-facing staff member
      and no trigger behind it, so a front-desk `PATCH` could zero any invoice
      total. Migrations `20260920120000`-`20260920120300`. Gate:
      `supabase/tests/adjust_membership_discount.sql`.

- [x] **2026-09-20** No discount report anywhere. `plan_mix` sums
      `memberships.price_paisa` and ignores `discount_paisa` entirely, so
      neither sale-time nor after-the-fact discounts are totalled for the
      owner -- who can now give them from two places. Wants a
      `discount_report(p_branch_ids, p_from, p_to)` beside `daily_collection`,
      broken down by `discount_reason`. Done 2026-09-21, migration
      `20260920130100`: reads `invoices` rather than `memberships`, so a sale
      re-priced after the fact counts as it was finally billed. Surfaced on the
      drawer sheet as a reason strip; a `/reports/discounts` screen over the
      same function is still open.

- [ ] **2026-09-20** Flutter app has no "Adjust price". The RPC is the boundary
      and refuses anyone but an owner or branch manager, so the mobile app is
      safe without it, but a manager working from the phone cannot re-price.
      Mirror the dialog in `logfitness_flutter` once the web flow has been used
      for a few days.

- [x] **2026-09-17** Announcements. A gym closing for Vishwakarma Puja had no
      way to say so except opening 400 row menus. New `/announcements` tab,
      owner and manager only: one SMS to members, visitors or both, with a
      branch filter, a member-status filter and a visitor-recency filter, a
      live recipient and SMS-credit count before the button, and a send that is
      either immediate or held to a date. Not a new pipeline -- an announcement
      is ordinary `notification_messages` rows carrying `announcement_id`, so
      the gateway, the one-minute worker, retry, the delivery log and the
      member's Messages tab all already handle it. Scheduling needed no cron:
      `send_notification_batch` claims on `next_attempt_at <= now()`.
      Migrations `20260917100000`-`20260917100300`. Gate:
      `supabase/tests/announcements.sql`. This is
      an explicit exception to the v1 "no marketing/CRM" line in `CLAUDE.md`:
      an operational notice is not a campaign, and segments, drip sequences and
      open tracking are all still out.

- [ ] **2026-09-12** Hydration mismatch on `/settings/notifications`, seen while
      walking the visitor-message work in a browser and older than it. React
      logs "some attributes of the server rendered HTML didn't match" for the
      **Use the standard wording** button in `TemplateCard`: the server renders
      `name="$ACTION_REF_n"` where the client renders `name="templateId"`, and
      the button's label is missing server-side. A submit button carrying both
      `formAction` and `name`/`value` is the cause. Harmless today -- the reset
      still works -- but it disables hydration patching for that subtree.

- [x] **2026-09-12** Console loading and streaming rebuilt. The app had no
      `loading.tsx`, `error.tsx` or `not-found.tsx` anywhere, and all 20 pages
      under `(app)` awaited their data at the top level, so TTFB equalled total
      server work and the screen stayed blank until the slowest query landed.
      The existing `<Suspense>` boundaries were all `useSearchParams` bailouts
      with `fallback={null}`, never streaming. The `Skeleton` primitive existed
      but nothing in the product used it.
      Now: `components/app/skeletons.tsx` holds shapes that mirror the real
      components (same grid, same border, same column count) so nothing shifts
      when data arrives; 16 `loading.tsx` files; an `(app)/error.tsx` that keeps
      the sidebar and surfaces `error.digest`; `global-error.tsx`; and the page
      bodies moved into Suspense-wrapped async children on the dashboard,
      members, payments and all five reports, each re-keyed on its query so a
      new filter swaps in the skeleton instead of stranding the previous
      result on screen.
- [x] **2026-09-12** Duplicate per-request round trips removed. `getCurrentStaff`
      and `listBranches` are wrapped in React `cache()`. A single `/members`
      request was issuing `current_staff` twice (layout + page) and
      `listBranches` three times (layout scope, page scope, page `allBranches`);
      `cache()` is request-scoped, so this does not conflict with the
      "never hoist the Supabase client" rule in `lib/supabase/server.ts`.
      `listMembers`/`listBranches` on the members page now go out together
      rather than one after the other, and the two independent fan-out waves in
      settings/notifications were collapsed into one `Promise.all`.
- [x] **2026-09-12** `(app)/layout.tsx` no longer blocks the shell on the branch
      query. It still awaits `requireStaff` -- that is the auth gate and it may
      redirect, which is no longer possible once streaming has begun -- but the
      switcher's options resolve inside the existing Suspense boundary, so the
      sidebar and header flush first.
- [x] **2026-09-12** Search feedback and bundle trims. Typing in the member
      search used to freeze silently through the debounce and the round trip;
      it now runs through `useTransition` with a spinner
      (`components/app/spinner.tsx` -- `components/ui` is CLI-generated and not
      hand-edited). recharts is loaded through `next/dynamic` on the one screen
      that uses it. Geist Sans was being downloaded with nothing referencing
      `--font-geist-sans`; removed. Geist Mono stays -- `font-mono` renders
      member codes and invoice numbers. `optimizePackageImports` names only
      `@base-ui/react`: lucide-react and recharts are on Next's built-in list
      already.
- [ ] **2026-09-12** The streaming work is verified by `next build`, `eslint`
      and unauthenticated route checks only. `npm run smoke` needs
      `SMOKE_PASSWORD` and was not run, so the skeletons have not been seen
      against real data. Smoke asserts literal strings in the response body;
      streamed HTML still arrives in that body, so it should pass, but that is
      reasoned rather than observed. Run it before shipping.

- [x] **2026-09-11** Printed invoice and receipt redesigned, after INV000031
      printed a self-contradiction: "Joining fee / charged once on the first
      membership" immediately above "Joining fee waived". The fee now shows and
      comes off with a minus, the way a discount reads, with the reason derived
      from whether the membership follows another. Adds a savings banner, a
      black balance-due block, a three-cell meta band (the dead gap under
      "Billed to" is gone), one palette and one type scale, `lib/print/strings.ts`,
      and `app/(preview)/documents` as a dev-only harness for every state.
- [x] **2026-09-11** Discount reason captured at the counter and printed.
      `discount_reason` enum + `discount_note`, both sale RPCs, both forms,
      both zod schemas. Gate: `supabase/tests/discount_reason.sql`.

- [x] **2026-09-10** Waived registration fee now prints. `renew_membership`
      records `memberships.signup_fee_waived_paisa` and `orgs` gained
      `standard_signup_fee_paisa` (owner-editable on `/settings`), so the
      invoice, the receipt, and both counter sale summaries show the fee and
      the same amount taken back off. Money is untouched: the waiver is outside
      the subtotal, and the gate asserts it.
      Gate: `supabase/tests/waived_signup_fee.sql`.

- [x] **2026-09-07** Two render-time faults found by rendering the app as a
      signed-in owner (`npm run smoke`), neither of which `next build` catches:
      - `/check-in` returned 500, "Too many re-renders", from
        `components/attendance/check-in-console.tsx`. `useActionState` was given
        an inline `{}` as its initial state. The streaming server renderer
        returns that initial value on every render pass rather than persisting
        it, so the render-phase `handledState !== state` reset never converged.
        The initial state is now a hoisted module constant.
      - Every app page logged a client error: the sidebar's `Classes` item
        pointed at `/classes`, a route that does not exist, so each prefetch
        404'd and surfaced as React error #441 in the console. The item is
        removed until the Phase 4 UI ships.

- [x] **2026-09-08** Visitor log shipped (`/visitors`): `visitors` table with
      RLS, `set_visitor_defaults` filling the org's today and the author,
      `convert_visitor`, the sidebar entry for every role, the log/filters/table
      UI, and prefilled registration from a visitor row. Scope decision recorded
      in `PLANNING.md` section 4; gate is `supabase/tests/visitors.sql`.
- [x] **2026-09-08** Review of the above caught a branch-scoping bug: the read
      is org-wide but the update policy was not, so a desk that could see an
      enquiry logged at another branch registered the member and then failed to
      mark the row -- silently, because the Server Action swallows a failed
      link. Follow-up is now org-wide for staff
      (`20260908110200_visitors_follow_up_is_org_wide.sql`); logging stays
      branch-scoped. Covered by two new cases in the gate.
- [x] **2026-09-08** Visitor list paginated with a rows-per-page control
      (10/25/50/100). `Pagination` moved from `components/members/` to
      `components/app/` and takes a `basePath`; the new `PageSizeSelect` puts
      the size in the URL and resets to page one. `/members` gains the same
      control -- its query already accepted `pageSize` with no way to set it.
      Sort carries `id` as a final tiebreak: rows written in one transaction
      share `created_at`, and without a unique last sort key a row can appear on
      two pages and another on none.
- [x] **2026-09-08** Same tiebreak defect fixed in the two lists that already
      paged: `listMembers` sorted by `full_name` alone (names repeat -- and a
      duplicate entry is the very thing archiving exists for) and
      `listAttendance` by `checked_in_at` alone (two people can be checked in at
      the same instant). Both now end on `id`. Verified against 24 members
      sharing three names and 24 check-ins sharing one timestamp: three pages,
      every row exactly once.
- [x] **2026-09-07** `/members`, `/visitors`, and every other paged list threw
      at runtime: "Attempted to call DEFAULT_PAGE_SIZE() from the server but
      DEFAULT_PAGE_SIZE is on the client". `lib/validation/pagination.ts` read
      `PAGE_SIZES`/`DEFAULT_PAGE_SIZE` from `components/app/page-size-select`,
      a `'use client'` module, so the server got a client reference rather than
      the number. The constants now live in `lib/pagination.ts` and both the
      control and the schemas import them from there. `next build` does not
      catch this -- the boundary only fails when the page actually renders.

- [x] **2026-09-05** Adversarial audit of the member-principal work found four
      real defects, all fixed, applied, and covered by regression cases in
      `supabase/tests/`. (1) The `member-photos` storage read policy still
      tested `is_org_member()` alone, so any member could download every other
      member's photo in their gym — the same shape as the table policies fixed
      earlier the same day, missed because it lives in the `storage` schema.
      (2) `link_member_account()` never checked `auth.users.email_confirmed_at`,
      so signing up with a member's email address was enough to adopt their
      record, history and check-ins; a trust decision inside a security-definer
      function must not rest on a dashboard toggle. (3) `push-fanout` enforced
      branch scoping only for the `branch_id` target, so a single-branch front
      desk could push arbitrary content to every member in the chain via
      `member_ids`. (4) `book_class_session` skipped `has_branch_access()` on
      the staff-override path, and read "has an active membership" more loosely
      than the trigger-derived `members.status`, admitting members who had left
      and session packs with nothing left on them.
- [ ] **2026-09-05** Turn on leaked-password protection (Auth → Passwords in the
      dashboard). Flagged by `get_advisors(security)`; it matters more now that
      gym members, not just staff, hold accounts.
- [ ] **2026-09-05** Delete the retired `qr-token` Edge Function. It answers a
      static 410 and holds no secret or data path, so it is litter rather than
      risk, but the MCP has no delete-function tool — do it from the dashboard.
- [ ] **2026-09-05** `push-fanout` caps one call at 500 member ids but has no
      per-org rate limit. Worth adding before the send path is provisioned.
- [x] **2026-09-06** Printed documents and the Settings screen, added outside
      the phase plan at the user's request. A4 invoice and payment receipt on
      the org letterhead, printed through the browser (`@page`/`@media print`)
      rather than a PDF dependency, plus an owner-only `/settings` page that
      supplies the letterhead.
      - Migrations: `20260906120000_org_letterhead.sql` (eight nullable columns
        on `orgs`: `legal_name`, `address`, `phone`, `email`, `pan_no`,
        `tax_note`, `invoice_terms`, `logo_path`; no RLS work needed, "owners
        update their own org" is a table policy),
        `20260906120100_membership_signup_fee.sql`,
        `20260906120200_org_logos_bucket.sql`.
      - **The joining fee had no column.** `renew_membership()` computed
        `subtotal := plan.price_paisa + signup_fee` and wrote that into both
        `memberships.price_paisa` and `invoices.subtotal_paisa`, so the split
        existed nowhere and an invoice could not name it as a line. The RPC now
        also writes `memberships.signup_fee_paisa`. No amount changed. Rows
        written before the migration carry 0, meaning "not separated", not "no
        fee charged" -- they print as one line, and the split must never be
        guessed back from `membership_plans.signup_fee_paisa`, which may have
        been repriced. Gates `member_spine.sql` and `register_member.sql` were
        extended and both re-run green.
      - The `org-logos` bucket is **public**, unlike `member-photos`, with
        owner-only writes. A signed URL expiring inside an open print tab is a
        logo-less invoice, and a gym logo is on the shopfront anyway. SVG is
        excluded (storage serves from its own origin; an SVG can carry script).
      - Print routes live in `app/(print)/`, a sibling of `(app)`, so the
        console shell never renders -- on paper *or* in the on-screen preview,
        which is what lets someone check the sheet before printing. That layout
        calls `requireStaff()` itself; the middleware only proves a session.
      - **`payments` SELECT is branch-scoped**, unlike everything else it joins
        (`is_org_member(org_id) and (jwt_is_owner() or has_branch_access(...))`).
        A manager printing an invoice raised at a branch they do not cover gets
        an empty payments list on a genuinely paid invoice; `invoice.paid_paisa`
        is trigger-maintained and stays right, and the document says so in
        words. Never infer "unpaid" from an empty list.
      - Nothing inside `.doc-a4` uses a theme token or a Base UI component:
        tokens would repaint the sheet if a theme provider is ever added (none
        exists today, so it would ship silently), and portal-backed components
        mount outside the sheet and print as stray content or a blank page.
      - `lib/db/memberships.ts`'s unused `getInvoice` was removed in favour of
        `getInvoiceForPrint` / `getPaymentForPrint` in `lib/db/documents.ts`.
      - Not done: printing the daily collection sheet, and a Branches screen --
        `/branches` and `/classes` are still dead links in `nav-items.ts`.


- [x] **2026-09-05** Classes/sessions/bookings schema and the member
      self-booking RPCs shipped
      (`supabase/migrations/20260905160000_classes_schema.sql`,
      `..._160100_class_booking_rpcs.sql`; gate `supabase/tests/classes.sql`).
      Design notes a reviewer will want:
      - `book_class_session` / `cancel_class_booking` are `security definer`,
        unlike the member-spine RPCs (`renew_membership` etc.), which are
        `security invoker`. The member-spine RPCs work invoker-mode because
        staff hold direct insert/update policies on the tables they write;
        members hold **no** insert/update policy on `class_bookings` at all
        (by design, per this task), so an invoker-mode RPC would have nothing
        to write through. Every RLS-equivalent check (org match, branch match,
        active-membership, double-booking, capacity) is therefore made by hand
        inside the function before any write.
      - "Member's membership is not active" is read from `memberships.status =
        'active'`, not `members.status`; a member can be `expired` at the
        member level but still mid-membership, or vice versa briefly around
        renewal, and the class product cares about the membership.
      - The cancellation window is per-org, read from
        `orgs.settings->>'class_cancellation_window_minutes'`, default 120
        (2 hours) when absent or unparseable. No UI to set it yet -- it is a
        raw jsonb key until Phase 4's admin UI (out of scope here) exposes it.
      - `classes` gets owner/manager insert/update/delete policies (branch-
        scoped, same shape as `membership_plans`) so the schema is not
        write-dead while the Class CRUD UI (still unbuilt) waits. No such
        policies exist on `class_sessions` (materializer's job, later) or on
        `class_bookings` (booking RPCs only, even for staff -- staff pass
        `p_member_id` to `book_class_session` rather than inserting directly).
      - `recurrence` on `classes` is validated jsonb (`day_of_week` 0-6,
        `start_time` < `end_time` per element) via
        `public.validate_class_recurrence()`, shaped for the pg_cron
        materializer that is explicitly a separate, later task -- not built
        here.
      - `class_sessions.capacity` and `.trainer_id` are snapshots taken at
        session-creation time; editing the parent `classes` row afterwards
        does not retroactively change sessions already on the calendar.
      - `class_bookings.booked_count` on the session is trigger-maintained
        (recount, not increment/decrement) by
        `maintain_class_session_booked_count()`; waitlisted rows do not count
        against capacity.
      - `get_advisors(security)` flags `book_class_session` and
        `cancel_class_booking` as "SECURITY DEFINER callable by authenticated"
        -- expected and intentional, the same warning already accepted for
        `link_member_account`, `current_member`, `mint_qr_token`, etc. No new
        advisory category was introduced by this migration.
      - TypeScript types were **not** regenerated: doing so would write under
        `lib/`, which is off-limits while another agent works there. Whoever
        picks up the Class CRUD / timetable UI should run
        `generate_typescript_types` first.
- [x] **2026-09-05** Push notification substrate built and RLS-tested:
      `device_tokens` (one row per device, `member_id` XOR `staff_id`, unique
      `token`, soft `revoked_at`) and `push_log`, both RLS-enabled
      (`supabase/migrations/20260905170000_device_tokens_and_push.sql`).
      `register_device_token` / `revoke_device_token` RPCs (security definer,
      style-matched to `link_member_account`) let the calling principal
      register or soft-revoke only their own token; re-registering a token
      that belonged to someone else re-points it rather than duplicating the
      row. `supabase/tests/push.sql` run end to end via the MCP execute_sql
      throwaway-block loop: a member cannot read another member's device
      token, staff (even an owner) cannot read a member's device token at
      all, a revoked token drops out of the fanout's live-token predicate,
      and re-registering/re-pointing/double-revoking all behave as specced.
      All assertions passed; fixtures torn down afterward.
- [ ] **2026-09-05** `push-fanout` Edge Function deployed
      (`supabase/functions/push-fanout/index.ts`, `verify_jwt: true`) but its
      FCM send path is UNVERIFIED end to end. It authorises the caller with
      the caller's own JWT against an RLS-scoped client calling
      `current_staff()` (never trusts the body's `org_id`/`branch_id`), then
      switches to the service-role key only to resolve device tokens and
      send. It reads a Google service account from the
      `FCM_SERVICE_ACCOUNT_JSON` project secret and returns a 503 with a
      clear message if that secret is unset -- which it currently is, because
      project secrets can only be set from the Supabase dashboard or a
      logged-in CLI, neither available in this environment. So: the
      authorization logic, the request shape, and the DB read/write logic
      have NOT been exercised against live FCM traffic -- only reasoned
      through and reviewed. Set `FCM_SERVICE_ACCOUNT_JSON` from the dashboard
      and re-test with a real device token before relying on this in
      production. This also effectively settles the FCM-vs-OneSignal
      question in `PLANNING.md` §10 in favor of FCM, unless revisited.
- [ ] **2026-09-05** `invite_member`'s own re-invite guard and the
      `members_org_email_key` unique index both surface as Postgres
      `unique_violation` (SQLSTATE 23505) with no distinguishing code, only a
      different message. `inviteMemberToApp` in `app/(app)/members/actions.ts`
      tells them apart by checking the message text ("already has an app
      account" vs. everything else). If the RPC's wording ever changes, this
      mapping has to change with it — consider giving the two failures
      distinct `errcode`s (e.g. a custom domain) in a future migration so the
      console does not have to parse messages.
- [ ] **2026-09-05** The member detail page has no way to show "invited at
      more than one gym" or "no pending invitation" — those are
      `link_member_account()` failures that only happen from the Flutter app
      during sign-in, never from the console. Nothing to build here now, but
      worth remembering if a future admin screen wants to explain *why* a
      member's invite never got accepted (right now the console only shows
      not-invited / invited-on-date / active-since-date, derived from
      `invited_at` / `accepted_at` / `auth_user_id`; it cannot show whether an
      invited member ever attempted to sign in).
- [x] **2026-09-05** Access-token hook enabled in the Supabase dashboard and
      verified end to end: signup, onboarding, invite, invite acceptance, and
      role gating all exercised in a browser against a real session.
- [ ] **2026-09-05** Mirror the Phase 0 migrations into `supabase/migrations/`.
      The CLI is installed (2.111.0) but not logged in; run `supabase login`,
      `supabase link`, then `supabase db pull`. Phase 1 migrations are already
      committed there by hand (same SQL that was applied through MCP).
- [ ] **2026-09-05** `psql` is not installed locally, so `npm run db:seed` /
      `db:test` cannot run from this machine yet. Both SQL files were executed
      through the Supabase MCP instead. Install `libpq` (`brew install libpq`)
      and set `SUPABASE_DB_URL`.
- [x] **2026-09-05** Member photo upload: private `member-photos` bucket, RLS on
      `storage.objects` keyed by the `<org_id>/` path prefix, signed-URL reads
      batched per page. Verified: cross-tenant upload and non-image types are
      both refused, and the bucket is not publicly readable.
- [ ] **2026-09-05** Enable leaked-password protection (HaveIBeenPwned) in the
      Supabase Auth dashboard. Flagged by `get_advisors(security)`; it is a
      project setting, not something a migration can turn on.
- [ ] **2026-09-05** `npm run smoke` renders every route as the seeded demo
      owner and asserts the data reaches the page. It needs the dev server
      running and `SMOKE_PASSWORD`. Worth wiring into CI once a hosted preview
      database exists.
- [ ] **2026-09-05** `payments.collected_by` is nullable with `on delete set null`
      so a staff row can be removed without touching cash history; the
      `payments_require_collector` trigger still makes it mandatory on insert.
      Revisit if hard-deleting staff is ever exposed in the UI.
- [ ] **2026-09-05** Branch-specific pricing for the same plan is modelled as
      separate plans scoped by `branch_ids`. If the PRD open question resolves
      to "same plan, different price per branch", add a `plan_prices` table.
- [x] **2026-09-05** Email delivery for staff invitations. Done in Phase 5:
      `inviteStaff` enqueues a `staff_invite` email and reads the message's
      status back, so it only claims an email is on its way when one actually
      is. An org with no email gateway gets a `skipped` row and the old
      behaviour.
- [ ] **2026-09-05** Next.js 16 renamed Middleware to Proxy (`proxy.ts` at the repo
      root, exporting `proxy`). Remember this for any future request interception.

- [x] **2026-09-05** QR tokens moved out of the Edge Function and into Postgres.
      The function needed a `QR_TOKEN_SECRET` project secret, which the Supabase
      MCP server cannot set — it has no secrets tool — so the path was
      un-provisionable from this project's tooling and sat deployed answering
      503. `public.qr_signing_key()` now creates a 32-byte key in Vault on first
      use, and `mint_qr_token` / `verify_qr_token` sign with it. Nothing to set
      up by hand, on this project or a fresh one.
- [ ] **2026-09-05** Delete the retired `qr-token` Edge Function from the
      dashboard and drop `supabase/functions/`. It is redeployed as a 410 stub
      because the MCP server has no delete-function tool. Nothing calls it.
- [ ] **2026-09-05** `mint_qr_token` and `verify_qr_token` show up in
      `get_advisors(security)` as SECURITY DEFINER functions callable by
      `authenticated`. That is deliberate and unavoidable — they have to read the
      Vault key — so both check authorisation themselves rather than relying on
      RLS, and `supabase/tests/front_desk.sql` asserts it (a trainer cannot mint,
      org B cannot mint or verify against org A, and neither the key nor the
      vault is readable by `authenticated`). Same standing exception as the three
      Phase 0 definer RPCs.
- [ ] **2026-09-05** A session-pack check-in does **not** decrement
      `sessions_remaining`. Phase 4 assigns that to PT sessions, so the front
      door only warns (banner `expiring` at ≤3 sessions, `expired` at 0).
      Revisit if a session pack is ever meant to buy gym-floor entry.
- [ ] **2026-09-05** An open visit is never auto-closed. `in_gym_now` only counts
      visits whose `attended_on` is the gym's today, so a forgotten check-out
      falls off the board overnight instead of inflating it — but the row keeps a
      null `checked_out_at` forever and the duration column reads "In the gym".
      A nightly `pg_cron` close-out would tidy this if the duration data is ever
      wanted for a report.
- [ ] **2026-09-05** `tsconfig.json` now excludes `supabase/functions`: the Deno
      edge runtime has its own globals and `jsr:` imports, which the Next.js
      compiler cannot resolve.

- [x] **2026-09-05** Registration sells a plan in the same submit. New
      `register_member()` RPC: inserts the member, delegates the sale to
      `renew_membership()`, one transaction -- a refused sale registers nobody,
      so the desk corrects one field and submits the same form again. Optional
      collapsed section on `/members/new`, with an inline "+ Add a new plan..."
      dialog. Gate: `supabase/tests/register_member.sql`.
- [x] **2026-09-05** **Scope decision:** the front desk may create plans, scoped
      to a non-empty subset of its own branches (never org-wide). Widened in the
      `membership_plans` insert/update policies, `createPlan`'s `requireRole`,
      and `canScopePlan`. `/plans` and its nav item stay owner/manager, so the
      desk reaches it only through the inline dialog. See PLANNING.md section 4.
- [ ] **2026-09-05** The front desk cannot open `/plans`, so a duplicate plan
      name is refused (23505) without them being able to see the plan they
      collided with. Worth a read-only plan list for the desk, or a friendlier
      message that names the existing plan.
- [ ] **2026-09-05** `members_home_branch_fkey` is `deferrable initially
      deferred`, so registering into a branch from another org is refused at
      COMMIT rather than at the insert. Harmless in the app (each Server Action
      is its own transaction and nothing persists), but a test has to
      `set constraints all immediate` to observe it. Making the composite branch
      FKs immediate would tighten this, if the deferral is no longer needed for
      the reason it was added.
- [ ] **2026-09-05** `register_member` reports which half failed through the
      Postgres `HINT` field, read back as `error.hint` in `mapRegisterError`.
      If another RPC ever needs the same trick, lift it into a shared helper
      rather than re-deriving the convention.

- [x] **2026-09-07** Members can be archived instead of deleted:
      `members.archived_at` / `archived_reason` / `archived_by`, the
      `archive_member` and `restore_member` RPCs, an Archived filter on
      `/members`, and hiding archived rows from the list, the check-in search,
      the dashboard tiles and `absent_members()`. The real delete stays
      owner-only (RLS policy + `requireRole('owner')` + typed-name confirm) and
      cascades the member's financial history away with them.
- [x] **2026-09-07** Registration and renewal ask what was actually paid --
      paid in full / part paid / unpaid -- so a failed QR is not recorded as
      cash. An unpaid sale raises the invoice in full and the due shows on the
      profile.
- [x] **2026-09-07** A sale can start on a future date from the registration
      form (`register_member(p_start_date)`), which lands as an `upcoming`
      membership.
- [x] **2026-09-07** `adjust_membership_dates()` moves the window of a
      membership already sold. Owner or the branch's manager only, reason
      required and appended to the membership notes; an expired membership goes
      back to active when its new end date is ahead. The start date may move
      too -- for the member who pays today and asks to start Tuesday -- but only
      through this RPC, only before any check-in against that membership, and
      never while frozen; the end date shifts with it so the term is preserved.
      `guard_membership_immutability` gates that on a transaction-local GUC the
      RPC sets, so a direct update is still refused. Gate:
      `supabase/tests/member_archive_and_dates.sql`.
- [x] **2026-09-07** `reverse_payment()` corrects a payment that was recorded
      but never received. New `reversal` value on `payment_kind`, widened
      `payments_kind_shape`, reason required, method carried over from the
      original so the drawer line lands on the right column. Owner or the
      branch's manager only. "Not paid" sits beside "Refund" on the member
      profile; the collection sheet labels the line "never received" and the day
      nets to zero. Gate: `supabase/tests/reverse_payment.sql`.
- [x] **2026-09-07** Every reason box (reversal, refund, cancel, freeze notes,
      mark as left, archive, date adjustment) now shows four one-tap chips above
      an always-visible textarea -- `components/forms/reason-field.tsx`. Chips
      fill the box rather than replacing it, and tapping the active chip clears
      it; nothing is hidden behind an "Other" option, because these sentences
      are read back months later during a reconciliation.
- [x] **2026-09-08** `reverse_payment()` takes an amount, so part of an entry
      can come back. The sale rung up at the full price against less in hand is
      one negative row for the difference, not a full undo plus a fresh payment.
      Null keeps the old whole-entry behaviour. What the invoice still holds is
      the ceiling on any correction, so repeated part reversals cannot run past
      the original; a payment with no invoice still goes back whole or not at
      all. The dialog asks what the member actually gave and subtracts it
      itself. Gate: `supabase/tests/reverse_payment.sql`.

- [ ] **2026-09-07** A reversal prints as a "Payment correction" through the
      existing receipt route. Fine as a record, but it is not a receipt -- if
      members are ever handed one, it deserves its own wording rather than a
      relabelled receipt.
- [ ] **2026-09-07** Archiving does not touch the membership, so an archived
      member with a live plan still counts in the collection and arrears
      reports. That is deliberate -- a due is a due -- but if archiving is ever
      used to write off a bad debt, arrears needs its own answer.
- [ ] **2026-09-07** `supabase/tests/member_archive_and_dates.sql` was run
      through the Supabase MCP rather than psql (no CLI login on this machine),
      so it is not wired into any CI step yet. Neither are the older spine
      tests.

- [ ] **2026-09-07** `npm run db:test` runs only four of the nine SQL gates:
      `tenant_isolation`, `member_spine`, `front_desk`, `register_member`.
      `classes.sql`, `member_app.sql`, `push.sql`,
      `member_archive_and_dates.sql` and `reverse_payment.sql` exist and have
      been run by hand through the Supabase MCP, but nothing runs them as a
      set. Add them to the `db:test` script so a regression in the member
      principal, the booking RPCs, the push substrate or the archive/date work
      is caught the same way a member-spine regression is. (Blocked on the same
      missing `psql` / `SUPABASE_DB_URL` noted above, but the script should be
      right regardless.)
- [ ] **2026-09-07** `/payments` carries three screens behind `?view=`
      (register, collection sheet, arrears) and `/reports` links into two of
      them. Fine today; if a fourth view lands, it wants its own route rather
      than another query-string branch.

- [ ] **2026-09-07** `README.md` is still the create-next-app boilerplate. It
      tells a new contributor to edit `app/page.tsx` and nothing about the
      tenancy model, the seed, or the SQL gates. `CHANGELOG.md` now exists and
      should be linked from it once it is rewritten.

- [ ] **2026-09-07** Nothing in the codebase reads `branches.status`. A branch
      deactivated on `/branches` still appears in the registration branch picker
      and in staff assignment — deactivating changes what the branch list says
      and nothing else. Deliberately left out of the Branch CRUD task rather
      than smuggled into it; it needs its own pass over every place a branch is
      offered for selection.
- [ ] **2026-09-07** Migration filenames do not match the versions Supabase
      recorded, for all 58 of them — `member_archive` is `20260907044352` on the
      remote and `20260907120000` in git. The names match; only the numeric
      prefix differs, because `apply_migration` assigns its own timestamp while
      the mirrored file is named by hand. Harmless until someone logs the CLI in
      and runs `supabase migration repair`, which will have to reconcile the lot.
- [ ] **2026-09-07** Three remote migrations have no file in git, beyond the
      known Phase 0 gap: `renew_membership_casts_status_enum` (20260905032657),
      `sync_invoice_totals_casts_status_enum` (20260905032812) and
      `register_member_error_hints` (20260905172322). A project rebuilt from git
      alone would miss three fixes.

- [ ] **2026-09-07** `npm run db:test` now names all twelve gate files, but it
      still cannot run from this machine — `psql` is not installed and the
      Supabase CLI is not logged in. Every Phase 3 gate was run through the
      Supabase MCP with the throwaway-function loop instead. Wiring this into CI
      needs a hosted preview database.
- [ ] **2026-09-07** The chain reports have no UI regression coverage. The SQL
      is gated in `chain_layer.sql`, but nothing exercises the screens: the two
      URL controls composing, an invalid date falling back, the per-branch share
      being recomputed. `scripts/smoke.mjs` renders routes as the seeded owner
      and would be the place for it, once a login is reachable from CI.

- [x] **2026-09-09** Phase 5 notifications shipped. Design notes a reviewer will
      want:
      - **Sending is Postgres, not an Edge Function.** `pg_net` for the request,
        `pg_cron` for the schedule, gateway tokens in `supabase_vault` per org.
        The reason is the same wall `qr-token` and `push-fanout` hit: a Supabase
        project secret can only be set from the dashboard or a logged-in CLI,
        and this project's tooling has neither. Nothing here needs provisioning
        by hand, which is what let the send path be proven end to end -- the
        thing `push-fanout` still has not been.
      - **Proven against live traffic** before commit, through a throwaway org
        pointed at an HTTPS echo endpoint: request shaping and TLS, pg_net
        dispatch, the reaper, a 200 marked `sent`, a 500 retried with backoff, a
        DNS failure recorded as `Couldn't resolve host name`, and a channel with
        no gateway marked `skipped`. Fixtures torn down.
      - **`net.http_post` cannot send form-encoded bodies.** pg_net 0.20 raises
        unless Content-Type is exactly `application/json`. Sparrow and Aakash
        both document GET as equivalent, so those go out as `net.http_get` with
        `params`. There is no PUT or PATCH at all -- a gateway that requires one
        cannot ship this way.
      - **Delivery is at-least-once.** `net.http_request_queue` and
        `net._http_response` are UNLOGGED, so a crash, compute resize or
        Postgres upgrade truncates both. A row stuck `sending` for ten minutes
        with no response is retried, which means a member can rarely receive the
        same message twice. Never retrying would silently drop reminders, which
        is worse, but this is a product fact worth someone signing off on.
      - **`skipped` is not `failed`.** No gateway, no token, an opted-out member
        or an undeliverable number all produce `skipped`, which is not retried
        and is not shown in red. An org with no gateway is skipped at enqueue
        time entirely rather than accumulating a row per member per day.
      - Phone numbers are normalised at enqueue time into the message's own
        `to_address`, never in `members.phone`: that column is free text under
        `unique (org_id, phone)`, so normalising in place could collide two real
        members.
      - Gate: `supabase/tests/notifications.sql`, run through the Supabase MCP
        (no `psql` on this machine). Docs: `docs/notifications.md`.
- [ ] **2026-09-09** **The Sparrow, Aakash, Viber and Resend adapters have never
      been exercised against a real account.** The echo-endpoint test proves the
      plumbing and the request shaping, not that any provider accepts the
      payload. Each one is written from published documentation. Connect an
      account and use the **Send test** button on `/settings/notifications`
      before relying on it, and tick this off per provider.
- [ ] **2026-09-09** `pg_net`'s install script grants schema, table, sequence and
      function access to `PUBLIC`, so `anon` and `authenticated` hold EXECUTE on
      `net.http_post` and write access to `net.http_request_queue` -- an
      outbound-HTTP primitive. The migration's REVOKEs are **no-ops**: schema
      `net` and every object in it is owned by `supabase_admin`, and `postgres`
      (which is what a migration and the dashboard SQL editor both run as) has
      no grant option. What actually keeps this closed is that `net` is not one
      of PostgREST's exposed schemas, so no API caller can reach it. Worth a
      support ticket, or at least a note before anyone adds `net` to the exposed
      schema list. Gateway tokens also sit in `net.http_request_queue.url` for
      up to the pg_net TTL (six hours here).
- [x] **2026-09-09** `get_advisors(security)` found two real holes in the Phase 5
      work, both fixed in `20260909140700_notification_definer_surface.sql` and
      both now covered by the gate. (1) `resolve_notification_template` was
      SECURITY DEFINER and took an org id, so any signed-in user could read any
      gym's message wording through `/rest/v1/rpc` -- the gate had tested the
      table's RLS and missed the RPC that stepped around it. It is SECURITY
      INVOKER with an explicit org check now. (2) The two trigger functions
      (`drop_notification_secret`, `seed_notification_rules_for_new_org`) were
      `anon`-callable definer functions, a new advisory category for this project
      rather than one of the standing 0029 exceptions; EXECUTE revoked.
- [x] **2026-09-09** The advisor fix above then broke the product, which is
      worth recording because it is the more instructive half. Making
      `resolve_notification_template` SECURITY INVOKER with an
      `is_org_member(p_org_id)` guard closed the leak and stopped every nightly
      sweep: the three enqueue jobs call it, pg_cron holds no JWT claims, the
      guard was false for every org, the lateral join produced no row, and
      `enqueue_renewal_reminders()` returned 0 for a gym with a member expiring
      in seven days. Nothing errored. Reminders would simply have stopped, which
      is the worst way this feature can fail. Caught by re-running the sweep the
      way cron runs it -- with no claims at all -- rather than the way the gate
      had been running it. Fixed in
      `20260909140800_notification_template_resolution_split.sql` by splitting
      the two callers: `resolve_notification_template` stays definer and is
      callable by no client role (the sweeps), and
      `notification_template_preview` is invoker and org-guarded (the console).
      The gate now runs the sweep with claims cleared, so this cannot come back.
- [ ] **2026-09-09** Phase 5 has **not** been walked in a browser. The routes
      mount and redirect correctly (`/notifications` and
      `/settings/notifications` both 307 to `/login`), the build is clean and the
      SQL gate is green, but no environment variable on this machine carries a
      password for the seeded owner, so nobody has actually connected a gateway,
      edited wording or clicked Send test through the UI. Do that before calling
      the screens finished.
- [x] **2026-09-09** Post-implementation review of the Phase 5 work (no browser;
      migration files diffed against the live database, then the logic probed
      case by case). Two more real defects, both fixed in
      `20260909140900_dues_reminders_do_not_repeat_for_a_skipped_member.sql` and
      both now in the gate:
      - **The dues sweep wrote a row a night, for ever, for any member with an
        outstanding balance and a phone number that will not normalise.** The
        cadence guard counted only `queued`/`sending`/`sent`, and the dedupe key
        carries the date, so a `skipped` row suppressed nothing. Verified two
        rows after two simulated nights with no reason to stop -- the exact row
        explosion the design claims to prevent at the org level, missed one
        level down at the member. `skipped` now counts, and the gate simulates
        the next night.
      - Every SMS carried `subject = ''` rather than null, because a subject
        rendered from a null template returned the empty string. Invisible
        today; the first `coalesce(subject, ...)` on the email path would have
        chosen '' over its own fallback. Fixed centrally in
        `render_notification_template`.
      Two app-side defects fixed at the same time: the delivery log's summary
      strip fetched **every** message row to count four numbers (now four
      `head: true` counts), and the settings form picked the first gateway row
      for a channel rather than the active one.
      Also checked and found sound: all 28 function bodies in
      `supabase/migrations/2026090914*.sql` match the live database
      byte-for-byte once whitespace is normalised; every table, policy, index,
      trigger and constraint the schema migration declares exists; an empty
      branch list produces a valid PostgREST filter rather than a parse error;
      and a trainer reading a dues reminder leaks nothing, because trainers can
      already read `invoices` directly.
- [x] **2026-09-09** An automated review of the Phase 5 commit flagged the retry
      and cancel Server Actions as gating on `requireStaff()` while the UI shows
      them to owners and managers only. Not exploitable -- verified against the
      live database that a front desk, a trainer and a manager of another branch
      are each refused `42501` by `retry_notification`, and the gate already
      asserts the desk case. But it pointed at a worse defect beside it: both
      actions swallowed the refusal, so a manager resending a message raised at
      a branch they do not cover saw nothing happen, which is indistinguishable
      from success. Both now gate on `requireRole('owner', 'manager')` -- the
      database stays the boundary, the app states the rule, as every other
      action here does -- and the row actions moved into a client component that
      reports the outcome through a toast instead of discarding it.
- [ ] **2026-09-09** `notification_messages` answers an unauthenticated request
      with `401 permission denied for function jwt_member_id`, where
      `device_tokens` and `members` answer `200 []` -- despite carrying a
      byte-identical member policy. No data is exposed and no real caller is
      affected (`authenticated` holds EXECUTE on all three `jwt_*` helpers, so
      the console and the Flutter app are unaffected), but it is an
      inconsistent error surface that names an internal function to `anon`.
      Worth understanding before the member app ships.
- [ ] **2026-09-09** A 29 February birthday never fires in a non-leap year --
      `enqueue_birthday_greetings` matches month and day exactly. Deliberate
      rather than guessing at 28 February or 1 March, but if a gym ever asks, the
      decision is theirs to make.
- [ ] **2026-09-09** Notification configuration changes are not written to
      `audit_log`. `CLAUDE.md` scopes auditing to members, memberships, payments
      and plans, and the repository still has **no audit-writing helper at all**
      -- `audit_log` is a declared-but-unwired table. Building the first one is
      its own task; changing who receives what, and what it says, is a
      reasonable second candidate for it.
- [ ] **2026-09-09** A rule whose `send_at_local` is earlier than 02:30
      Kathmandu goes out the following morning, because the nightly enqueue runs
      at 02:30 (just after `sweep-membership-expiry`, so membership statuses are
      already recomputed). The settings screen says so; nobody has asked for an
      earlier send yet.
- [ ] **2026-09-09** There is no per-org send cap or spend alert. A misconfigured
      rule on a 50-branch chain is a real bill. The same gap is already recorded
      for `push-fanout`'s missing rate limit; both want one answer.

- [ ] **2026-09-07** Phase 3 was verified statically, never in a browser — no
      seeded login is reachable from this machine. What *was* checked, live
      against the database: `revenue_report` reconciles with `daily_collection`
      on every branch-day of real data, refund and reversal days included;
      `org_snapshot` totals equal the sum of its branch rows; `attendance_trend`
      agrees with `attendance_day_summary`; an empty `uuid[]` means no branches
      rather than all of them; every CSV column key resolves to a key the row
      mapper produces; and `resolvePeriod` rejects `2026-02-29` while keeping
      `2024-02-29`. What was **not** checked: the branch and period controls
      composing on screen, the chart rendering, and the numbers as a person
      reads them. Those want `scripts/smoke.mjs` and a login.
- [ ] **2026-09-07** Two Phase 3 commits never had a task-level review —
      `73fbd3f` (the invalid-date fix) and `37d0835` (CSV export). The subagents
      that owned them were killed mid-task by a session rate limit and the work
      was finished by hand. The static verification above stands in for that
      review; a whole-branch review has still not run over them.

- [ ] **2026-09-09** The Flutter app is now being built to full staff parity
      with this console, which makes a set of RPC signatures a **published
      contract with a second consumer** rather than an internal detail. The
      mobile staff app calls `register_member`, `convert_visitor`,
      `renew_membership`, `record_payment`, `refund_payment`, `reverse_payment`,
      `freeze_membership`, `unfreeze_membership`, `cancel_membership`,
      `set_member_left`, `reactivate_member`, `adjust_membership_dates`,
      `archive_member`, `restore_member`, `invite_member`, `daily_collection`
      and `arrears_report`. Changing an argument list or a returned shape on any
      of these now breaks a shipped app that updates on the store's schedule,
      not on deploy. `register_member` has already been re-declared once
      (`20260907120100_register_member_start_date.sql` added `p_start_date`);
      adding an argument with a default is safe, reordering or renaming is not.
      Worth deciding whether these get a versioning rule before the app ships.

- [ ] **2026-09-11** A member registered through `register_member` always
      starts **opted in** to automated messages, on both surfaces, and nothing
      at the point of registration can change it. `members.notifications_opt_out`
      exists and every enqueue job checks it, but the RPC has no
      `p_notifications_opt_out` argument, and `components/members/member-form.tsx`
      renders the consent checkbox inside a `{member ? ...}` branch — so it is
      shown when editing and not when registering. The Flutter app matches this
      exactly, deliberately, rather than diverging.
      Consent is the one setting where defaulting quietly is least defensible:
      `docs/notifications.md` treats opt-out as a shipping requirement, and a
      member who says "do not text me" while signing up currently has to be
      edited afterwards for it to take. Adding the argument with a `default
      false` is backwards-compatible for both callers (and the mobile app is
      now a second consumer of this signature — see the note above).

- [x] **2026-09-11** Member list usability pass: a serial-number column that
      carries across pages, sortable Code / Name / Plan / Dues headers with the
      entry feed (newest member code first) as the default order instead of
      A-Z, and a per-row action menu with a quick-edit dialog for the four
      fields the list shows. The membership forms in that menu are links to the
      profile with `?action=renew|pay|freeze|unfreeze` rather than dialogs on
      the row: they need the member's memberships, invoices, payments and the
      branch's plans, which the profile already loads and a list row would have
      to fetch twenty-five times over.

- [x] **2026-09-12** SMSPasal (sms.smspasal.com) added as a fourth SMS gateway:
      `notification_request` builds its single GET (`key` / `type=text` /
      `contacts` / `senderid` / `msg`, with the account's optional `campaign`
      and `routeid` carried in `notification_providers.config`), and
      `notification_response_ok` reads its plain-text reply -- `SMS-SHOOT-ID/<id>`
      is the only success shape, and an `ERR: ...` arrives inside an HTTP 200.

- [x] **2026-09-12** Gateway credit balance, for the gateways that publish one:
      `request_notification_gateway_balance` fires the call from the database
      (the API key is in Vault, so the console cannot make it) and
      `read_notification_gateway_balance` collects the reply, with the result
      parked on the provider row. "Check balance" on the gateway card polls the
      second one for up to twelve seconds.

- [x] **2026-09-12** Notification settings: the three stacked gateway cards are
      now SMS / Viber / Email tabs, each tab carrying its own state (Connected /
      Paused / Not set up) so the other two channels are legible without a click.

- [x] **2026-09-12** A sender ID per carrier. `nepal_mobile_carrier()` reads NTC
      or Ncell off the recipient's prefix (revoked Smart/UTL/Hello ranges match
      neither), and the SMSPasal arm picks `config.sender_ntc` or
      `config.sender_ncell`, falling back to the gateway's own sender when the
      gym has only one registered.

- [x] **2026-09-12** Fixed: every gateway save failed silently. `formData.get`
      returns null for an input the current gateway does not render, and the
      optional fields were `.optional()` rather than `.nullish()`, so zod
      refused the form over `configJson` -- a field only the custom gateway
      shows, whose error therefore had nowhere to appear. Optional fields are
      now `.nullish()`, a parse failure returns a summary as well as field
      errors, and every gateway action raises a toast.

- [x] **2026-09-12** Delivery log keeps itself current: while any row on the
      page is queued or going out, the table re-fetches every 8s (and on tab
      focus), stopping the moment nothing is in flight and after 15 minutes of a
      stuck message, with a "check again" link. Status badges are now coloured
      and dotted -- green delivered, blue going out, amber waiting, red failed,
      grey for cancelled and not-sent, which are not failures.

- [x] **2026-09-12** Fixed: the delivery log's summary chips rendered ": 2" with
      no word. The label maps were exported from `notification-filters.tsx`,
      which is a `'use client'` module -- a Server Component importing a plain
      constant across that boundary gets the client reference, not the object,
      so every lookup was undefined. Labels now live in
      `lib/notifications/labels.ts` and both sides import them from there.

- [x] **2026-09-12** Sending one member a message by hand, from the profile
      header and the member list's row menu. Phase 5 could only schedule: a
      member at the desk owing Rs 3,400 was outside the system entirely, and a
      text sent from someone's own handset never reached the log. `Send SMS`
      opens a dialog whose wording is rendered in Postgres from the gym's own
      template and this member's real figures -- the same sentence the 02:30
      sweep would have sent -- and the desk may edit it before sending, because
      the body stored in the log is the body that went out. Dues, renewal,
      birthday and a free-text `custom_message` (a new event with no default
      template, like `test_message`). Owner, manager and front desk;
      `member_message_target` refuses a trainer, another gym's member, an
      archived member and a branch the sender does not cover, and
      `send_member_notification` refuses an opted-out member outright --
      consent is not something a button overrides. The send itself delegates to
      `enqueue_notification`, so there is still exactly one INSERT into the
      outbox, and a two-minute guard makes a double click cost nothing.
      `notification_messages.created_by` now records who pressed Send, shown in
      the delivery log, and the profile has a Messages tab reading the same
      rows. Gate: the manual-send block in `supabase/tests/notifications.sql`.

- [x] **2026-09-12** Visitor messaging on `/visitors`. The walk-in was the one
      person the product never texted: Phase 5's three sweeps are all about a
      member, so somebody who asked what a month costs and left had no message
      at all. Two new events, `visitor_welcome` and `visitor_follow_up`, with
      editable templates and Nepali defaults alongside the member ones. The
      welcome rides an `after insert` trigger on `visitors` rather than a sweep
      -- "thanks for coming in" arriving at 02:30 the next morning is a
      different message -- and the trigger swallows its own errors, because the
      log is the product and the SMS is a courtesy. The follow-up joins
      `enqueue_notifications()` as a fourth sweep, keyed on the visitor id
      alone so changing the offset cannot text somebody twice, and skipping
      anyone converted or marked "not joining". Both rules seed **disabled**,
      unlike the member rules: they arrive at gyms with a live gateway and a
      full visitor log, and switching them on would spend an owner's credit on
      a decision they never made. Settings has the two checkboxes and the
      offset. By hand, the row menu carries a one-click **Send welcome SMS**
      and a **Send message…** dialog (welcome / follow-up / free text) mirroring
      the member dialog. `notification_messages.visitor_id` records who it was
      about; `visitor_message_target` refuses a trainer, another gym's visitor,
      a branch the sender does not cover and a visitor who has already joined.
      Gate: `supabase/tests/visitor_messages.sql`, which caught two real bugs --
      a phone too short for the `to_address` CHECK made the welcome vanish
      inside the trigger's own handler
      (`20260912100200_visitor_message_unusable_number.sql`), and a back-dated
      visit was thanked for coming in today, so the automatic welcome is now the
      day's own event (`20260912100300_visitor_welcome_only_on_the_day.sql`).

- [x] **2026-09-12 — SECURITY, found and closed the same day.** `enqueue_notification` was the door underneath
      every role gate on the notification surface, and it is wider than all of
      them. Found while auditing the Flutter port; the hole is upstream and
      predates it.

      The function is `security definer`, granted to `authenticated`, and its
      only role check is `v_org is null or v_actor is null or not
      public.jwt_is_staff()`. Everything else is conditional on an argument
      being non-null, and every one of those arguments defaults to null. So any
      staff principal -- **including a trainer**, whom `member_message_target`
      refuses by name -- can call it directly with `p_to` set to any number and
      `p_body` set to anything, and the gym's gateway carries it on the owner's
      credits. Passing `p_member_id` additionally logs it against that member's
      profile, and `notifications_opt_out` is checked only inside
      `send_member_notification`, never here -- so `docs/notifications.md` §2's
      "opt-out is not overridable" is true of the wrapper and false of the
      outbox. A row enqueued with no `p_branch_id` carries `branch_id is null`
      and is then readable by every staff member in the org.

      The Flutter client is not the exposure: it calls this from exactly one
      place, the owner-only Send test. PostgREST exposes the function to
      anyone with a staff JWT regardless of what any client calls.

      Three ways to close it, cheapest first: (1) check the caller's role
      against `{owner, manager, front_desk}` the way `member_message_target`
      does, and check `notifications_opt_out` when `p_member_id` is not null;
      (2) require `p_branch_id` and let `has_branch_access` do the work;
      (3) `revoke execute ... from authenticated` and let the four wrappers
      (`send_member_notification`, `send_visitor_notification`, the sweeps, the
      test send) be the only doors -- which needs the console's `sendTest` and
      the Flutter one to move to a wrapper first.

      **Closed by `20260912110000_enqueue_notification_role_and_consent.sql`**
      (remote version `20260912090124`), taking option (1): a
      `jwt_can_serve_members()` check -- the same helper, and therefore the same
      `{owner, manager, front_desk}` set, that `member_message_target` already
      used -- plus an opt-out check whenever `p_member_id` is given. Option (3)
      was not taken because both clients' Send test calls this function
      directly; moving them onto a wrapper first is a separate change.

      Nothing that worked stopped working, and that was checked rather than
      assumed: the live catalogue says the only callers are
      `send_member_notification` and `send_visitor_notification`, both SECURITY
      DEFINER -- which does not change whose JWT the `jwt_*` helpers read, so a
      front desk calling them still passes -- and the nightly sweeps insert into
      `notification_messages` directly and never touch this function.

      Verified against the live project rather than re-read: a trainer's call is
      refused `insufficient_privilege` "Your role cannot send messages"; a send
      naming an opted-out member is refused `check_violation` "That member has
      asked not to receive messages", at the outbox as well as at the wrapper;
      and a front desk's ordinary call still succeeds. The probes used an
      unnormalisable address so nothing was dialled, and every probe row and
      throwaway function was dropped afterwards -- the message count is
      unchanged at 10 and no member is left opted out.
      `get_advisors(security)` reports no new category. Both cases are now in
      `supabase/tests/notifications.sql`, so the hole cannot reopen quietly.

- [ ] **2026-09-12** `docs/notifications.md` §4 is out of date: it lists SMSPasal
      among the gateways whose payloads are "not proven". They are now proven.
      The live project carries an active `smspasal_sms` gateway with a
      Vault-held token, a registered sender (`TN_ALERT`), the carrier split
      configured (`sender_ntc` / `sender_ncell`) and a balance read back, and
      ten `dues_reminder` / `test_message` rows have gone out with
      `provider_status` 200 and a `provider_message_id` from the gateway. Sparrow,
      Aakash, Viber and Resend remain unproven. Update §4 so the next reader does
      not re-investigate something that has already happened.

- [ ] **2026-09-12** The notification surface now has a **second consumer**. The
      Flutter app ports `/notifications` and `/settings/notifications` whole
      (`logfitness_flutter/TASKS.md`, "Notifications parity"), so the four
      notification tables, the four notification enums and fourteen RPCs --
      `enqueue_notification`, `retry_notification`, `cancel_notification`,
      `member_notification_preview`, `send_member_notification`,
      `visitor_notification_preview`, `send_visitor_notification`,
      `notification_template_preview`, `org_notification_locale`,
      `notification_has_credential`, `set_notification_credential`,
      `clear_notification_credential`,
      `request_notification_gateway_balance`,
      `read_notification_gateway_balance` -- are now load-bearing for a binary
      that updates on a store's schedule rather than on deploy. Adding an
      argument with a default is safe; reordering or renaming one is not. The
      same goes for the enums: the Dart mirrors throw on an unknown wire value
      **by design**, so adding a value to `notification_event`,
      `notification_status`, `notification_channel` or `notification_provider`
      needs a client release *before* anything can emit it. Push is the only
      half that did not port -- `device_tokens`, `register_device_token`,
      `revoke_device_token` and `push-fanout` still have no caller anywhere.

- [ ] **2026-09-12** `lib/db/notifications.ts`'s `enqueueNotification` is one
      argument behind the function. `20260912100100_visitor_messages.sql` drops
      the nine-argument `enqueue_notification` and recreates it with
      `p_visitor_id uuid default null`; the TypeScript wrapper was never
      updated, so nothing the console enqueues by that path can be attributed to
      a visitor. The Flutter repository passes it. Harmless today -- the visitor
      surfaces go through `send_visitor_notification`, which sets it -- but the
      wrapper and the function should agree.

- [ ] **2026-09-20** The three new `notification_event` values must reach the
      Flutter app before any gym switches the rules on. The Dart mirrors throw
      on an unknown wire value **by design** (see the 2026-09-12 note above), so
      a member-facing build that reads a `member_welcome`, `payment_received`
      or `dues_cleared` row in the notification log will throw on it. The rules
      ship disabled, which is what buys the time: nothing emits until an owner
      ticks a box, and that box is on the web console only. Add the three
      values to `logfitness_flutter`'s `NotificationEvent`, its label map and
      its count test, ship that build, and only then tell a gym the feature
      exists.

- [x] **2026-10-12** Scope decision: RFID card check-in is in v1. CLAUDE.md
      lists "biometric hardware" as excluded; the user decided on 2026-10-12 to
      build an RFID door reader (cards, not biometrics) with attendance and an
      allow/deny decision. Staff cards, relays/turnstiles and biometrics stay
      out. See Phase 2.

- [ ] **2026-10-12** Switch `check_in_member` to `attendance_snapshot()`. The
      membership/dues/banner read was lifted out verbatim for `rfid_check_in`,
      but `check_in_member` still carries its own inline copy, so the desk and
      the door can drift. Replace the inline block with a call -- same
      signature and jsonb shape, since it is the Flutter app's contract.

- [ ] **2026-10-12** Denied card taps leave no trace. `rfid_check_in` writes
      attendance only on an allow, and an unknown card only lands in
      `unassigned_card_scans`; a member refused for dues or an expired plan is
      invisible to the desk. Add a `card_scan_log` (org/branch scoped, RLS,
      pruned) if gyms ask "who tried to get in".

- [ ] **2026-10-12** The firmware talks HTTPS with `setInsecure()` -- no
      certificate check -- so the device key could be read by anyone who can
      intercept the reader's traffic. Pin the Supabase root CA in the sketch
      (and plan for its rotation) before a gym runs a reader on a shared
      network.

- [x] **2026-10-12** Staff cards are unsupported. `member_cards` is members
      only; a trainer tapping in gets `unknown_card` and lands in the
      unassigned inbox. Staff attendance by card needs its own table and a
      decision about what a staff "check-in" means.
      **Done 2026-11-04 (online taps):** `staff_cards` + `staff_attendance`,
      `assign_staff_card` / `revoke_staff_card`, `rfid_check_in` step 2b, the
      staff screen's Card panel and Attendance tab. A tap clocks in; a later tap
      (after 2 minutes) clocks out; a shift open for 16 h is closed as forgotten
      with no invented clock-out time. Test: `supabase/tests/staff_cards.sql`.
### Check-out setting (shipped 2026-11-05, web only)

- [x] `orgs.settings.track_check_out`, owner-only in Settings, default off.
- [ ] The Flutter staff app (`../logfitness_flutter`) still shows check-out
      everywhere and calls `check_out_member`. Teach it to read
      `orgs.settings.track_check_out` and hide the same things (in-gym roster,
      check-out button, out/duration) when it is not `true`.
- [ ] Nothing records a check-out at the door yet. Turning the setting on only
      brings back the desk's manual Check out. A real exit reader would need its
      own device kind (a reader that answers "out" instead of "in"), a
      `rfid_check_out` path beside `rfid_check_in`, and `check_out_member` for the
      card's member. Not designed; the setting is the switch for when it exists.

### Staff cards, Phase 3: offline readers and firmware 1.3.0 (built 2026-11-06; flash + on-reader check pending)

**Status 2026-11-06.** Done: server migration `20261106100000_staff_cards_offline.sql`
(`staff_clock_tap` with `p_at`, `rfid_sync_cards` sends staff as `S`,
`rfid_log_offline` replays staff taps oldest first), gate
`supabase/tests/staff_cards_offline.sql` (passes), `rfid_offline_sync.sql` and
the new gate are now in `db:test`, `rfid-sync` header comment, firmware 1.3.0
(`CV_STAFF`, `CLOCK IN/OUT` screen, staff never deduped to one per day). Shipped
in the same firmware: **cache-first taps** (a cached ALLOW opens the door with
no HTTPS round trip; taps took 3-5 s online; sync every 3 min instead of 15).
Still open: flash 1.3.0 on each reader and walk the checks in "4. Tests and
rollout" below on the real hardware. The spec below is kept as written.

Phase 2 shipped the online path (2026-11-04). Until this phase is done an
**offline reader answers a staff tap as `UNKNOWN CARD`** (staff UIDs are not in
its cached list), and a staff **clock-out shows "ALLOW / WELCOME"**, same as a
clock-in. Everything below needs every reader re-flashed (USB, one at a time) and
the server changes applied BEFORE the firmware ships, so an old reader keeps
working against the new server throughout.

**Why the order is safe.** `rfid_sync_cards` sends each card as
`[uid, until YYYYMMDD, code]`. Firmware 1.2.0's `cacheLookup()` treats any
status letter it does not know as expired (`default: return CV_EXPIRED`), so a
new staff code `S` is read by old readers as "expired" (deny), which is exactly
today's behaviour. New server first, firmware second, nothing breaks.

**1. Server: `rfid_sync_cards` sends staff UIDs** (new migration, redefine from
`20261014100200_rfid_offline_review_fixes.sql`; keep signature and
service_role-only grants):
- Emit a line `[uid, <open-ended date>, 'S']` for each LIVE `staff_cards` row
  whose staff member is `status = 'active'` AND (role `owner` OR the device's
  branch is in `staff.branch_ids`). Use `rfid_open_ended_date()` for the date.
  Staff who may not enter at this branch get no line, so that reader answers
  unknown, same as online `staff_wrong_branch` would deny.
- Paging is by `card_uid > p_after order by card_uid limit v_limit + 1` over
  `member_cards`. Staff lines must come out in the SAME global `card_uid` order
  or `last_uid`/`more` break. Build the loop over a `union all` of the member
  rows and the staff rows, then `order by card_uid`. Do not page them as two
  passes.
- A deactivated or revoked staff card drops out at the next sync (the reader
  re-syncs on its schedule). The exposure window is the same as for members: the
  length of an outage plus the sync interval. Say so in the README.

**2. Server: `rfid_log_offline` replays staff taps** (same migration):
- Resolve the UID against `staff_cards` first, then `member_cards`
  (`assert_card_uid_free` guarantees at most one).
- Staff taps must be replayed **in `ts` order per person**, through
  `staff_clock_tap`. **`staff_clock_tap` currently uses `now()` for everything**
  (the 2-minute double-tap rule, the 16 h forgotten-shift rule, `clocked_in_at`,
  `clocked_out_at`). Add an optional `p_at timestamptz default null` and use
  `coalesce(p_at, now())` throughout, with `in_source`/`out_source` =
  `'offline_card'`. Without this a batch uploaded at 6 pm would stamp a 9 am tap
  as 6 pm.
- Guard: ignore a staff tap whose `p_at` is earlier than that person's latest
  `clocked_in_at` (an online tap already recorded after the outage). Count it as
  `duplicate`.
- Same clamp as members: a `ts` more than 5 min in the future or 7 days in the
  past becomes `now()` and counts as `clamped`.
- Return a new `staff_clocked` counter beside `accepted/duplicate/unknown/clamped/bad_uid`.
- Do NOT write staff taps into `attendance`, and do not add them to
  `unassigned_card_scans`.
- Edge Function `supabase/functions/rfid-sync/index.ts`: update the header
  comment for the new `S` code and the `staff_clocked` counter, check it passes
  the RPC reply through unchanged, and redeploy via the Supabase MCP.

**3. Firmware `firmware/rfid-check-in/rfid-check-in.ino` -> 1.3.0:**
- Bump `FW_VERSION` (line ~127) to `"1.3.0"` and the version text in
  `firmware/rfid-check-in/README.md` (it also documents the offline section,
  "Offline mode (fw 1.1.0)").
- `cacheLookup()` (~line 971): add `case 'S': return CV_STAFF;` and add
  `CV_STAFF` to the `CacheVerdict` enum (~line 187). A staff line has no real
  expiry, so do not compute `days` for it.
- `applyOfflineFallback()` (~line 1072): treat `CV_STAFF` like `CV_ALLOW`
  (`RES_OFFLINE_ALLOW`, door opens) but show `STAFF` instead of `N Days Left`
  (`r.hasDays = false`), and enqueue the tap.
- **`enqueueEvent()` (~line 1015) dedupes to one event per card per day.** That
  is right for a member and WRONG for staff: it would drop the clock-out. Skip
  that dedupe for staff UIDs; use a short window instead (ignore a repeat of the
  same UID within 60 s, matching the server's 2-minute guard). `EventRec` has no
  kind field and does not need one: the server decides staff vs member by UID.
- Optional but wanted: when the online reply has `kind: 'staff'`, `drawResult()`
  (~line 632) shows `CLOCKED IN` / `CLOCKED OUT` (from `clock`) instead of
  `WELCOME`. `reason` is `staff_in | staff_out | staff_already_in`; the OLED has
  21 characters per line.
- `/cards.bin` records (`CardRec`: uid, until, st char) already hold any status
  letter, so the file format does not change and no settings-magic bump is needed.

**4. Tests and rollout:**
- Extend `supabase/tests/staff_cards.sql` (or add `staff_cards_offline.sql` and
  list it in `package.json` `db:test`): staff UIDs appear in `rfid_sync_cards`
  with `S`, only for active staff with access to that device's branch, in global
  `card_uid` order across page boundaries; `rfid_log_offline` replays a staff
  in/out pair with the TAP time not the upload time, drops a stale tap, counts
  `staff_clocked`, never writes `attendance`.
- `supabase/tests/rfid_offline_sync.sql` exists but is NOT in the `db:test` list;
  run it and add it while you are in here.
- On a real reader: sync, pull the network, tap a staff card twice a few minutes
  apart (expect two events), restore the network, check `staff_attendance` shows
  in and out at the tap times with source `offline_card`. Then tap a member card
  offline to confirm members are unchanged.
- Flash order: apply the migration, deploy the edge function, then flash readers
  one at a time. Old firmware keeps denying staff offline until flashed.

**Related, not Phase 3:**
- [ ] Forgotten clock-outs need a manual correction (owner or manager, reason
      required, audited). A shift nobody clocked out of shows "No clock-out
      recorded" and counts toward no hours. Add a `correct_staff_attendance`
      RPC and a button on the staff Attendance tab. `staff_attendance` is
      immutable except `clocked_out_at` / `out_source` / `notes` (guard trigger),
      so a correction closes the shift; it cannot rewrite a clock-in.
- [ ] Staff cards in the Flutter app (`../logfitness_flutter`): assign/revoke on
      a staff screen, mirroring `member_card_sheet.dart`. Web only today.
- [ ] Staff attendance in reports (hours per person per month, late/absent). Not
      requested; this phase only records presence. Payroll/HR stays out of scope.

- [x] Cards page: "Assign to member" only showed on chip-linked cards, so a fresh
      batch (168 of 170 unlinked) had no assign button anywhere. It now shows on every
      free card; an unlinked one also asks for the chip (tap picker) and the existing
      `assign_card_stock_to_member` RPC links and assigns in one step.

## Ship: bulk retry, reader IP, SMS centre number (built 2026-12-11, branch `feat/bulk-retry`)

Order matters: the web code reads new columns, so the database goes first.

- [x] Apply migrations `20261211100000`, `100100`, `100200` (in that order, each on its own)
- [x] Deploy Edge Function `rfid-sync` with `verify_jwt: false` (readers have no JWT)
- [x] Commit, PR, merge. Leave out `components/staff/team-manager.tsx` (separate change) and `firmware/door-lock-8266/build/` (holds secrets)
- [ ] Click through in a browser: bulk retry, Devices, Phone → Settings
- [ ] Rebuild into `firmware/door-lock-8266/build/` before flashing: it holds old firmware
- [ ] Flash front reader (1.4.3) and women gate (8266-1.3.1)
- [ ] After flashing: IP shows on Devices; "Read from SIM" shows the SMS centre number
- [ ] Note that number before ever changing it. Then restart the SIM and read again (not yet proven it survives a restart)

## Ship: Reports redesign (built 2026-12-11, branch `feat/reports-insights`)

- [x] Migration `20261211200000` applied; merged 2026-12-11 (#42)
- [ ] Click through `/reports` and each report in a browser, light and dark, phone width, print
- [ ] Later, if the front desk works the lists: "called" ticks
- [ ] Later, once there is enough history: renewal rate and retention by join month

## Ship: Dashboard around today (built 2026-12-11, branch `feat/dashboard-today`)

- [x] Apply migration `20261211210000`, owner review, PR and merge
- [ ] Click through signed in as owner, front desk and trainer

## Ship: Compact screens, member profile, visitors (built 2026-12-11, branch `feat/compact-ui`)

- [x] Less padding and radius; report links on top; chart blank space fixed
- [x] Member profile: header actions, photo, vitals, visit calendar, timeline, follow-up notes (`member_notes` applied, RLS test passed)
- [x] Undo check-in on the profile (`undo_check_in` applied, test passed); one-line check-in answer; softer input focus
- [ ] Owner checks it signed in: check-in and undo, photo from a phone, add note and mark done
- [ ] Undo on the Check-in screen too (RPC is ready), if wanted
- [x] Toasts for saves across the app; member edit returns to profile
- [x] Visitors call-back list, log call, edit, link already-members (`visitor_follow_up` applied; match function blocks other gyms)
- [ ] Owner checks Visitors signed in: log a call, edit, mark joined
- [x] Commit, PR and merge (asked 2026-12-11)

- [x] `member_notes` writes require branch access to the member's home branch (security review 2026-12-11)
- [x] Users & Roles opens on the Staff tab first

## Ship: Retry options (built 2026-12-11, branch `feat/retry-options`)

- [x] Checkboxes by reason, held-back groups, batch size; counts and sending use one function
- [x] Invite again: audiences, PIN-free reminder, gap and batch (migration `20261212020000_app_invite_again`, applied; test `supabase/tests/app_invite_again.sql`)
- [x] Review fixes: one bulk send at a time, hidden-link check, counts match what is sent (migration `20261212030000_app_invite_again_guards`)
- [x] Commit, PR, merge (asked 2026-12-11)
- [x] Security review: braces could carry a typed link; fixed in `20261212040000_app_invite_link_check` (applied)
- [ ] Owner checks both boxes signed in on the live site

## Ship: Retry from the Failed pill (built 2026-12-11, branch `feat/retry-popup`)

- [x] Popup with one tick per message; table checkboxes removed
- [x] `20261213000000_sms_unsent_not_a_try` applied, `sms_unsent_not_a_try.sql` passed (rolled back)
- [x] Commit, PR, merge (asked 2026-12-11)
- [ ] Owner checks the popup signed in on the live site
- [ ] Owner calls Ncell about the SMS block and raises "pause after refusal" to 60 min

## Ship: When each message goes (built 2026-12-11, branch `feat/queue-timing`)

- [x] Queue states and times in the log; queue line above the table
- [x] `20261213010000_pin_messages_waiting_times` applied
- [x] "Send next" button; `20261213020000_send_next` applied, `send_next.sql` passed (rolled back)
- [x] Commit, PR, merge (asked 2026-12-11)
- [ ] More than 500 waiting PIN texts would skew queue places (`pin_messages_waiting` returns the newest 500)
- [ ] Owner checks the log signed in on the live site

## Ship: Loading, announcements, visitors, app invite (built 2026-12-18, branch `feat/ui-perf-pass`)

- [x] Phone: conversation click and tab switch show a skeleton at once; thread loads on its own
- [x] Visitors: "Already members" tab replaces the banner + popup; matches drop off 14 days after joining
- [x] Automatic message "Invite to member app", on by default; `20261218120000_auto_app_invite` applied, `auto_app_invite.sql` passed (rolled back)
- [x] Announcements: table fits the screen, "More" shows the full message, message templates, dialogs never taller than the screen
- [x] Gym logo in the sidebar; running-total compare charts on Revenue and Attendance
- [x] Payments tabs + filters, check-in, cards, staff, member pages: instant pending state (`components/app/pending-nav.tsx`), skeletons matched, parallel reads
- [x] "Not the same person" dismiss on Already members: `20261218130000_visitor_member_dismissals` applied (`visitor_member_dismissals` + `dismiss_visitor_member_match`, visitors.manage, audited, idempotent; per pair, also hides the "Already a member" badge), `visitor_member_dismissals.sql` passed (rolled back)
- [ ] No undo for "Not the same person" yet (owner could delete the row via SQL only); Flutter staff app not wired to `dismiss_visitor_member_match` yet
- [ ] Dashboard "Money this month" card onto the shared `period-compare-chart`
- [ ] Already members: apply the 14-day window in SQL before DISTINCT ON (a same-name older member on a shared number can hide a new joiner)
- [ ] Dialog close X scrolls away in long dialogs (needs inner scroll area in components/ui/dialog.tsx)
- [ ] Owner checks every screen signed in on the live site

## Ship: Coupons (built 2026-12-23, branch `feat/coupons`)

Design: `docs/superpowers/specs/2026-12-23-coupons-design.md`

- [x] Coupons page (`/coupons`, permission `coupons.manage`): create, edit, duplicate, switch off, delete while unused, who used it; COMEBACK500 / COMEBACK1000 presets
- [x] Renew and Register: None / Coupon / Other; the database judges the sale and counts the use; cancelling gives the use back
- [x] Daily collection lists coupon money by code
- [x] Apply `20261223130000_coupons.sql` through MCP (2026-12-23)
- [ ] Signed-in check: one coupon sale on renew and on register, then cancel it
- [ ] Two desks taking a coupon's last use at once: not testable in PGlite (one connection)
- [ ] "Adjust price" on a coupon sale replaces "Coupon CODE" on the invoice without a warning
- [ ] Coupons in Gym Tross

## Ship: Win-back offers, breadcrumbs (built 2026-12-23, branch `feat/win-back-offers`)

Order matters: apply the migration first, then deploy the web code.

- [x] Reports → Expired members: who did not renew, by days since the plan ended (1–30, 31–60, 61–90, 90+, custom), plus a Left tab; CSV; "Send offer to N" opens the composer with those people picked
- [x] Announcement composer is a page (`/announcements/new`), not a dialog, with a day range for expired members and two templates: Rs 500 off (31–60 days), Rs 1000 off 6 months (61+). The offer is only text: the desk enters the discount at renewal
- [x] A send carries a request id (`announcements.request_id`), so a retry after a lost answer cannot text everyone twice
- [x] Someone who already bought a renewal that starts later is not on the report and gets no offer
- [x] Breadcrumbs in the top bar; branch switcher taken out of it (`components/app/branch-switcher.tsx` kept, `?branch=` still works)
- [x] Member profile: "Missing" sits under the details, time beside the joined date, Branch is a row in Current plan, notes box is one line and grows with the text
- [x] Apply `20261223100000_expired_days_audience.sql` through MCP (2026-12-23)
- [ ] Signed-in check of the report, composer and member profile
- [ ] Two simultaneous sends with one request id: not testable in PGlite (one connection)
- [ ] New home for the branch switcher (matters once there is a second branch)

## Ship: Quick registration, split payments, member details (built 2026-12-18, branch `feat/registration-quick`)

- [x] Discount reason "Asked for a discount": `20261218150000_discount_reason_requested` applied (`discount_reason` gains `requested`, before `other`, no note needed); `DISCOUNT_REASON_LABELS` updated (every picker, invoice, receipt and the discount report read it)
- [x] New member form is quick: name, phone, branch (picker hidden when there is only one), then the plan + payment; email, birthday, gender, profession, blood group, address, emergency contact, notes and photo sit behind a closed "More details" that opens itself on a field error
- [x] Split payment across two methods on registration and renewal: `20261218150100_split_payment_methods` applied (`renew_membership` / `register_member` take optional `p_payments` jsonb, one payments row per method, one receipt SMS quoting the total); `split_payment.sql` passed (rolled back)
- [x] Profession + blood group on members (`members.profession`, `members.blood_group`, check constraint A+..O-), `register_member` `p_profession` / `p_blood_group`, edit form + profile
- [ ] Remove the retired `renew_membership_pre_split_20261218` / `register_member_pre_split_20261218` (execute revoked; the applying session could not confirm a DROP)
- [ ] Flutter staff app: `requested` discount reason (enum added in the app repo; regenerate `membership_rpc_results.g.dart`), `p_payments` split, `p_profession` / `p_blood_group`
- [ ] Standalone record-payment dialog has no split (one payment row per entry already; two entries do the same job)
- [ ] Signed-in check of registration + renewal split on the live site
- [ ] Offer "Asked for a discount" in the pickers once Gym Tross 2.2 is live (drop the filter in `DISCOUNT_REASON_CHOICES`, lib/members.ts)
- [ ] Decide: expired (lapsed) members also block a visitor entry today -- only left/archived are let through; the migration comment says former members can come back as leads
- [ ] `visitor_member_matches` does not skip left members while the visitor trigger lets them through
- [x] Device keys wait until first used; SIM switch and rotate no longer lock the door (`20261221100000_safe_device_keys`)
- [ ] Gym Tross: Devices screen still says the old key stops at once; add the waiting state, cancel and block-now
- [ ] Firmware (fw 1.4.2, Front Desk): only the first card sync after a boot is saved; later ones get HTTP 200 from the server but fail on the reader and back off to 10 min (6/h on 2026-12-20 too, before any key trouble). Known cards stay instant for 3 days, then taps go to the server. Read the abort reason from serial.
- [ ] `sms_single_route.sql` ("give-up with the modem online") fails on `main` in a local PGlite replay: a trigger seems to overwrite the `retry_window_started_at` the test inserts
- [ ] Drop `register_member_pre_split_20261218` and `renew_membership_pre_split_20261218` (needs confirm)

## Ship: Visitors list as columns (built 2026-12-23, branch `feat/visitors-table-columns`)

- [x] Visitors list has columns: Name · Number (call + WhatsApp beside it) · Notes (first line, "More" opens the whole note) · Date added (visit date + how long ago / next call) · Logs (SMS count + last call; click for the message history) · Actions (Log call, Register, menu). Stacks below `@5xl`
- [x] `listVisitorMessageLogs`: one query per page over `notification_messages.visitor_id`, latest 10 per visitor
- [ ] Signed-in check of the visitors list at 1366×768 and on a phone
- [ ] Database unique rule for one visitor per number (only the Server Action checks today; merge the ~7 older duplicate numbers in the LOG Fitness visitor log first)
- [ ] `notification_messages` staff SELECT policy has no permission check: any staff (trainer included) can read message bodies over PostgREST. Add `has_permission('notifications.view') or has_permission('visitors.manage')` (pre-existing, found in the PR #59 review)
- [ ] Call history is only text in `visitors.note` plus `last_contacted_at`; a calls table would let Logs count calls

## Open questions (from the PRD)

- [x] Which SMS/Viber gateway for Nepal, and cost per message at chain volume?
      Answered as a per-org setting rather than one choice, with adapters for
      Sparrow, Aakash, Viber and any HTTP gateway. Costs in `docs/notifications.md`,
      quoted rather than contracted.
- [ ] Do chains need branch-specific pricing for the same plan?
- [ ] Is the home branch binding for billing, or can any branch collect a renewal?
- [ ] What existing Excel formats must be migrated at onboarding?
- [ ] Phone OTP member login — deferred; invite/email is the v1 path
- [ ] Nepali-language UI at launch, or English-only for staff?

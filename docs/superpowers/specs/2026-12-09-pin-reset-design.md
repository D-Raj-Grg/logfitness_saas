# Forgot PIN / PIN reset — design (approved 2026-12-09)

## Why
Members of LOG Fitness sign in to the members' app (Flutter) with card no or
phone + a 6-digit PIN. Today the login screen only says "Forgot your PIN? Ask
the front desk." — the member cannot do anything from the app, and the desk
hears about it only when the member walks in. No SMS OTP exists, and the owner
does not want one.

## Goals
- A member who forgot their PIN can ask for a new one from the login screen.
- The desk sees the ask immediately (badge, dashboard card, live toast), like
  renewal requests.
- The desk can send a new PIN by SMS to the phone on the member's record,
  without ever seeing it, or hand one over at the counter (existing dialog).
- An owner setting turns on **auto-send**: a request immediately texts a fresh
  PIN to the phone on record.
- The member is always told clearly: visit reception if no SMS arrives.

## Non-goals
- OTP / verification codes.
- Self-service reset by "security questions" (phone, last payment amount).
  Rejected: phone is not secret, last payment is one of a few plan prices, and a
  PIN yields the door QR, so it would let anyone who knows a phone walk in.
- Members changing their own PIN inside the app (separate feature).

## Anti-goals (failure even if it "works")
- The request API reveals whether a card/phone belongs to a member.
- A stranger can lock a member out or spam their phone by hammering requests.
- A new PIN is readable by staff afterwards (message log) or written to logs.
- The SMS goes to any number other than the phone on the member's record.

## Approaches considered
1. **Request → desk, optional SMS delivery, optional auto-send (chosen).**
   PIN only ever leaves the server toward the phone on record or the desk
   dialog; the setting lets the owner trade convenience vs control.
2. Security questions self-reset — rejected (see Non-goals).
3. SMS OTP then member chooses PIN — owner ruled out OTP; also needs the same
   SMS path, more app screens, no gain over sending the PIN itself.

## Design

### Database (logfitness_saas, Supabase)
- `notification_event` enum gains `pin_reset` (own migration; enum values
  cannot be used in the transaction that adds them).
- Table `pin_reset_requests`, modelled on `renewal_requests`: `org_id`,
  `member_id`, `status` (`pending` | `done` | `rejected`), `request_count`,
  `requested_at`, `last_requested_at`, `delivery` (`sms` | `desk` | null),
  `handled_by`, `handled_at`, audit + updated_at triggers. One pending row per
  member (partial unique index); asking again bumps the count. Staff of the org
  read rows in reachable branches (RLS like renewal_requests); realtime enabled.
- `public_pin_reset_request(p_org_slug, p_identifier)` — service_role only.
  Resolves the member with `member_login_lookup`. Unknown member → returns the
  same answer as a known one. Upserts the pending row. If the org setting
  `pin_reset_auto_sms` is true, `org_can_send(org,'sms')`, the member's phone
  normalises (`normalise_msisdn`), the member is not staff-linked, and no
  `pin_reset` SMS was queued for this member in the last 24 h: generate PIN,
  store hash (same as `set_member_pin`), queue SMS, mark request `done`,
  `delivery='sms'`. Otherwise the request stays pending for the desk.
  Returns `{ result: 'ok', mode: 'sms' | 'desk' }` where mode is the **org
  setting** (and SMS capability), never per-member, so no enumeration.
  Caps: per-org pending/ask ceiling like renewal (`renewal_request_org_cap`).
- `send_member_pin_sms(p_member_id)` — staff (same authorisation as
  `set_member_pin`: owner/manager/front desk, branch reach). Generates PIN,
  stores hash, queues SMS, returns `{ result:'ok', to: '98xxxxx038' }` (masked)
  — never the PIN. Errors with a clear sentence if SMS can't be sent (no
  gateway/modem) or the phone is not a valid mobile.
- Any PIN set (`set_member_pin`, `send_member_pin_sms`, auto) closes the
  member's pending request (`done`, `delivery` = `desk`/`sms`). A desk "Dismiss"
  marks `rejected` via `handle_pin_reset_request`.
- SMS body (English; Nepali if `notification_locale='ne'` — builder's call
  whether to add it): `LOG Fitness: your new app PIN is 482915. Didn't ask for
  it? Call reception.` Gym name from org. dedupe_key
  `pin_reset:<member_id>:<epoch>`.
- PIN never kept readable: a trigger on `notification_messages` replaces the
  6-digit PIN in `body` with `******` once a `pin_reset` row reaches `sent`,
  `skipped` or `cancelled`; the staff read policy hides `pin_reset` rows until
  then. Members' own read policy unchanged.
- Setting `pin_reset_auto_sms` (boolean, default false) added to
  `set_org_setting` (owner only, as every org setting today).

### Edge function `pin-reset` (new, verify_jwt false)
`POST { org_slug, identifier }` → calls `public_pin_reset_request` with the
service role. Shape checks as `member-login` (identifier digits 1–15). Per-IP
limits in memory (e.g. 5 asks / hour / IP, bad-shape bodies count against a
read window like `visit-request`). Always `{result:'ok', mode}` or
`rate_limited` / 400. Never logs identifiers.

### Console (Next.js)
- `/members/requests` page gets a "PIN resets" section (or tab) beside renewal
  requests: member, card no, phone, asked N times, when. Actions:
  **Send new PIN by SMS** (primary when SMS possible), **Generate & hand over**
  (opens existing PIN dialog), **Dismiss**.
- Sidebar badge + dashboard card count pending PIN resets (alongside renewals).
- Live toast "<name> forgot their app PIN" via realtime (copy
  `RenewalLiveAlerts`).
- Member profile PIN card/dialog gains **Send new PIN by SMS**.
- Settings: toggle "Auto-send a new PIN by SMS when a member asks" with helper
  text that it uses the SIM / SMS gateway and texts only the phone on record.
- Message log shows `pin_reset` events with a label ("App PIN reset").

### Members' app (logfitness_membership_flutter)
- Login: "Forgot your PIN?" becomes a text button → bottom sheet: identifier
  field (pre-filled from the login field), "Request new PIN" button, short
  explainer. Validation same as login identifier.
- Result screen/sheet state:
  - `mode=sms`: "If this matches a member, we'll text a new PIN to the phone
    registered with the gym. It can take a few minutes. No SMS? Visit
    reception with your card."
  - `mode=desk`: "Request sent to the front desk. Visit reception with your
    card or photo ID to get a new PIN — they may also text it to you."
  - `rate_limited`: "Too many requests. Try again later or visit reception."
  - Network error: retry.
  - Button "Back to sign in".
- Strings in `app_en.arb` (+ Nepali file if present). Release as 1.2 after 1.1
  clears review.

## Constraints
- Supabase changes via MCP `apply_migration` + mirrored files
  (`supabase/migrations`), explicit revoke/grant on every new function, check
  advisors. SQL tests via the MCP rollback trick.
- Another session is active on the main `logfitness_saas` checkout
  (`feat/sms-single-route`, touches SMS routing); this work lives in worktree
  `logfitness_saas-pinreset` on `feat/pin-reset` and must rebase onto whatever
  lands first.
- Old app builds keep working (no change to `member-login`).

## Left to the builder
- Exact cap numbers; Nepali SMS copy; whether PIN resets are a tab or a
  section on the requests page; table/visual details following existing
  renewal-request components.

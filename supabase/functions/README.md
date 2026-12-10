# Edge Functions

Seven functions are deployed. Each one's header comment is the authoritative
statement of its auth model; this table is the index.

| Function | Purpose | `verify_jwt` | How the caller authenticates | RPCs called (who may execute them) | Env / secrets |
|---|---|---|---|---|---|
| `rfid-check` | Door reader posts a card UID (`{ uid, ts?, fw? }`) and gets allow/deny for the OLED and buzzer. | `false` | `x-device-key` header (the device key minted by `register_device` / `rotate_device_key`). The key is sha256-hashed here; only the hash reaches Postgres, which derives org and branch from the device row. | `rfid_check_in(p_key_hash, p_card_uid, p_scanned_at)` — `service_role` only | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` (injected by the platform) |
| `rfid-sync` | Offline mode for the reader: `GET` pages the card list as `UID,YYYYMMDD,C,Name` lines; `GET ?qr=1` returns `{ qr: {qr_id, secret_b64}, server_time }` for the door QR; `POST { events }` backfills taps let in while offline (max 100). | `false` | Same as `rfid-check`: `x-device-key`, hashed before it reaches Postgres. | `rfid_sync_cards(p_key_hash, p_after, p_limit)`, `rfid_log_offline(p_key_hash, p_events)`, `rfid_qr_config(p_key_hash)` — `service_role` only | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |
| `rfid-poll` | Door reader asks whether a member has scanned its QR: `GET` -> `{ unlock: {member_name, member_code, days_to_expiry, status} \| null, server_time }`. An unlock is handed out once and expires after 20 s. | `false` | `x-device-key`, hashed here; only the hash reaches Postgres. | `rfid_poll_unlock(p_key_hash)` — `service_role` only | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |
| `push-fanout` | Sends an FCM HTTP v1 push to one member, a list, or every live member of a branch. | `true` | Two layers: the gateway checks the Supabase JWT, then the function builds a client with the caller's own JWT and calls `current_staff()` through RLS to prove the caller is active staff of the org named in the body (and can reach the branch). Only then does it switch to the service role to read device tokens and write `push_log` / `device_tokens`. | `current_staff()` — `authenticated`, RLS-scoped, via the caller's JWT. Token reads and log writes via service role. | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `FCM_SERVICE_ACCOUNT_JSON` (project secret; unset → 503, send path unverified) |
| `qr-token` | **Retired.** Answers `410 Gone`. QR tokens are minted and verified in Postgres (`mint_qr_token` / `verify_qr_token`). Still deployed only because the MCP server has no delete-function tool. | n/a (stub) | None — every request gets 410. | None | None |
| `public-balance` | The public balance API behind the QR on a printed member card: `GET ?org=&c=<token>` → masked name, plan, status, days left; `POST /renew-request` files a "please renew me" request. `<token>` is the random per-card link key in the QR (`0004_k3x9q2mf`); a printed number alone is refused (400). | `false` | No caller secret: the page is opened by a member in a browser off a printed QR. The service role is used solely to call two RPCs that are executable by `service_role` only; the org is resolved by slug in Postgres and nothing in the request is trusted for identity. Input is shape-validated before the RPC. Best-effort per-instance IP rate limit (30/min); the DB `too_soon` rule is the real backstop for renew requests. | `public_card_balance(p_org_slug, p_token)`, `public_renewal_request(p_org_slug, p_token, p_phone, p_note)` — `service_role` only | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`; optional `BALANCE_ALLOWED_ORIGINS` (comma-separated origins for CORS; unset = `*`) |
| `member-login` | PIN login for the members' Flutter app: `POST {org_slug, identifier, pin}` (`pin` is exactly 6 digits, else 400) -> `{result:'ok', access_token, refresh_token, expires_in}` / `invalid` / `locked` / `rate_limited`. | `false` | The PIN is the credential. Service role calls `member_login_lookup` + `verify_member_pin` (both `service_role` only), ensures a synthetic auth user and mints a session via `generateLink(magiclink)` + `verifyOtp`. Unknown member and wrong PIN answer identically. Best-effort in-memory limits: 10/min per IP (last `x-forwarded-for` hop), 60/10 min per org; the DB lockout is the real backstop. No CORS headers (native app). | `member_login_lookup(p_org_slug, p_identifier)`, `verify_member_pin(p_member_id, p_pin)` | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY` |
| `pin-reset` | "Forgot your PIN?" for the members' app: `POST {org_slug, identifier}` (identifier = card number or phone; spaces, dashes, `+` and brackets stripped, then 1-15 digits, else 400) -> always `{result:'ok', mode:'sms'\|'desk'}` for a well-formed ask, member or not; `mode` comes from the org's auto-send setting and SMS capability, never the member. | `false` | No caller secret (guest app, publishable key). Service role calls one RPC; the org is resolved by slug in Postgres. Best-effort in-memory limits per client IP (`sb-forwarded-for`, as `visit-request`): 5 well-formed asks/hour; malformed bodies count against a separate 60/hour window so junk never burns real slots. The DB per-org cap (30 asks/hour) and one auto SMS per member per 24 h are the real backstop. Nothing from the request is logged. No CORS headers (native app). | `public_pin_reset_request(p_org_slug, p_identifier)` — `service_role` only | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |
| `staff-password-reset` | Gym Tross's "Reset password" on a staff member (the app cannot hold the service-role key): `POST {staff_id, password}` -> `200 {ok, outcome, message}` / `4xx {error, field_errors?}`. A port of the console's `resetStaffPassword`: same rules, same sentences. **Written, not deployed yet.** | `true` | Two layers, as `push-fanout`: the gateway checks the JWT, then the function calls `current_staff()` through a client holding the caller's own JWT to learn who they are and their role (owner/manager only); the body names only the target. The target row, `link_staff_account_by_email` and the `invited -> active` update run through that same client, so RLS decides. Only then the service role, for `auth.admin.createUser` / `updateUserById` and nothing else. The password is never echoed or logged. No CORS headers (native app). | `current_staff()`, `link_staff_account_by_email(p_staff_id)` — `authenticated`, via the caller's JWT. `auth.admin.createUser` / `updateUserById` via service role. | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`; optional `CONSOLE_URL` (default `https://app.lordofgyms.com`: origin of the reset-email link) |

## Deploying

There is no `supabase/config.toml` in this repo, so `verify_jwt` is set at
deploy time — through the MCP tool `deploy_edge_function` (`verify_jwt: false`
for `rfid-check`, `rfid-sync`, `rfid-poll`, `public-balance`, `member-login`, `visit-request` and `pin-reset`; `true` for `push-fanout` and `staff-password-reset`)
or `supabase functions deploy <name> --no-verify-jwt`. Include each function's
`deno.json` alongside `index.ts` (and `handler.ts` for `staff-password-reset`; leave `handler_test.ts` out).

Project secrets (`FCM_SERVICE_ACCOUNT_JSON`, `BALANCE_ALLOWED_ORIGINS`) can
only be set from the Supabase dashboard or a logged-in CLI. Both are optional
for the functions to boot: `push-fanout` answers 503 without its secret, and
`public-balance` allows every origin without its list.

## Tests

`staff-password-reset` is the one function with automated tests. Its decisions
live in `handler.ts` behind a `Ports` interface, so `handler_test.ts` runs them
against fakes with no Supabase project. The repo-root `package.json` makes Deno
look for `node_modules`, hence the env var:

```
DENO_NO_PACKAGE_JSON=1 deno test --no-lock supabase/functions/staff-password-reset/
DENO_NO_PACKAGE_JSON=1 deno check --no-lock supabase/functions/staff-password-reset/*.ts
```

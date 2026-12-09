# Invite to the app Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One-tap app invite (new PIN + download link + login id) by SMS or email, in four formats, with download links managed in Settings and public download pages.

**Architecture:** Postgres owns invite, PIN, templates and settings (T1). Console (T2, T3), Edge Function + website (T4) and Android build (T5) run in parallel on top of T1.

**Tech Stack:** Supabase (plpgsql, Storage, Deno fn), Next.js 16 console, Next.js website (`logfitness_web`), Flutter Android.

**Spec:** `docs/superpowers/specs/2026-12-09-app-invite-design.md` (+ user addition 2026-12-09: wording in several formats).

## Global Constraints

- Branch `feat/app-invite` in `/Users/almighty/Local Sites/Log/logfitness_saas` (main checkout; NEVER stage `firmware/**` — uncommitted edits from another session live there). Commit by path only.
- **Formats (user decision):** `page` → event `app_invite` (`{{app_link}}` = download page), `ios` → `app_invite_ios` (`{{ios_link}}`), `android` → `app_invite_android` (`{{android_link}}`), `custom` → text typed in the dialog (same placeholders). All three events are editable rows in Settings → Notifications → Wording; every invite template and custom body must contain `{{pin}}`.
- Placeholders: `{{first_name}} {{member_name}} {{gym_name}} {{login_id}} {{pin}} {{app_link}} {{ios_link}} {{android_link}}`. `login_id` = 4-digit card no if the member has a card, else phone.
- Default en bodies: `Hi {{first_name}}, get the {{gym_name}} app: {{app_link}} Sign in with {{login_id}} and PIN {{pin}}. Keep the PIN private.` / `… app on iPhone: {{ios_link}} …` / `… app for Android: {{android_link}} …`.
- Invite messages obey Forgot PIN rules: hidden from staff until final, PIN scrubbed on final states, masked on the Phone page, never re-queued.
- Org settings (owner, `set_org_setting`): `app_ios_url`, `app_android_url`, `app_download_url` — https or null. Default iOS: `https://apps.apple.com/app/id6832487768`.
- Storage bucket `app-builds`: public read, owner write under `<org_id>/`, `.apk`, ≤ 100 MB.
- DB workflow: MCP `apply_migration` + mirrored files (ts after `20261210040004`), rollback test trick, revoke/grant, advisors.

## Review Focus

- Desk of another branch/org inviting a member — refused (T1 test).
- Custom body without `{{pin}}`, or > 480 chars — refused with a sentence (T1 test).
- Member with no card → `login_id` is the phone; no phone + SMS → refused (T1 test).
- Download page with no Android link configured → Android shows "ask reception" instead of a dead button (T3).
- Old app (1.1) logging in still works; stamping first login never blocks login on error (T4).

---

### Task 1 (lead): Database
**Files:** `supabase/migrations/20261210050000_app_invite_events.sql`, `…050100_app_invite.sql`, `supabase/tests/app_invite.sql`, `lib/types/database.ts`.
**Produces:**
- enum values `app_invite`, `app_invite_ios`, `app_invite_android`; defaults (en/ne) in `notification_default_template`.
- trigger on `notification_templates`: invite events require `{{pin}}` (check_violation "The invite must include {{pin}}").
- `members.app_invited_at timestamptz`, `app_invited_via text` ('sms'|'email'), `app_first_login_at`, `app_last_login_at`.
- `invite_member_to_app(p_member_id uuid, p_channel notification_channel default 'sms', p_format text default 'page', p_custom_body text default null) returns jsonb {result:'ok', to:<masked>}`.
- `app_invite_preview(p_member_id uuid, p_format text, p_custom_body text default null) returns jsonb {body (PIN as ••••••), to, segments_hint, can_sms, can_email, reasons}` — staff.
- `member_app_login_stamp(p_member_id uuid)` service_role only.
- `public_app_links(p_org_slug text) returns jsonb {gym_name, ios_url, android_url}` anon+authenticated.
- set_org_setting keys `app_ios_url`, `app_android_url`, `app_download_url`.
- bucket `app-builds` + storage policies.
- PIN rules generalised to the three invite events.
- [ ] Tests first (RED), migrate, GREEN, advisors, types, commit.

### Task 2 (agent): Console — invite dialog, status, wording
Member page "Mobile app" row (`components/members/member-app-access.tsx`, page data), dialog with format (Download page / iPhone / Android / Custom), channel (SMS / Email), live preview via `app_invite_preview`, masked destination, QR of the chosen link (existing `qrcode`), server actions (zod), toast "Invite queued to …". Status: Not invited / Invited <date> by SMS|email / Signed in <date>. Wording tab rows + labels + placeholder help for the 3 events; label maps for new events. tsc/lint/build.

### Task 3 (agent): Console — Settings "Member app" + APK upload + public page
Owner-only settings section: iPhone link, Android APK upload to `app-builds/<org_id>/log-fitness-<version>.apk` (shows current file, size, replace) or pasted link, download page link + Preview. Public `app/(public)/get-app/[slug]/page.tsx`: UA routing (iOS → redirect App Store; Android → APK button + 3 install steps; desktop → both + QR; missing link → "ask at reception"). tsc/lint/build.

### Task 4 (agent): member-login stamp + LOG website /app
Edge fn `member-login`: after successful session mint, call `member_app_login_stamp` (errors logged by code, never block login); deploy. `logfitness_web`: `/app` page like Task 3's public page, reading `public_app_links('lord-of-gyms-fitness-b1b886')`; branch + PR.

### Task 5 (agent): Android release signing + APK
`logfitness_membership_flutter`: create upload keystore outside the repo (`~/keystores/log-fitness-member.jks`, password in `~/keystores/log-fitness-member.properties`), `android/key.properties` gitignored, gradle release signingConfig; `flutter build apk --release --dart-define-from-file=env/local.json` at 1.3.0+7; verify signature (`apksigner verify --print-certs`) and supabase config baked in. Report the APK path and SHA-256 of the cert. Commit gradle changes.

### Task 6 (lead): review, fixes, docs, PRs
Whole-branch fresh review, fix Critical/Important with tests, TASKS/CHANGELOG, push, PRs.

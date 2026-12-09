# Invite to the app — design (2026-12-09)

## Why
Members sign in to the LOG Fitness app with card no or phone + a 6-digit PIN,
but the console's "Invite to the app" is left over from the old email sign-up:
it asks for an email, records `invited_at` and sends nothing useful. The desk
has to give out the PIN and explain where to get the app by hand. Android has
no Play Store listing yet, so Android members need an APK link.

## Goals
- One tap on a member's page invites them: a new PIN is made and a message
  with the download link, their card no / phone and the PIN goes out by SMS
  (default) or email (only when the member has one and email is set up).
- The invite wording is editable in Settings → Notifications → Wording
  ("App invite"), en + ne, like every other message.
- Settings holds where the app comes from: iPhone link (prefilled
  `https://apps.apple.com/app/id6832487768`) and Android app (APK uploaded in
  the console, or a pasted link), plus which download page SMS links use.
- A public download page picks the right store per phone; Android gets a
  Download APK button with 3 install steps; a computer sees both + a QR.
- The member's "Mobile app" status tells the truth: Not invited / Invited
  <date> by SMS|email / Signed in <date of first PIN login>.

## Non-goals
- Play Store / App Store listing work; bulk "invite everyone" (later).
- Changing PIN login itself.

## Anti-goals
- A PIN readable by staff after sending (same rules as Forgot PIN).
- An SMS longer than 2 segments with the default wording.
- APK updates that won't install over the previous one (unsigned/debug or a
  changed key).

## Approaches (decided: A)
- **A (chosen)** — Settings stores iPhone URL + Android APK (upload to a public
  Supabase Storage bucket, or a link) + "download page link"; console serves
  `/get-app/<org-slug>`; the LOG website serves `lordofgyms.com/app` reading the
  same settings. Mirrors the `balance_url` pattern. APK updates = upload in
  Settings, no redeploy.
- B — two pasted links + one redirect page. Cheaper; every APK update is manual
  hosting + link edit; Drive links look untrustworthy.

## Design

### Database (logfitness_saas)
- `notification_event` gains `app_invite`. Built-in template (en):
  `Hi {{first_name}}, get the {{gym_name}} app: {{app_link}} Sign in with {{login_id}} and PIN {{pin}}. Keep the PIN private.`
  (ne equivalent). `{{pin}}` must stay in any edited invite template (save is
  refused without it). Template editor lists App invite with its placeholders.
- Invite messages follow the Forgot PIN rules: hidden from staff until final,
  PIN scrubbed on sent/skipped/cancelled/failed, masked on the Phone page,
  never re-queued. (Generalise the existing `pin_reset` checks to
  `event in ('pin_reset','app_invite')`.)
- `invite_member_to_app(p_member_id uuid, p_channel notification_channel)` —
  desk roles via `member_pin_authorize`; makes a PIN (same generator/hash as
  `set_member_pin`, keeps `lock_level`), renders the template, queues the
  message, sets `members.app_invited_at = now()`, `app_invited_via`. Refuses
  with a readable sentence: no mobile (SMS), no email (email), channel not set
  up (`org_can_send`), staff-linked member, no app link configured. Returns
  `{result:'ok', to:<masked>}`; never the PIN. Re-invite = new PIN.
- `members.app_first_login_at` stamped by `member-login` on first successful
  PIN login (and `app_last_login_at` each time).
- Org settings (owner, `set_org_setting`): `app_ios_url` (https), 
  `app_android_url` (https; set automatically when an APK is uploaded),
  `app_download_url` (the link messages use; null → console
  `/get-app/<slug>`). LOG sets it to `https://lordofgyms.com/app`.
- Storage bucket `app-builds` (public read, owner write, `.apk` only,
  ≤ 100 MB); path `<org_id>/log-fitness-<version>.apk`.
- Public read of the three links + gym name for the download pages:
  `public_app_links(p_org_slug)` (anon-callable, returns only those fields).

### Console
- Member page "Mobile app" row: status as above; button "Invite to the app" /
  "Send new invite". Dialog: channel choice (SMS default; Email disabled with a
  reason when not possible), read-only preview of the message with the PIN
  shown as `••••••`, the destination (masked), and a QR of the download link
  for a member at the desk. Send → toast "Invite queued to 98xxx…".
- Settings: a "Member app" section (owner): iPhone link, Android APK upload
  (shows current file + version + size, replace) or link, download page link
  with a "Preview page" button.
- Wording tab: "App invite" row with placeholder help.
- Public page `app/(public)/get-app/[slug]`: user-agent routing, Android
  steps, desktop QR.

### LOG website (logfitness_web)
- `/app` page doing the same, reading `public_app_links('<LOG slug>')`.

### Members' app (Android)
- Release signing: create an upload keystore once (kept outside the repo, with
  a backup the owner holds), `key.properties` gitignored; build
  `flutter build apk --release` (version 1.3.0+7); upload through the new
  Settings screen.

## Constraints
- Same DB workflow as Forgot PIN (MCP migrations + mirrored files, rollback
  test trick, grants, advisors). Next 16 docs before Next code.
- SMS default wording ≤ 2 GSM segments with a typical name and the short link.

## Left to the builder
- Exact Nepali copy, QR library choice (existing `qrcode` dependency), the
  Android install-step illustrations (text + icons is fine).

# PLANNING — Lord of Gyms

Read this at the start of every session. It is the architectural contract.
Full product context: `docs/PRD.md`. Work queue: `TASKS.md`.

---

## 1. What this is

Multi-branch gym management SaaS for gym chains in Nepal / South Asia.
Web console is **staff-only**. Members are records, not users, until the Flutter app phase.

- Staff console: https://app.lordofgyms.com
- Marketing site: https://lordofgyms.com (separate Vercel project)

Target customer: chains with 3–50 branches. Cash-heavy market — billing means
*recording and chasing* payments, not charging cards.

## 2. Stack

| Layer | Choice | Notes |
|---|---|---|
| Framework | Next.js 16 App Router | **Breaking changes vs. training data — read `node_modules/next/dist/docs/` before writing Next code.** See `AGENTS.md`. |
| React | 19.2 | Server Components by default; `"use client"` only when a component needs state, effects, or browser APIs |
| DB / Auth | Supabase (Postgres + Auth + RLS) | Access via MCP tools; `apply_migration` for schema, never ad-hoc `execute_sql` for DDL |
| SSR auth | `@supabase/ssr` | Cookie-based sessions; never use the browser client in a Server Component |
| UI | shadcn/ui + Tailwind v4 + Base UI | Add components with the shadcn CLI/MCP, do not hand-copy |
| Tables | `@tanstack/react-table` | For every list view |
| Charts | recharts | Dashboards and reports |
| DnD | `@dnd-kit/*` | Class timetable / schedule builder |
| Validation | zod v4 | Every Server Action input is parsed by a zod schema |
| Toasts | sonner | |
| Host | Vercel | Fluid Compute, Node runtime. Do **not** set `runtime = 'edge'`. |

## 3. Architecture rules — non-negotiable

**Tenancy.** Shared schema, isolated by RLS. Every business table carries `org_id`,
plus `branch_id` where the row is branch-local. RLS policies read custom JWT claims
`{org_id, branch_ids[]}` plus a principal marker — `staff_role` and `staff_id` for staff,
`member_id` for members — set by a Supabase auth hook. Never filter tenants only
in application code — RLS is the boundary.

**Two principal types.** Since the mobile app landed, `org_id` is no longer proof of staff.
A member's token carries `org_id` too, so a policy that tests only `is_org_member(org_id)`
hands a member the whole gym's roster. Staff-facing read policies must also require
`jwt_is_staff()`; member-facing ones require `jwt_is_member()` and scope by `jwt_member_id()`.
The hook never sets the `role` claim: PostgREST reads that to pick the Postgres role for the
request, and overwriting it breaks every authenticated call.

**RLS is a release gate.** Every new table ships with RLS enabled and a cross-tenant
negative test (org A staff must not read org B rows). A migration that adds a table
without RLS is incomplete.

**Money.** Integer paisa in `bigint`. Never floats, never `numeric` for currency.
Format only at the render boundary.

**History, not overwrites.** Memberships are append-only — a renewal inserts a new
row, it never updates the old one. Refunds are negative payment rows with a reason.
Nothing financial is deleted.

**Derived status.** `members.status` is recomputed by trigger from memberships.
Never set it by hand from application code.

**Audit.** Mutations to members, memberships, payments, and plans write an
`audit_log` row (actor, action, entity, before/after). This is a cash business; the
audit trail is what makes the system trustworthy.

**Transactions.** Multi-table writes (renewal, check-in with dues, refund) go in a
Postgres RPC, not a sequence of client calls.

**Flutter-ready.** The member mobile app (later phase) talks to the same Postgres
under the same RLS. Keep business logic in the database or in Edge Functions, not
locked inside Next.js Server Actions, whenever the app will need it too.

## 4. Roles

| Role | Scope | Capabilities |
|---|---|---|
| `owner` | Whole org | Everything: staff, branches, plans, pricing, all reports, settings |
| `manager` | Assigned branches | Members, memberships, payments, classes, non-owner staff, branch reports |
| `front_desk` | One branch | Check-in, member CRUD, record payment, renew, book class, add a plan for their own branch |
| `trainer` | One branch | Own class sessions, own PT clients, mark attendance |

The four roles above are the **access levels** and also the four built-in roles. A custom role
(Team -> Roles) is any mix of permission keys; nobody picks a level for it. The database stores
the lowest level whose `permissions.allowed_roles` hold every ticked key (`staff_role_level()`) in
`staff_roles.base_role`, and copies it to `staff.role` for everyone on the role, which is what RLS,
the JWT and the one-branch / many-branches rule read. The keys themselves are checked by
`requirePermission` in Server Actions and `has_permission(key)` in RPCs. Built-in roles keep their
level, so their ticks stay inside it. Owner-only keys never go into a custom role.

Roles are edited from above only (`can_manage_role()`): an owner edits everything but the Owner
role; a manager (`roles.manage`) edits front desk and trainer level roles, and can only add keys
they hold. Whoever holds `trainer_sessions.view` below manager can be picked as a trainer and works
their own sessions. Per role only, no per-person overrides. Schema:
`20261210100000_staff_permissions.sql`, `20261217100000_roles_by_permission.sql`; gate
`supabase/tests/staff_permissions.sql`; keys mirrored in `lib/permissions.ts`.

**Scope decision (2026-09-05): the front desk may create plans.** Registering a
member and selling them a plan is one act at the desk, and a plan that does not
exist yet is discovered at the counter with the member standing there. Waiting
for an owner to key it in is the paper register again.

The widening is deliberately narrow. A plan created by anyone who is not an
owner must name at least one branch, and every branch must be one they work at
-- never org-wide, never someone else's. RLS enforces it (`branch_ids <@
jwt_branch_ids()` plus a non-empty test); `canScopePlan` restates it so the form
can refuse readably; `supabase/tests/register_member.sql` is the gate. Editing,
deactivating and deleting plans stay with owners and managers, and `/plans` is
still an owner/manager screen -- the desk reaches plan creation only through the
inline dialog on the registration form. `membership_plans_audit` records who
added what.

Known gap: because the desk cannot open `/plans`, a duplicate plan name is
refused without them being able to see the plan they collided with.

**Scope decision (2026-09-07): archiving is the delete the desk gets.** "Delete
this member" at the counter means a duplicate entry or a walk-in who never came
back -- not "destroy the cash trail". So `members.archived_at` is its own axis,
separate from `left` (a fact about a member who stopped training, which reports
count on). Archiving hides the member from the list, the check-in search, the
dashboard tiles and the absent-members report, and changes no membership,
invoice or derived status; `archive_member` / `restore_member` carry it, and the
Archived filter on `/members` is where they come back from.

The real delete stays owner-only -- the `owners delete members` policy, plus
`requireRole('owner')` and a typed-name confirmation -- and takes the member's
memberships, invoices and payments with it through the cascade.

**Scope decision (2026-09-07): dates.** A sale may start in the future
(`register_member` now takes `p_start_date`, which `renew_membership` already
resolved and marks `upcoming`), and the window of a membership already sold can
be moved by `adjust_membership_dates` -- owner or the branch's manager only,
reason required, appended to the membership notes and recorded in `audit_log`.
Free days are money, so the front desk sells and freezes but does not move dates.

Moving the start date is the narrow exception to append-only. It is allowed only
through that RPC, only while the membership has no attendance behind it (once
someone has trained on it, when it started is a fact about attendance, not a
plan), and never while frozen. `guard_membership_immutability` stays the
enforcement point: it opens for `start_date` only when the function has set
`app.shift_membership_dates` on the transaction, which a direct PostgREST update
cannot do. The dialog shifts the end date by the same number of days, because
the member bought a term, not a pair of dates. Plan, price, discount, branch and
member remain immutable: this is not a rewrite of the sale.
Gate: `supabase/tests/member_archive_and_dates.sql`.

**Price decision (2026-09-20): a price agreed after the sale.** A member
negotiated Rs 6,600 down to Rs 6,000 a week after the membership was rung up,
and the console had no way to say so -- the only route was cancel and re-sell,
which burns an invoice number and tells an auditor a story that did not happen.
`adjust_membership_discount` records what actually happened instead: the same
membership, sold at a discount agreed late. `price_paisa` and the invoice
subtotal stay at 6,600, because the plan's price is a fact and a discount the
gym can see is worth more than a quietly smaller number; the discount grows and
the invoice total follows. Owner or the branch's manager only, the same gate as
`adjust_membership_dates`. The discount can only increase -- a price that walks
back up is a new charge, and a new charge is a new sale -- and never past what
has already been collected, which leaves by the refund door where it is counted.
The reason is appended to the membership notes; `discount_reason` still says
what kind of discount it is. The two GUC doors are
`app.adjust_membership_discount` (membership) and `app.adjust_invoice_money`
(invoice), both `set local`, neither reachable from PostgREST.
Gate: `supabase/tests/adjust_membership_discount.sql`.

**Reporting decision (2026-09-21): three functions, not one wider one.** The
drawer sheet needed gross/refunds/net, cash versus digital, who paid, and what
was billed -- and the lines behind every group. `daily_collection` was left
exactly as it was: its grain (branch, collector, method, kind) is right for the
table body, and the new facts sit at two other grains, so widening it would have
meant null-padded columns, a discriminator, and edits to three test files and
the CSV route. `daily_collection_summary` answers the day per branch plus a
totals row, `daily_collection_detail` returns the payments underneath, and
`discount_report` totals what was given away. The detail function takes no
collector or method parameter: the sheet is a server component, and one bounded
query for the whole day is what lets a row expand without a round trip and lets
the printed sheet carry detail nobody clicked for.

Two invariants are load-bearing and easy to break. `distinct_payers` on the
totals row is re-counted, not summed, because a member who paid at two branches
is one member who paid -- the only place the `org_snapshot` "totals = the sum of
the branches" rule deliberately fails. And the refund and reversal columns reuse
`revenue_report`'s filter expressions verbatim; the gate asserts the summary,
`daily_collection` and `revenue_report` agree on the same day, because the day
they disagree is the day nobody trusts any of them.
Gate: `supabase/tests/daily_collection_summary.sql`.

**An invoice's money columns are frozen (2026-09-20).** `memberships` has been
append-only at the money since it was created and `payments` has no UPDATE
policy at all, but `invoices` carried the "member-facing staff amend invoices"
UPDATE policy with nothing behind it: any front-desk token could `PATCH` a
`total_paisa` of 0 and a due would vanish with no payment and no refund. The
policy stays -- an invoice's notes are worth editing -- and
`guard_invoice_money` becomes the boundary: subtotal, discount, total, the
identifying columns and `issued_on` move only under
`app.adjust_invoice_money`, and `paid_paisa`/`status` only under
`app.settle_invoice`. What an invoice has been paid is derived from its payment
rows by `settle_invoice()`, which is now the one place that decides settlement
and is called both by the payment trigger and after a price change.

**Scope decision (2026-09-07): one way to say which branches.** A manager who
runs three branches could not previously ask any screen for their own total --
the dashboard silently showed them `branchIds[0]` and called it the branch. Scope
is now resolved once, in `lib/scope.ts`: an owner's default is every branch RLS
allows, a manager's is the union of their own, and a single-branch desk never
sees a switcher at all. The members list had a second, page-local branch filter;
it was deleted rather than reconciled, because two controls that can disagree
are worse than one.

**The `branch` parameter is a filter, never a permission.** RLS remains the
boundary: an id the caller does not cover falls back to their default scope
rather than erroring, and a forged one returns nothing. A stale bookmark is not
an attack and must not produce a dead screen.

**No branch is ever deleted.** A branch carries members, cash and attendance.
`/branches` deactivates instead, and the `owners delete branches` policy left
over from the foundation migrations was dropped, so the rule is enforced by the
database rather than by the absence of a button. Note that nothing reads
`branches.status` yet -- deactivating changes the branch list and nothing else.

**Payment status at the point of sale.** Registration and renewal both ask what
actually came in -- paid in full, part paid, or unpaid -- because a failed QR
must not be recorded as cash. An unpaid sale still raises the invoice in full,
so the due lands on the profile and in the arrears report.

**Reversals (2026-09-07).** When money was recorded but never received -- "I'll
pay tomorrow", said after the sale was rung up -- the correction is
`reverse_payment`, a third `payment_kind` beside `payment` and `refund`. It is
mechanically a refund (a negative row the invoice totals follow back into a due)
but reported separately, because a refund says cash left the drawer and gross
takings should not count a note that never arrived. Owner and the branch's
manager only: the person who recorded the money is not the person who gets to
say it never came. Payments stay immutable and nothing is deleted.
Gate: `supabase/tests/reverse_payment.sql`.

**Scope decision (2026-09-08): the visitor log is a log, not a CRM.** `docs/PRD.md`
names a lead pipeline a non-goal, and it stays one. What was missing is smaller
and concrete: the person who walks in asking what a month costs, and the guest
who trains for a day, both end up on a paper pad, and the pad is where the
callback dies. So `visitors` -- name, mobile, the org's own today, which branch,
enquiry or guest, one note, one plan they asked about, and a status of
new / contacted / converted / lost.

Deliberately narrow. No reminders, no assignment to a staff member, no
campaigns, no conversion-rate report, and no link into `attendance` -- a guest
is not a check-in, and check-in needs a member. Drip follow-ups are a new scope
decision, not an extension of this.

Every role logs one, trainers included: a walk-in asks whoever is standing
there. Reads are org-wide like members, so someone who enquired at one branch is
found at another rather than logged twice. Logging one is branch-scoped -- a
walk-in happens at a place, and `branch_id` records it -- but following one up
(status, note, conversion) is org-wide, because the callback is made by whoever
has the number. The delete is owner-only. `converted` is not a status
anyone picks -- `convert_visitor` sets it after `register_member` has returned
a member, and the check constraint refuses the status without one. Registering
from a visitor row prefills the name and mobile, and the link is written after
the member exists: a failure there leaves a real member and an unconverted
visitor, which is a correctable mistake, where refusing the registration would
not be.
Gate: `supabase/tests/visitors.sql`.

**Scope decision (2026-09-09): a reminder is about the member's own money.**
Phase 5 sends renewal reminders at T-7 and T-1, a dues chase, and a birthday
greeting. That is the whole list, and it is the PRD's list (§9, M8). Marketing
automation and CRM are a non-goal in three places, and the visitor log's own
decision above says drip follow-ups are a new scope decision rather than an
extension -- both still hold. Nothing in this phase messages a visitor, and
nothing sends a campaign.

The birthday greeting is the seam where that would give way, and it is in only
because the PRD names it.

Two things the PRD did not ask for and that ship anyway, because sending
automated messages without them is not defensible:

- `members.notifications_opt_out`. Nothing in this repository recorded whether a
  member wants to be contacted, because nothing had ever contacted them.
- The delivery log is the outbox. `notification_messages` is one table, so there
  is exactly one answer to "was this member told, and what did the gateway say".

**Where sending lives, and why it is not an Edge Function.** A Supabase project
secret can only be set from the dashboard or a logged-in CLI, neither of which
this project's tooling has. That gap left the `qr-token` function answering 503
until its key moved into Vault, and it still leaves `push-fanout`'s FCM path
unverified. So Phase 5 sends from Postgres: `pg_net` for the request, `pg_cron`
for the schedule, and the gateway token in `supabase_vault` per org, written by
an owner through `set_notification_credential` and readable only by the sender.
Nothing has to be provisioned by hand, which is what let the whole path be
proven against live HTTPS traffic before it was committed.

Per-org rather than platform-wide because it is not one account: each chain buys
its own credits and registers its own sender ID with the NTA.

The gateway abstraction is two pure functions -- `notification_request` builds
`{method, url, params, headers, body}` and `notification_response_ok` reads
`{ok, message_id, error}`. No network and no writes, so both are asserted
directly in the gate against real provider payloads, and adding a gateway is two
`case` arms. Adapters exist for Sparrow SMS, Aakash SMS, Viber Business, Resend
and a generic `custom_http`; only the plumbing is proven, not any provider's
acceptance of it. Gate: `supabase/tests/notifications.sql`. Cost and provider
detail: `docs/notifications.md`.

## 5. Data model

```
orgs
 └── branches
      ├── staff            (org row, scoped by branch_ids[])
      ├── members          (home_branch_id; auth_user_id nullable → Flutter hook)
      │    ├── memberships (append-only history)
      │    │    └── invoices
      │    ├── payments
      │    ├── attendance
      │    └── class_bookings
      ├── membership_plans
      ├── visitors        (walk-ins; converted ones point at a member)
      ├── classes
      │    └── class_sessions   (materialized 60 days ahead by pg_cron)
      └── pt_sessions
audit_log
```

`members.phone` is unique per org — phone is the identity anchor in this market.

## 6. Conventions

**Files**
```
app/(auth)/...              login, signup, invite acceptance
app/(app)/...               authenticated staff console, shared shell
app/(app)/[module]/...      one route group per module
components/ui/...           shadcn primitives — do not edit by hand
components/<module>/...     feature components
lib/supabase/{server,client,middleware}.ts
lib/db/<module>.ts          typed queries for one module
lib/validation/<module>.ts  zod schemas
```

- Server Components fetch; Client Components interact. Push `"use client"` as far down the tree as possible.
- Writes go through Server Actions that parse input with zod, then call a typed `lib/db` function or an RPC.
- Generate DB types with the Supabase MCP `generate_typescript_types` after every migration. Do not hand-write row types.
- Currency, dates, and times render through shared helpers — NPR and Asia/Kathmandu, per-org configurable.
- Every list view: server-side pagination, search, and an empty state. Front-desk screens are 1366×768 — design for that width.

**Naming**
- Tables and columns: `snake_case`, plural tables.
- TypeScript: `camelCase` values, `PascalCase` types and components.
- Migrations: descriptive names, one logical change each.

**Git**
- Branch off `main` per phase task. Conventional Commits.
- Never commit secrets. Supabase keys live in Vercel env vars and `.env.local`.
- `AGENTS.md` is regenerated by `next dev` — commit it with your work rather than reverting it.

## 7. Delivery phases

Ordered and strictly sequential. Detail in `TASKS.md`.

0. **Foundation** — schema, RLS, JWT claims, staff auth, app shell, isolation tests
1. **Member spine** — members, plans, memberships, payments, dues, expiry
2. **Front desk** — check-in, attendance, in-gym count, absent report
3. **Chain layer** — HQ dashboard, per-branch drill-down, reports, CSV export
4. **Classes** — timetable, bookings, waitlists, trainers, PT session packs
5. **Notifications** — SMS/Viber renewal and dues reminders
6. **Flutter member app** — email invite auth, QR check-in, booking, push

## 8. Out of scope for v1

Card-on-file / Stripe recurring billing · member web self-service · POS and retail
inventory · payroll and HR · biometric turnstiles · workout program builder ·
marketing automation and CRM · accounting-package integration (CSV export only).

Do not build these without an explicit decision to change scope.

## 9. Current state (2026-09-05)

- Phase 0 shipped: tenant schema, JWT claims hook, RLS, staff auth, invite flow, app shell.
- Phase 1 schema shipped: `members`, `membership_plans`, `memberships`, `invoices`,
  `payments`, `member_overview` view, RPCs (`renew_membership`, `record_payment`,
  `refund_payment`, freeze/unfreeze/cancel, left/reactivate), reports
  (freeze carries a resume date `frozen_until` since 2026-12-02; the sweep
  auto-unfreezes and `membership_freezes` keeps the history; since 2026-12-09 a
  freeze is a plan perk: `membership_plans.freeze_days` 0..30, 0 = no freeze, one
  freeze per membership, at most min(7, freeze_days) days, owner switch
  `orgs.settings.freeze_enabled`; the allowance is copied to
  `memberships.freeze_days` at sale, `membership_freeze_allowance(id)` is the
  single definition, and unfreeze/sweep move queued renewals with the freeze),
  (`daily_collection`, `arrears_report`), nightly `pg_cron` expiry sweep.
  Gate: `supabase/tests/member_spine.sql`.
- `lib/db/{members,plans,memberships,payments}.ts` and `lib/validation/{members,plans,payments}.ts`
  are the typed boundary the UI goes through.
- Phase 2 shipped: `attendance` (one row per visit, with a snapshot of the status
  and dues the desk saw), RPCs `check_in_member` / `check_out_member`, the
  `attendance_banner` verdict function, the `attendance_detail` view, reports
  (`in_gym_now`, `absent_members`, `attendance_day_summary`), the `/check-in`
  console, the attendance tab on the member profile, and `/reports/absent`.
  Gate: `supabase/tests/front_desk.sql`.
- QR check-in tokens are minted and verified in Postgres (`mint_qr_token`,
  `verify_qr_token`), HMAC-signed with a key held in `supabase_vault` and created
  on first use, so nothing has to be provisioned by hand. Unused until Phase 6.
  The old `qr-token` Edge Function is a retired 410 stub.
- Phase 1 and Phase 2 migrations are mirrored in `supabase/migrations/`; Phase 0
  ones are still remote-only.
- Registration sells a plan in the same submit: `register_member()` inserts the
  member and delegates to `renew_membership()` in one transaction, so a refused
  sale registers nobody. Failures are attributed with a `hint` of `member` or
  `sale` so the Server Action lands the message on the right field.
  Gate: `supabase/tests/register_member.sql`.
- Printed documents ship outside the phase plan (2026-09-06): an A4 invoice and
  payment receipt on the org letterhead, rendered by the browser's own print
  engine from `app/(print)/` -- a sibling route group, so the console shell is
  absent from the paper *and* from the on-screen preview. No PDF dependency; the
  user prints or saves as PDF. (One documented exception since 2026-11-08: the
  card designer builds a print run as a real PDF in the browser with `pdf-lib`
  + `qrcode`, because a print shop needs one page per card at exact card
  geometry and a vector QR per page. Invoices and receipts are unchanged.)
  `orgs` gained the letterhead columns, the
  `org-logos` bucket is public with owner-only writes, and `/settings` (owner
  only) is where a gym fills all of it in. `renew_membership` now records
  `memberships.signup_fee_paisa` so the joining fee can print as its own line;
  rows written earlier carry 0 and print as one line, which is correct -- the
  split does not exist for them.
- **Printed card numbers are stock, not identity (2026-11-08).** A gym prints
  `NO. 0004` on each RFID card so the desk can find, hand out and take back a
  card by typing its number. `card_stock` is one row per physical card
  (number, chip uid, reserved `qr_token`, free/lost/retired); whether it is in
  someone's hand is derived from the live `member_cards`/`staff_cards` row for
  its uid, so revoking a card frees the stock with no second write. The stock
  RPCs only translate a number into a uid and delegate to `assign_member_card`.
  `member_overview.card_no` is the printed number of the member's live card.
  The card's QR opens the public balance page (`public_card_balance`, service
  role only, masked name + plan + days left, never phone/dues/member code);
  "Request renewal" writes `renewal_requests` (one pending row per member,
  branch-scoped for staff, closed by the next `memberships` insert). The QR
  carried the plain number at first, with enumeration accepted. **Superseded
  2026-11-11:** the QR now carries the card's random token
  (`…/balance?c=0004_k3x9q2mf`, `card_stock.qr_token` = number + `_` + 8 random
  chars, immutable, set by an insert trigger). `public_card_balance` and
  `public_renewal_request` find a card by token only (the number-keyed overloads
  are dropped), the Edge Function takes `c=` and refuses a bare number, and no
  public page has a "type your card number" box -- so nobody can walk 0001..9999
  to read other members' balances. The designer reads each card's token back
  from `create_card_stock_range` (and `card_batch_qr_tokens` for "Download
  again"). `public_card_lookup(slug, card_no)` stays for the PIN-gated member
  login. Hard cut: nothing had been printed. Gates:
  `supabase/tests/card_stock.sql`, `public_balance.sql`, `card_designs.sql`.
- **A waived joining fee is printed, not inferred (2026-09-10).** A member who
  pays no registration fee should see on paper that one applied and was not
  taken. The amount is recorded at the point of sale in
  `memberships.signup_fee_waived_paisa`, never recomputed later, for the same
  reason the charged fee is not: the plan may have been repriced since. It
  prints as a pair -- the fee, then the same amount back off -- so the lines
  still sum to the subtotal the invoice charges, and it is a memo throughout:
  outside `price_paisa`, outside the invoice subtotal, outside every revenue
  report. `orgs.standard_signup_fee_paisa` is the gym's list fee, set on
  `/settings` and never charged on its own; it is the reference amount for a
  plan priced without a fee of its own, which is how a long-term tier sold as
  "joining fee waived" has something to strike out. A gym that leaves it at 0
  prints no waiver line. Charged and waived are mutually exclusive by
  construction. Gate: `supabase/tests/waived_signup_fee.sql`.
- **The documents were redesigned around what a member reads (2026-09-11).**
  The sheet's palette and type scale live in `.doc-a4` as custom properties;
  a literal hex or an ad-hoc pt size in `components/print/` is now a bug. Three
  things carry rank, in this order: what was bought, what was saved, what is
  owed. `BalanceBlock` is the only fill on the page -- a black chip carrying
  `.print-exact` -- and the amount always sits outside it in black, because a
  browser that drops the fill must not drop the number. `SavingsBanner` adds
  the two credits together (registration fee off + discount) and renders
  nothing when there are none. Customer-facing wording lives in
  `lib/print/strings.ts`, keyed by the same `'en' | 'ne'` the notification
  templates use; Nepali needs a Devanagari face, which Figtree is not.
  `app/(preview)/documents` renders every document state from fixtures and
  404s outside development.
- **A discount has to be explainable (2026-09-11).** `discount_reason` is an
  enum with an `other` escape carrying `discount_note`, stored on both
  `memberships` and `invoices`, immutable once sold, and refused by
  `renew_membership` if money comes off without one. The table constraints are
  `NOT VALID`: discounted rows predate the column, and inventing a reason for
  them would be fabricating a financial record. On paper the totals row stays
  the plain word "Discount" -- it is arithmetic -- and the reason is named in
  the savings banner, which is where it means something.
  Gate: `supabase/tests/discount_reason.sql`.
- DNS resolved directly to Vercel (Cloudflare proxy disabled); single DMARC record in place.
- Phase 3 shipped: the chain layer. Branch scope is resolved once, server-side
  (`lib/scope.ts`), from a `?branch=` parameter plus an `lg_branch` cookie, and
  every screen reads it; the switcher sits in the app shell. The five Phase 1-2
  report functions now take `p_branch_ids uuid[]` instead of a single branch id.
  `org_snapshot` feeds an HQ dashboard whose every number links into the screen
  that already shows that detail. `/branches` is an owner-only admin screen, and
  an existing staff row's role and branches are editable. Four chain reports --
  `revenue_report`, `membership_movement`, `attendance_trend`, `plan_mix` -- with
  CSV export on all seven report screens through `/api/reports/<report>/csv`.
  Gate: `supabase/tests/chain_layer.sql`.
- Next task: Phase 4, classes. The schema and the booking RPCs already exist
  (shipped early, in Phase 0-2); what is missing is the timetable UI, the
  `pg_cron` session materializer, `pt_sessions`, and trainer utilization.
  See `TASKS.md`.
- Phase 5 shipped (2026-09-09): notifications. Four tables
  (`notification_providers`, `notification_rules`, `notification_templates`,
  `notification_messages`), gateway tokens in Vault, nightly enqueue at 02:30
  Kathmandu, a one-minute reap-then-send worker on `pg_net`, `/notifications`
  as the delivery log and `/settings/notifications` as the owner's controls.
  The staff invitation is now an email rather than a verbal instruction.
  Gate: `supabase/tests/notifications.sql`.
- Phase 5 extended (2026-09-20): three acknowledgements -- `member_welcome` on
  a member's first membership, `payment_received` on every payment, and
  `dues_cleared` when a member has nothing outstanding. Triggers rather than
  sweeps, because an acknowledgement that arrives the next morning is a
  different message; all three seed disabled, so enabling them is an owner's
  decision and not a migration's. Gate:
  `supabase/tests/membership_payment_messages.sql`. The Flutter mirrors throw
  on an unknown `notification_event`, so the three values need a client release
  before a gym switches them on -- see `TASKS.md`.
- **RFID card check-in (2026-10-12).** A door reader (ESP32 + RC522) is a
  `devices` row bound to one branch, and it is not a user: it holds no JWT, only
  a random key (`lgd_` + 32 bytes) that `register_device` / `rotate_device_key`
  return exactly once. Postgres stores only its sha256 (`key_hash`) and an
  8-character `key_prefix`; there is no project secret to provision, because the
  Edge Function only gets `SUPABASE_URL` and the service-role key. The
  `rfid-check` function runs with `verify_jwt: false`, hashes the
  `x-device-key` header, and calls `rfid_check_in(p_key_hash, p_card_uid)` -- a
  security definer RPC executable by `service_role` only, which derives org and
  branch from the device row and trusts nothing else in the request. Desk and
  door judge a member by the same `attendance_snapshot()`. Door check-ins have
  `checked_in_by` null and `device_id` set; the console shows them as
  "Device · <name>". Gate: `supabase/tests/rfid_check_in.sql`.
- Next task: the rest of Phase 3's reports and Phase 4's class UI. See `TASKS.md`.

## 10. Member PIN login (2026-11-09)

The members' Flutter app signs in with a printed card number (1-4 digits) or phone (7-15 digits) plus a six-digit PIN the desk sets (exactly 6 digits; `20261109140000_member_pin_six_digits.sql`). `member-login` (Edge Function, `verify_jwt` off) looks the member up (`member_login_lookup`), checks the PIN (`verify_member_pin`: bcrypt, 5 failures lock 15 minutes), ensures a synthetic auth user (`m-<member_id>@members.invalid`, linked through `members.auth_user_id`) and mints a normal Supabase session via admin `generateLink(magiclink)` + `verifyOtp`. Everything after sign-in is the existing member principal: the access-token hook stamps `org_id` / `member_id`, RLS and `current_member()` work unchanged. PINs live in `member_pins` (RLS on, no policies, no client grants, not audited by trigger; `set_member_pin` / `clear_member_pin` write an audit entry holding only `has_pin`). Member self-calls: `my_card()`, `request_renewal(p_phone, p_note)`; `attendance_snapshot(member_id)` already returns only the caller's own row.

## 11. Gym schedule and attendance calendar (2026-11-09)

Org-level schedule (all branches): `orgs.settings.weekly_off` (ISO weekdays 1..7, written through `set_org_setting`, owner or manager) and `org_holidays(org_id, on_date, name)` (staff read via RLS; written only by `add_org_holiday` / `remove_org_holiday`, owner or manager, audited). `my_attendance_calendar(year, month)` (member principal, `security definer`, own id from `jwt_member_id()`) classifies each day in the org timezone: present (an `attendance.attended_on` row, wins over everything) > none (today or later, or inside the member's currently-frozen span `frozen_on..today`) > holiday / off (only inside a non-cancelled membership window `start_date..coalesce(end_date, today)`) > absent. Past freezes are not stored, so they can still show absent. `my_renewal_request()` returns the member's pending request or null; `renewal_requests` is in the `supabase_realtime` publication (staff select RLS applies) for the console's live toast.
## 11. Door-display QR check-in (2026-11-09)

A reader may also check members in by a rotating QR instead of a card. `devices.qr_id` (per org) goes into the payload `LG1.<qr_id>.<code>`; `code` is an 8-digit HMAC-SHA256 truncation of `<qr_id>:<floor(epoch/30)>` under a per-device secret kept in `device_qr_secrets` (no client access; the reader fetches it once from `rfid-sync?qr=1`). The member's app calls `member_door_check_in(payload)` with their own JWT: the org comes from the member, the code must match the current window +-1, the device must be active and the branch open (`branches.opens_at..closes_at`, org timezone; both null = always open), 10 bad codes in 10 minutes throttle the member. Allow/deny and the attendance insert are `door_member_tap`, the same helper `rfid_check_in` uses for cards (`method` is `qr` vs `card`). A valid scan queues a `device_unlock_requests` row; the reader polls `rfid-poll` (`verify_jwt` off, device key hashed like `rfid-check`), which consumes the newest request younger than 20 s exactly once. Gate: `supabase/tests/door_qr.sql`; protocol and test vector: `firmware/rfid-check-in/README.md`.

# Coupons: design

**Date:** 2026-12-23 · **Status:** approved by the owner 2026-12-23, phase 1 being built

## 1. Why

The win-back messages (Rs 500 off after 31 days, Rs 1000 off 6 months after 61 days) are only
text. The desk has to remember the rule, check it by eye and type the discount. Nobody can
later say how many people an offer brought back.

A coupon is that rule, written once and checked by the database: who may use it, on which
plans, how much comes off, until when, how many times. An offer system comes later and
decides who is told, when and with what words. It will use coupons for the money part.

**Done when**

- The desk applies an offer in one tap or by typing a code, and cannot get the amount wrong.
- The owner sees, per coupon: uses, discount given, money collected.
- An offer can be added later without changing how a sale works.

**Not in this work:** two discounts on one bill, buy-one-get-one, free days, points or
wallet, member self-checkout, automatic sending, bulk unique codes.

**Would make it a failure:** a slower sale at the counter; a refusal that does not say why;
past invoices changing when a coupon is edited.

This is marketing territory that v1 excluded, so CLAUDE.md gets a dated scope decision.

## 2. How it works today

- A sale has one discount: `memberships.discount_paisa` and the same on `invoices`, with a
  `discount_reason`. Both are locked once sold.
- `register_member` calls `renew_membership`, so **every plan sale goes through one
  function**. That is where a coupon is checked.
- Anyone who may collect payments can type any discount up to the full price.
- After the sale, only an owner or manager can lower a price (`adjust_membership_discount`).
- The staff app (Gym Tross) reads `discount_reason` as a fixed list. A new value would break
  installed versions, so coupons must not add one.

## 3. Approaches

| | What | Trade-off |
|---|---|---|
| A | Saved discounts: a list that fills in the amount | Small. Nothing is enforced: no expiry, limits or eligibility |
| **B** | **Coupon rules checked in the sale function, each use recorded** | More work. Correct in console and app, reportable, base for offers |
| C | Build the full offer system now | Large, and guesses at needs before one coupon has been used |

**Recommended: B.**

**One shared code, not one code per member.** The database already knows who expired and when,
so a forwarded code does not work for someone who does not qualify. No unique codes to
generate, text and mistype. Personal codes can be added later as their own table.

## 4. Rules of a coupon

| Setting | Meaning | Default |
|---|---|---|
| Code | 4–20 letters and digits, any case, unique in the gym | required |
| Name | What staff see | required |
| Discount | Fixed rupees, or percent with an optional maximum | fixed |
| Who | Anyone · New members · Renewing members · Expired for at least N days (optional upper limit) | anyone |
| Plans | Any, chosen plans, and/or a minimum plan length in days | any |
| Branches | All, or chosen | all |
| Minimum price | Plan price must be at least this | none |
| Dates | First day and optional last day, both included, gym's own calendar | today, no end |
| Uses | Total limit, and limit per member | no limit, 1 each |
| On / Off | Off stops new uses at once | on |

Decided details:

- **Base is the plan price only.** Registration and card fees are never discounted.
- Percent rounds down to a whole rupee. A discount never exceeds the plan price.
- **One discount per bill:** a coupon or a typed discount, never both.
- "New" = never had a membership. "Renewing" = has had one. "Expired N days" uses
  `member_last_plan` and `member_has_renewed`, the same as the Expired members report.
- Who qualifies is judged on the day of sale, not the day of the message. So win-back
  coupons should have a lower limit only. A member told on day 58 and paying on day 63 still
  qualifies.
- After the first use, code, discount and who/plan rules lock. Name, last day, limits and
  On/Off stay editable. To change the money, duplicate it under a new code.
- A used coupon is never deleted, only switched off.
- Cancelling a membership gives the use back. A refund alone does not.
- A manager may still lower the price after the sale; the coupon's own record keeps its amount.

The two waiting offers:

| Code | Discount | Who | Plans |
|---|---|---|---|
| `COMEBACK500` | Rs 500 | expired 31+ days | 30 days or longer, plan price Rs 2,000 or more |
| `COMEBACK1000` | Rs 1000 | expired 61+ days | 180 days or longer |

At 61+ days on a 6 month plan both qualify; the desk sees the bigger one first.

## 5. Screens

**Coupons** (sidebar, `/coupons`): code, name, discount, who, valid until, used (6 / 50),
status (On, Off, Scheduled, Ended, Used up). Empty state offers the two win-back coupons.

**New / edit** (`/coupons/new`, `/coupons/[id]/edit`): full page. A plain sentence
updates while typing: "Rs 500 off any plan of 30 days or longer, for members expired 31 days
or more. Once per member."

**Coupon page** (`/coupons/[id]`): rules, tiles (uses, discount given, collected), list of uses
(member, plan, date, staff), Duplicate, Switch off, Send as message.

**Renew and Register**, replacing the current discount block:

```
Plan        Gym - 6 Months                    Rs 10,560
Discount    ( None )  (• Coupon )  ( Other )
            [ COMEBACK1000  -Rs 1,000 ]  [ COMEBACK500  -Rs 500 ]
            or type a code [____________]  [Apply]
            ✓ Rs 1,000 off
To pay                                         Rs 9,560
```

- Coupons this member qualifies for show as buttons. Nothing is applied by itself.
- Changing the plan or branch checks again; a coupon that no longer fits is removed, with the reason.
- Refusals are specific: "Ended on 15 Jan", "Only for members expired 61 days or more. This
  member: 40", "Needs a plan of 180 days or longer", "Already used by this member on 3 Jan".
- "Other" is today's typed discount and reason, unchanged.

**Invoice and receipt:** "Coupon COMEBACK500" in the savings line.

**Expired members → Send offer / Announcements:** pick a coupon; its code, amount and last day
fill the message. The composer warns if some of the people picked do not qualify.

## 6. Data

**`coupons`**: `org_id`, `code`, `name`, `kind` (fixed, percent), `amount_paisa`, `percent`,
`max_discount_paisa`, `audience` (anyone, new, renewing, expired), `expired_min_days`,
`expired_max_days`, `plan_ids`, `min_duration_days`, `branch_ids`, `min_price_paisa`,
`starts_on`, `ends_on`, `max_uses`, `max_uses_per_member`, `is_active`, `created_by`, timestamps.
Unique on `(org_id, upper(code))`. Checks keep kind and value consistent.

**`coupon_redemptions`** (append-only): `org_id`, `branch_id`, `coupon_id`, `member_id`,
`membership_id` (unique), `invoice_id`, `code`, `discount_paisa`, `redeemed_by`, `redeemed_at`,
`released_at`. Uses are counted from rows with no `released_at`; there is no counter to drift.

**`announcements.coupon_id`** (phase 2): which coupon a message carried.

**Discount reason:** a coupon sale is stored as `other` with the note `Coupon COMEBACK500`. That
prints correctly today and is safe for every installed staff app. Reports recognise coupon
sales from `coupon_redemptions`, not from the note.

**Functions**

- `coupon_quote(...)`: internal, the only place rules are evaluated. Returns the discount or one reason.
- `check_coupon(code, member, plan, branch)`: for the form. Member is empty when registering.
- `eligible_coupons(member, plan, branch)`: the buttons.
- `renew_membership` and `register_member` get an optional `p_coupon_code`. They work out the
  amount themselves and never trust one from the browser. Old callers keep working.
- The coupon row is locked during the sale, so two desks cannot both take the last use.
- Cancelling a membership releases its redemption, by trigger.

**Security**

- RLS on both tables with cross-tenant negative tests; every change audited.
- New permission `coupons.manage` (owner, manager), added to the existing system roles.
  A manager creates and edits coupons only for branches they cover; all-branch coupons are the owner's.
- Using a coupon needs only `payments.collect`.
- Staff cannot write redemptions directly. The recording function accepts only a membership
  the caller can sell, with no redemption yet and a discount equal to a fresh quote.
- Codes are checked only for signed-in staff, so there is nothing public to guess against.

## 7. Phases

**1. Coupons at the desk**
- [ ] Scope note in CLAUDE.md, PLANNING.md section
- [ ] Migration: tables, RLS, audit, permission, quote / check / eligible functions
- [ ] Migration: sale functions take a code; release on cancel
- [ ] SQL tests: each rule, first and last day, limits, tenant isolation, old callers, cancel
- [ ] Two-connection test for the last use (PGlite has one connection; needs a Supabase branch)
- [ ] Coupons list, form and detail pages
- [ ] Discount block on Renew and Register
- [ ] Invoice, receipt, coupon rows in the discount report

**2. Coupons in messages**
- [ ] `announcements.coupon_id`, coupon picker and message fields
- [ ] Win-back templates create or use the matching coupon
- [ ] Result per message: sent, came back, collected
- [ ] CSV

**3. Control and apps**
- [ ] Optional limit on typed discounts by role (section 8)
- [ ] Coupon field in Gym Tross
- [ ] Manager adds a forgotten coupon after the sale

**4. Offer system (separate design)**: offer = coupon + who + when + message. For example,
every day text members who reached 31 days expired. Also friend referral, birthday, festival
dates and "Your offers" in the member app.

Order for each release: apply the migration, check read-only, then deploy the console.

## 8. Decided by the owner (2026-12-23)

1. **Typed discounts stay** as they are. A limit by role is phase 3; in the database it also applies to Gym Tross.
2. **Owner and manager create coupons.** A manager only for branches they cover.
3. **Rs 500 win-back** needs a plan of 30 days or longer costing Rs 2,000 or more (left to the
   builder): never more than a quarter off, and never a free day pass.

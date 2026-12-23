import { COUPON_AUDIENCE_LABELS, type CouponRow } from '@/lib/coupons'
import { formatDate, formatMoney } from '@/lib/format'

/** What a coupon does, without who made it. The list, the form and the coupon's
 * own page all put it into words here, so they cannot disagree. */
export type CouponRules = Pick<
  CouponRow,
  | 'kind'
  | 'amount_paisa'
  | 'percent'
  | 'max_discount_paisa'
  | 'audience'
  | 'expired_min_days'
  | 'expired_max_days'
  | 'plan_ids'
  | 'min_duration_days'
  | 'branch_ids'
  | 'min_price_paisa'
  | 'starts_on'
  | 'ends_on'
  | 'max_uses'
  | 'max_uses_per_member'
>

/** Names by id, for the plans and branches a rule lists. */
export type CouponNames = {
  plans: Readonly<Record<string, string>>
  branches: Readonly<Record<string, string>>
}

/** More than this many plans and the sentence gives the number instead. */
const NAMED_PLANS = 3

function joinWords(words: string[], last: 'and' | 'or') {
  if (words.length < 2) return words[0] ?? ''
  return `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`
}

export function days(count: number) {
  return `${count} ${count === 1 ? 'day' : 'days'}`
}

/** The currency never parts from its number at the end of a line. */
function money(paisa: number) {
  return formatMoney(paisa).replace(' ', '\u00a0')
}

/** "NPR 500 off", or null while there is no amount yet. */
export function discountText(
  rules: Pick<CouponRules, 'kind' | 'amount_paisa' | 'percent' | 'max_discount_paisa'>
) {
  if (rules.kind === 'fixed') {
    return rules.amount_paisa ? `${money(rules.amount_paisa)} off` : null
  }
  if (!rules.percent) return null
  return rules.max_discount_paisa
    ? `${rules.percent}% off, at most ${money(rules.max_discount_paisa)}`
    : `${rules.percent}% off`
}

/** The day range alone: "31 days or more", "31 to 60 days". Null when there is none. */
function expiredDays({ expired_min_days: min, expired_max_days: max }: CouponRules) {
  if (min && max) return min === max ? days(min) : `${min} to ${days(max)}`
  if (min) return `${days(min)} or more`
  if (max) return `${days(max)} or less`
  return null
}

/** For a table cell: "Expired 31 days or more". */
export function audienceText(rules: CouponRules) {
  const range = rules.audience === 'expired' ? expiredDays(rules) : null
  return range ? `Expired ${range}` : COUPON_AUDIENCE_LABELS[rules.audience]
}

function forWhom(rules: CouponRules) {
  switch (rules.audience) {
    case 'anyone':
      return 'for anyone'
    case 'new':
      return 'for new members'
    case 'renewing':
      return 'for renewing members'
    case 'expired': {
      const range = expiredDays(rules)
      return range ? `for members expired ${range}` : 'for expired members'
    }
  }
}

/** "any plan of 30 days or longer costing NPR 2,000 or more" */
export function plansText(rules: CouponRules, names: CouponNames) {
  const length = rules.min_duration_days ? `${days(rules.min_duration_days)} or longer` : null
  const price = rules.min_price_paisa ? `${money(rules.min_price_paisa)} or more` : null

  if (rules.plan_ids.length === 0) {
    return `any plan${length ? ` of ${length}` : ''}${price ? ` costing ${price}` : ''}`
  }

  const chosen =
    rules.plan_ids.length <= NAMED_PLANS
      ? joinWords(planNames(rules, names), 'or')
      : `one of ${rules.plan_ids.length} chosen plans`
  const conditions = [length && `is ${length}`, price && `costs ${price}`].filter(
    (part): part is string => Boolean(part)
  )
  return conditions.length > 0 ? `${chosen} if it ${joinWords(conditions, 'and')}` : chosen
}

export function planNames(rules: CouponRules, names: CouponNames) {
  return rules.plan_ids.map((id) => names.plans[id] ?? 'a deleted plan')
}

export function branchesText(rules: CouponRules, names: CouponNames) {
  if (rules.branch_ids.length === 0) return 'every branch'
  return joinWords(
    rules.branch_ids.map((id) => names.branches[id] ?? 'another branch'),
    'and'
  )
}

function datesText(rules: CouponRules) {
  if (!rules.starts_on) return null
  return rules.ends_on
    ? `Valid ${formatDate(rules.starts_on)} to ${formatDate(rules.ends_on)}.`
    : `Valid from ${formatDate(rules.starts_on)}, with no last day.`
}

function limitsText({ max_uses: total, max_uses_per_member: each }: CouponRules) {
  const perMember =
    each === null
      ? 'No limit per member'
      : each === 1
        ? 'Once per member'
        : `${each} times per member`
  return total ? `${perMember}, ${total} ${total === 1 ? 'use' : 'uses'} in all.` : `${perMember}.`
}

/** The whole coupon in plain English, or null while the discount is not typed yet. */
export function couponSentence(rules: CouponRules, names: CouponNames) {
  const discount = discountText(rules)
  if (!discount) return null

  // A gym with one branch never needs to be told where.
  const where =
    rules.branch_ids.length > 0 && Object.keys(names.branches).length > 1
      ? `, at ${branchesText(rules, names)}`
      : ''
  // "10% off, at most NPR 500, any plan" would lose the "off" it belongs to.
  const offer =
    rules.kind === 'percent' && rules.max_discount_paisa
      ? `${rules.percent}% off ${plansText(rules, names)}, at most ${money(rules.max_discount_paisa)}`
      : `${discount} ${plansText(rules, names)}`

  return [`${offer}, ${forWhom(rules)}${where}.`, limitsText(rules), datesText(rules)]
    .filter(Boolean)
    .join(' ')
}

/** "6 / 50", or "6" when there is no limit. */
export function usesText(uses: number, maxUses: number | null) {
  return maxUses === null ? String(uses) : `${uses} / ${maxUses}`
}

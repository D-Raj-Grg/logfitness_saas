import type { CouponRules } from '@/components/coupons/coupon-rules'
import type { CouponAudience, CouponKind, CouponOverview } from '@/lib/coupons'
import { toPaisa } from '@/lib/format'

/** The form as typed: every number is still text. */
export type CouponDraft = {
  code: string
  name: string
  kind: CouponKind
  amount: string
  percent: string
  maxDiscount: string
  audience: CouponAudience
  expiredMinDays: string
  expiredMaxDays: string
  planMode: 'any' | 'chosen'
  planIds: string[]
  minDurationDays: string
  minPrice: string
  branchIds: string[]
  startsOn: string
  endsOn: string
  maxUses: string
  maxUsesPerMember: string
  isActive: boolean
}

export function emptyDraft(today: string): CouponDraft {
  return {
    code: '',
    name: '',
    kind: 'fixed',
    amount: '',
    percent: '',
    maxDiscount: '',
    audience: 'anyone',
    expiredMinDays: '',
    expiredMaxDays: '',
    planMode: 'any',
    planIds: [],
    minDurationDays: '',
    minPrice: '',
    branchIds: [],
    startsOn: today,
    endsOn: '',
    maxUses: '',
    maxUsesPerMember: '1',
    isActive: true,
  }
}

const rupees = (paisa: number | null) => (paisa ? String(paisa / 100) : '')
const digits = (value: number | null) => (value === null ? '' : String(value))

export function draftFromCoupon(coupon: CouponOverview): CouponDraft {
  return {
    code: coupon.code,
    name: coupon.name,
    kind: coupon.kind,
    amount: rupees(coupon.amount_paisa),
    percent: digits(coupon.percent),
    maxDiscount: rupees(coupon.max_discount_paisa),
    audience: coupon.audience,
    expiredMinDays: digits(coupon.expired_min_days),
    expiredMaxDays: digits(coupon.expired_max_days),
    planMode: coupon.plan_ids.length > 0 ? 'chosen' : 'any',
    planIds: coupon.plan_ids,
    minDurationDays: digits(coupon.min_duration_days),
    minPrice: rupees(coupon.min_price_paisa),
    branchIds: coupon.branch_ids,
    startsOn: coupon.starts_on,
    endsOn: coupon.ends_on ?? '',
    maxUses: digits(coupon.max_uses),
    maxUsesPerMember: digits(coupon.max_uses_per_member),
    isActive: coupon.is_active,
  }
}

/** The same rules under a code still to be typed, from today. */
export function duplicateDraft(coupon: CouponOverview, today: string): CouponDraft {
  return {
    ...draftFromCoupon(coupon),
    code: '',
    startsOn: today,
    endsOn: coupon.ends_on && coupon.ends_on >= today ? coupon.ends_on : '',
    isActive: true,
  }
}

function paisa(value: string) {
  if (!value.trim()) return null
  try {
    const amount = toPaisa(value)
    return amount > 0 ? amount : null
  } catch {
    return null
  }
}

function whole(value: string) {
  return /^\d+$/.test(value.trim()) ? Number(value) || null : null
}

/** What the draft would do if it were saved now. Half-typed numbers count as empty. */
export function rulesFromDraft(draft: CouponDraft): CouponRules {
  const expired = draft.audience === 'expired'
  return {
    kind: draft.kind,
    amount_paisa: paisa(draft.amount),
    percent: whole(draft.percent),
    max_discount_paisa: paisa(draft.maxDiscount),
    audience: draft.audience,
    expired_min_days: expired ? whole(draft.expiredMinDays) : null,
    expired_max_days: expired ? whole(draft.expiredMaxDays) : null,
    plan_ids: draft.planMode === 'chosen' ? draft.planIds : [],
    min_duration_days: whole(draft.minDurationDays),
    branch_ids: draft.branchIds,
    min_price_paisa: paisa(draft.minPrice),
    starts_on: draft.startsOn,
    ends_on: draft.endsOn || null,
    max_uses: whole(draft.maxUses),
    max_uses_per_member: whole(draft.maxUsesPerMember),
  }
}

import type { Database } from '@/lib/types/database'

export type CouponRow = Database['public']['Tables']['coupons']['Row']
export type CouponInsert = Database['public']['Tables']['coupons']['Insert']
export type CouponUpdate = Database['public']['Tables']['coupons']['Update']
export type CouponKind = Database['public']['Enums']['coupon_kind']
export type CouponAudience = Database['public']['Enums']['coupon_audience']

export type CouponState = 'on' | 'scheduled' | 'ended' | 'used_up' | 'off'

/** A coupon with what has come of it. Views type every column nullable; these are not. */
export type CouponOverview = CouponRow & {
  state: CouponState
  uses: number
  discount_given_paisa: number
  collected_paisa: number
  /** Any use at all, given back or not: the money rules are locked from then on. */
  ever_used: boolean
}

/** A coupon this sale qualifies for, with what it would take off. */
export type EligibleCoupon = { code: string; name: string; discount_paisa: number }

export type CouponCheck =
  | { ok: true; code: string; name: string; discount_paisa: number }
  | { ok: false; reason: string }

export const COUPON_STATE_LABELS: Record<CouponState, string> = {
  on: 'On',
  scheduled: 'Scheduled',
  ended: 'Ended',
  used_up: 'Used up',
  off: 'Off',
}

export const COUPON_AUDIENCE_LABELS: Record<CouponAudience, string> = {
  anyone: 'Anyone',
  new: 'New members',
  renewing: 'Renewing members',
  expired: 'Expired members',
}

import { emptyDraft, type CouponDraft } from '@/components/coupons/coupon-draft'

type CouponPreset = { id: string; code: string; summary: string; values: Partial<CouponDraft> }

/**
 * The two win-back offers. No upper limit on the days: a member texted on day 58
 * who pays on day 63 still gets what they were promised.
 */
export const COUPON_PRESETS: CouponPreset[] = [
  {
    id: 'comeback-500',
    code: 'COMEBACK500',
    summary: 'NPR 500 off for members expired 31 days or more',
    values: {
      code: 'COMEBACK500',
      name: 'Come back, NPR 500 off',
      amount: '500',
      audience: 'expired',
      expiredMinDays: '31',
      minDurationDays: '30',
      minPrice: '2000',
    },
  },
  {
    id: 'comeback-1000',
    code: 'COMEBACK1000',
    summary: 'NPR 1,000 off 6 months for members expired 61 days or more',
    values: {
      code: 'COMEBACK1000',
      name: 'Come back, NPR 1,000 off 6 months',
      amount: '1000',
      audience: 'expired',
      expiredMinDays: '61',
      minDurationDays: '180',
    },
  },
]

export function presetDraft(id: string | undefined, today: string): CouponDraft | null {
  const preset = COUPON_PRESETS.find((item) => item.id === id)
  return preset ? { ...emptyDraft(today), ...preset.values } : null
}

export function unusedPresets(codes: string[]) {
  return COUPON_PRESETS.filter((preset) => !codes.includes(preset.code))
}

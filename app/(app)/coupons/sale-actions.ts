'use server'

import { z } from 'zod'

import { requirePermission } from '@/lib/auth'
import type { CouponCheck, EligibleCoupon } from '@/lib/coupons'
import { checkCoupon, eligibleCoupons } from '@/lib/db/coupons'
import { couponCodeSchema } from '@/lib/validation/plans'

const saleSchema = z.object({
  planId: z.uuid(),
  branchId: z.uuid(),
  /** Null while registering: the member does not exist yet. */
  memberId: z.uuid().nullable(),
})

export type SaleCoupons = {
  /** Biggest first. Null when they could not be loaded. */
  coupons: EligibleCoupon[] | null
  /** The answer for the code asked about. Null when none was, or it failed. */
  check: CouponCheck | null
}

// Next runs a page's Server Actions one after another, so a lookup that hangs
// would hold the sale up behind it.
const LOOKUP_LIMIT_MS = 4000

async function orNull<T>(lookup: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      lookup,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), LOOKUP_LIMIT_MS)
      }),
    ])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The coupons one sale qualifies for and, when `code` is given, whether that
 * one fits. One call for both: changing the plan needs the two together.
 */
export async function loadSaleCoupons(
  sale: { planId: string; branchId: string; memberId: string | null },
  code: string | null
): Promise<SaleCoupons> {
  const staff = await requirePermission('payments.collect')

  const parsed = saleSchema.safeParse(sale)
  if (!parsed.success) return { coupons: null, check: null }

  if (staff.role !== 'owner' && !staff.branchIds.includes(parsed.data.branchId)) {
    return {
      coupons: [],
      check: code ? { ok: false, reason: 'You can only sell at your own branch.' } : null,
    }
  }

  const typed = couponCodeSchema.safeParse(code ?? undefined)
  const [coupons, check] = await Promise.all([
    orNull(eligibleCoupons(parsed.data)),
    !typed.success
      ? ({ ok: false, reason: `${typed.error.issues[0].message}.` } as const)
      : typed.data
        ? orNull(checkCoupon(typed.data, parsed.data))
        : null,
  ])

  return {
    coupons:
      coupons?.map(({ code, name, discount_paisa }) => ({ code, name, discount_paisa })) ??
      null,
    check,
  }
}

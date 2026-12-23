import type {
  CouponCheck,
  CouponInsert,
  CouponOverview,
  CouponUpdate,
  EligibleCoupon,
} from '@/lib/coupons'
import { createClient } from '@/lib/supabase/server'

/** Newest first, with uses and money. */
export async function listCoupons(): Promise<CouponOverview[]> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('coupon_overview')
    .select('*')
    .order('created_at', { ascending: false })
    .order('id')

  if (error) throw error
  return (data ?? []) as unknown as CouponOverview[]
}

export async function getCoupon(couponId: string): Promise<CouponOverview | null> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('coupon_overview')
    .select('*')
    .eq('id', couponId)
    .maybeSingle()

  if (error) throw error
  return data as unknown as CouponOverview | null
}

/** Who used a coupon, newest first. A given-back use stays, with released_at set. */
export async function listCouponUses(couponId: string, limit = 100) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('coupon_redemptions')
    .select(
      `id, member_id, invoice_id, discount_paisa, redeemed_at, released_at,
       member:members!coupon_redemptions_member_fkey(full_name, member_code),
       membership:memberships!coupon_redemptions_membership_fkey(plan_name),
       staff:staff!coupon_redemptions_redeemed_by_fkey(full_name)`
    )
    .eq('coupon_id', couponId)
    .order('redeemed_at', { ascending: false })
    .order('id')
    .limit(limit)

  if (error) throw error
  return data ?? []
}

export async function insertCoupon(values: CouponInsert) {
  const supabase = await createClient()
  const { data, error } = await supabase.from('coupons').insert(values).select('id').single()

  if (error) throw error
  return data
}

/** RLS turns a refused update into "no rows", so an empty answer is an error here. */
export async function updateCoupon(couponId: string, values: CouponUpdate) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('coupons')
    .update(values)
    .eq('id', couponId)
    .select('id')
    .maybeSingle()

  if (error) throw error
  if (!data) throw new Error('You can only change coupons for your own branches.')
}

/** Only a coupon nobody has used; the database refuses the rest. */
export async function deleteCoupon(couponId: string) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('coupons')
    .delete()
    .eq('id', couponId)
    .select('id')
    .maybeSingle()

  if (error) throw error
  if (!data) throw new Error('You can only delete coupons for your own branches.')
}

type SaleTarget = { planId: string; branchId: string; memberId?: string | null }

/** One typed code against one sale. The sale itself checks again. */
export async function checkCoupon(code: string, sale: SaleTarget): Promise<CouponCheck> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('check_coupon', {
    p_code: code,
    p_plan_id: sale.planId,
    p_branch_id: sale.branchId,
    p_member_id: sale.memberId ?? undefined,
  })

  if (error) throw error
  return data as unknown as CouponCheck
}

export async function eligibleCoupons(sale: SaleTarget): Promise<EligibleCoupon[]> {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('eligible_coupons', {
    p_plan_id: sale.planId,
    p_branch_id: sale.branchId,
    p_member_id: sale.memberId ?? undefined,
  })

  if (error) throw error
  return data ?? []
}

export async function couponDiscountReport(args: {
  branchIds: string[] | null
  from: string
  to: string
}) {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('coupon_discount_report', {
    p_branch_ids: args.branchIds ?? undefined,
    p_from: args.from,
    p_to: args.to,
  })

  if (error) throw error
  return data ?? []
}

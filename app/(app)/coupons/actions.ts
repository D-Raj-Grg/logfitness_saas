'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'

import { canScopePlan } from '@/components/plans/plan-scope'
import { requirePermission } from '@/lib/auth'
import type { CouponUpdate } from '@/lib/coupons'
import {
  deleteCoupon as deleteCouponRow,
  getCoupon,
  insertCoupon,
  updateCoupon as updateCouponRow,
} from '@/lib/db/coupons'
import type { CurrentStaff } from '@/lib/roles'
import { rpcErrorMessage } from '@/lib/rpc-error'
import {
  couponIdSchema,
  couponSchemaFor,
  usedCouponSchema,
  type CouponInput,
} from '@/lib/validation/coupons'

export type CouponFormState = {
  error?: string
  success?: string
  fieldErrors?: Partial<Record<string, string[]>>
}

const OUT_OF_SCOPE = 'A coupon must be for your own branches. Pick at least one.'

function text(formData: FormData, name: string) {
  const value = formData.get(name)
  return typeof value === 'string' ? value : ''
}

function couponValues(formData: FormData) {
  return {
    name: text(formData, 'name'),
    startsOn: text(formData, 'startsOn'),
    endsOn: text(formData, 'endsOn'),
    maxUses: text(formData, 'maxUses'),
    maxUsesPerMember: text(formData, 'maxUsesPerMember'),
    isActive: formData.get('isActive') !== 'false',
    code: text(formData, 'code'),
    kind: text(formData, 'kind'),
    amount: text(formData, 'amount'),
    percent: text(formData, 'percent'),
    maxDiscount: text(formData, 'maxDiscount'),
    audience: text(formData, 'audience'),
    expiredMinDays: text(formData, 'expiredMinDays'),
    expiredMaxDays: text(formData, 'expiredMaxDays'),
    planMode: text(formData, 'planMode'),
    planIds: formData.getAll('planIds').map(String),
    minDurationDays: text(formData, 'minDurationDays'),
    minPrice: text(formData, 'minPrice'),
    branchIds: formData.getAll('branchIds').map(String),
  }
}

function openRow(data: z.infer<typeof usedCouponSchema>) {
  return {
    name: data.name,
    starts_on: data.startsOn,
    ends_on: data.endsOn,
    max_uses: data.maxUses,
    max_uses_per_member: data.maxUsesPerMember,
    is_active: data.isActive,
  }
}

function couponRow(data: CouponInput) {
  return {
    ...openRow(data),
    code: data.code,
    kind: data.kind,
    amount_paisa: data.amount,
    percent: data.percent,
    max_discount_paisa: data.maxDiscount,
    audience: data.audience,
    expired_min_days: data.expiredMinDays,
    expired_max_days: data.expiredMaxDays,
    plan_ids: data.planIds,
    min_duration_days: data.minDurationDays,
    min_price_paisa: data.minPrice,
    branch_ids: data.branchIds,
  }
}

function saveError(error: unknown): CouponFormState {
  const code = (error as { code?: unknown } | null)?.code
  if (code === '23505') {
    return { fieldErrors: { code: ['Another coupon already uses this code'] } }
  }
  if (code === '42501') return { error: 'You can only save coupons for your own branches.' }
  return { error: rpcErrorMessage(error, 'The coupon could not be saved.') }
}

/** RLS would refuse too, but as "no rows"; this says why. */
async function loadCouponForActor(actor: CurrentStaff, couponId: string) {
  const coupon = await getCoupon(couponId)
  if (!coupon) return { error: 'That coupon could not be found.' as const }
  if (!canScopePlan(actor.role, actor.branchIds, coupon.branch_ids)) {
    return { error: 'Only an owner can change a coupon used outside your branches.' as const }
  }
  return { coupon }
}

function revalidateCoupon(couponId: string) {
  revalidatePath('/coupons')
  revalidatePath(`/coupons/${couponId}`)
}

export async function createCoupon(
  _prevState: CouponFormState,
  formData: FormData
): Promise<CouponFormState> {
  const staff = await requirePermission('coupons.manage')

  const values = couponValues(formData)
  const parsed = couponSchemaFor(values).safeParse(values)
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors }

  if (!canScopePlan(staff.role, staff.branchIds, parsed.data.branchIds)) {
    return { fieldErrors: { branchIds: [OUT_OF_SCOPE] } }
  }

  let created: { id: string }
  try {
    created = await insertCoupon({
      ...couponRow(parsed.data),
      org_id: staff.orgId,
      created_by: staff.staffId,
    })
  } catch (error) {
    return saveError(error)
  }

  revalidatePath('/coupons')
  redirect(`/coupons/${created.id}?done=coupon-created`)
}

export async function updateCoupon(
  _prevState: CouponFormState,
  formData: FormData
): Promise<CouponFormState> {
  const staff = await requirePermission('coupons.manage')

  const id = couponIdSchema.safeParse({ couponId: formData.get('couponId') })
  if (!id.success) return { error: 'That coupon could not be found.' }
  const { couponId } = id.data

  // The form says which fields it showed. If the coupon was used while the full
  // form was open, the database refuses the change with its own sentence.
  const values = couponValues(formData)
  const parsed =
    formData.get('locked') === 'true'
      ? usedCouponSchema.transform(openRow).safeParse(values)
      : couponSchemaFor(values).transform(couponRow).safeParse(values)
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors }

  const row: CouponUpdate = parsed.data
  if (row.branch_ids && !canScopePlan(staff.role, staff.branchIds, row.branch_ids)) {
    return { fieldErrors: { branchIds: [OUT_OF_SCOPE] } }
  }

  try {
    const existing = await loadCouponForActor(staff, couponId)
    if ('error' in existing) return { error: existing.error }
    await updateCouponRow(couponId, row)
  } catch (error) {
    return saveError(error)
  }

  revalidateCoupon(couponId)
  redirect(`/coupons/${couponId}?done=coupon-saved`)
}

export async function setCouponActive(
  _prevState: CouponFormState,
  formData: FormData
): Promise<CouponFormState> {
  const staff = await requirePermission('coupons.manage')

  const parsed = couponIdSchema.extend({ isActive: z.enum(['true', 'false']) }).safeParse({
    couponId: formData.get('couponId'),
    isActive: formData.get('isActive'),
  })
  if (!parsed.success) return { error: 'That coupon could not be changed.' }

  const { couponId } = parsed.data
  const isActive = parsed.data.isActive === 'true'
  let code: string
  try {
    const existing = await loadCouponForActor(staff, couponId)
    if ('error' in existing) return { error: existing.error }
    code = existing.coupon.code
    await updateCouponRow(couponId, { is_active: isActive })
  } catch (error) {
    return saveError(error)
  }

  revalidateCoupon(couponId)
  return { success: `${code} switched ${isActive ? 'on' : 'off'}.` }
}

export async function deleteCoupon(
  _prevState: CouponFormState,
  formData: FormData
): Promise<CouponFormState> {
  const staff = await requirePermission('coupons.manage')

  const parsed = couponIdSchema.safeParse({ couponId: formData.get('couponId') })
  if (!parsed.success) return { error: 'That coupon could not be found.' }

  try {
    const existing = await loadCouponForActor(staff, parsed.data.couponId)
    if ('error' in existing) return { error: existing.error }
    if (existing.coupon.ever_used) {
      return { error: 'A used coupon cannot be deleted. Switch it off instead.' }
    }
    await deleteCouponRow(parsed.data.couponId)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The coupon could not be deleted.') }
  }

  revalidatePath('/coupons')
  redirect('/coupons?done=coupon-deleted')
}

import { notFound, redirect } from 'next/navigation'
import { z } from 'zod'

import { loadCouponOptions } from '@/app/(app)/coupons/form-options'
import { BreadcrumbLabel } from '@/components/app/breadcrumb-label'
import { draftFromCoupon } from '@/components/coupons/coupon-draft'
import { CouponForm } from '@/components/coupons/coupon-form'
import { canScopePlan } from '@/components/plans/plan-scope'
import { requirePermission } from '@/lib/auth'
import { getCoupon } from '@/lib/db/coupons'

export default async function EditCouponPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const [staff, { id }] = await Promise.all([requirePermission('coupons.manage'), params])
  if (!z.uuid().safeParse(id).success) notFound()

  const coupon = await getCoupon(id)
  if (!coupon) notFound()
  // Their page says why it cannot be changed.
  if (!canScopePlan(staff.role, staff.branchIds, coupon.branch_ids)) redirect(`/coupons/${id}`)

  const options = await loadCouponOptions(staff, coupon.plan_ids)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <BreadcrumbLabel segment={id} label={coupon.code} />
      <div>
        <h1 className="text-2xl font-semibold">
          Edit <span className="font-mono break-all">{coupon.code}</span>
        </h1>
        <p className="text-sm text-muted-foreground">
          Changes count from the next sale. Past invoices stay as they are.
        </p>
      </div>

      <CouponForm
        initial={draftFromCoupon(coupon)}
        options={options}
        saved={{ id: coupon.id, everUsed: coupon.ever_used, uses: coupon.uses }}
      />
    </div>
  )
}

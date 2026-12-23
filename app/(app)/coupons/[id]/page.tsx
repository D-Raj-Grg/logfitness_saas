import { notFound } from 'next/navigation'
import { z } from 'zod'

import { couponNames } from '@/app/(app)/coupons/form-options'
import { BreadcrumbLabel } from '@/components/app/breadcrumb-label'
import { StatTile } from '@/components/app/stat-tile'
import { CouponActions } from '@/components/coupons/coupon-actions'
import { couponSentence, planNames } from '@/components/coupons/coupon-rules'
import { CouponStateBadge } from '@/components/coupons/coupon-state-badge'
import { CouponUses } from '@/components/coupons/coupon-uses'
import { canScopePlan } from '@/components/plans/plan-scope'
import { Card, CardContent } from '@/components/ui/card'
import { requirePermission } from '@/lib/auth'
import { listBranches } from '@/lib/db/branches'
import { getCoupon, listCouponUses } from '@/lib/db/coupons'
import { listPlans } from '@/lib/db/plans'
import { formatMoney } from '@/lib/format'
import { getMyPermissions } from '@/lib/permissions'
import { canViewMembers } from '@/lib/roles'

const USES_SHOWN = 100

export default async function CouponPage({ params }: { params: Promise<{ id: string }> }) {
  const [staff, { id }] = await Promise.all([requirePermission('coupons.manage'), params])
  if (!z.uuid().safeParse(id).success) notFound()

  const [coupon, uses, plans, branches, perms] = await Promise.all([
    getCoupon(id),
    listCouponUses(id, USES_SHOWN),
    listPlans(),
    listBranches(),
    getMyPermissions(),
  ])
  if (!coupon) notFound()

  const names = couponNames(plans, branches)
  const editable = canScopePlan(staff.role, staff.branchIds, coupon.branch_ids)

  return (
    <div className="flex flex-col gap-6">
      <BreadcrumbLabel segment={id} label={coupon.code} />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="font-mono text-2xl font-semibold break-all">{coupon.code}</h1>
            <CouponStateBadge state={coupon.state} />
          </div>
          <p className="text-sm break-words text-muted-foreground">{coupon.name}</p>
        </div>
        <CouponActions
          coupon={{
            id: coupon.id,
            code: coupon.code,
            isActive: coupon.is_active,
            everUsed: coupon.ever_used,
            editable,
          }}
        />
      </div>

      <Card>
        <CardContent className="flex flex-col gap-2 py-4">
          <p className="max-w-prose text-base text-pretty">{couponSentence(coupon, names)}</p>
          {coupon.plan_ids.length > 3 ? (
            <p className="max-w-prose text-sm text-muted-foreground">
              Plans: {planNames(coupon, names).join(', ')}
            </p>
          ) : null}
          {editable ? null : (
            <p className="text-sm text-muted-foreground">
              This coupon also works outside your branches, so only an owner can change it. You
              can duplicate it for your own.
            </p>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile
          label="Uses"
          value={String(coupon.uses)}
          hint={coupon.max_uses === null ? 'No limit' : `Of ${coupon.max_uses} in all`}
        />
        <StatTile
          label="Discount given"
          value={formatMoney(coupon.discount_given_paisa)}
          hint="Taken off the plan price"
        />
        <StatTile
          label="Collected"
          value={formatMoney(coupon.collected_paisa)}
          hint="Paid so far on those sales"
        />
      </div>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Who used it</h2>
        <CouponUses rows={uses} canOpenMember={canViewMembers(perms)} />
        {uses.length === USES_SHOWN ? (
          <p className="text-sm text-muted-foreground">Showing the latest {USES_SHOWN}.</p>
        ) : null}
      </section>
    </div>
  )
}

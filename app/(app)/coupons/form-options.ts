import 'server-only'

import type { CouponFormOptions } from '@/components/coupons/coupon-form'
import type { CouponNames } from '@/components/coupons/coupon-rules'
import { listBranches } from '@/lib/db/branches'
import { listPlans } from '@/lib/db/plans'
import type { CurrentStaff } from '@/lib/roles'

/** The plans and branches one person may put on a coupon, and every name. */
export async function loadCouponOptions(
  staff: CurrentStaff,
  chosenPlanIds: string[] = []
): Promise<CouponFormOptions> {
  const [plans, branches] = await Promise.all([listPlans(), listBranches()])
  const owner = staff.role === 'owner'
  const known = new Set(plans.map((plan) => plan.id))

  return {
    // A plan off sale is offered only where the coupon already lists it.
    plans: plans
      .filter(
        (plan) =>
          chosenPlanIds.includes(plan.id) ||
          (plan.is_active &&
            (owner ||
              plan.branch_ids.length === 0 ||
              plan.branch_ids.some((id) => staff.branchIds.includes(id))))
      )
      .map((plan) => ({
        id: plan.id,
        name: plan.name,
        pricePaisa: plan.price_paisa,
        durationDays: plan.duration_days,
        onSale: plan.is_active,
      }))
      // A coupon keeps the id of a deleted plan. Listed, so it can be unticked.
      .concat(
        chosenPlanIds
          .filter((id) => !known.has(id))
          .map((id) => ({
            id,
            name: 'Deleted plan',
            pricePaisa: 0,
            durationDays: null,
            onSale: false,
          }))
      ),
    branches: branches
      .filter((branch) => owner || staff.branchIds.includes(branch.id))
      .map(({ id, name }) => ({ id, name })),
    names: couponNames(plans, branches),
    mustPickBranch: !owner,
  }
}

type Named = { id: string; name: string }

export function couponNames(plans: Named[], branches: Named[]): CouponNames {
  return {
    plans: Object.fromEntries(plans.map((plan) => [plan.id, plan.name])),
    branches: Object.fromEntries(branches.map((branch) => [branch.id, branch.name])),
  }
}

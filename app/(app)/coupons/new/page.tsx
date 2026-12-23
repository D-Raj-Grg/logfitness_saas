import { z } from 'zod'

import { loadCouponOptions } from '@/app/(app)/coupons/form-options'
import { duplicateDraft, emptyDraft } from '@/components/coupons/coupon-draft'
import { CouponForm } from '@/components/coupons/coupon-form'
import { presetDraft } from '@/components/coupons/coupon-presets'
import { requirePermission } from '@/lib/auth'
import { getCoupon } from '@/lib/db/coupons'
import { todayInTimezone } from '@/lib/format'

const querySchema = z.object({
  from: z.uuid().optional().catch(undefined),
  preset: z.string().optional().catch(undefined),
})

export default async function NewCouponPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const [staff, raw] = await Promise.all([requirePermission('coupons.manage'), searchParams])
  const { from, preset } = querySchema.parse(raw)

  const [source, options] = await Promise.all([
    from ? getCoupon(from) : null,
    loadCouponOptions(staff),
  ])

  const today = todayInTimezone()
  const draft = source
    ? duplicateDraft(source, today)
    : (presetDraft(preset, today) ?? emptyDraft(today))

  // Plans deleted or off sale since are left behind. "Chosen plans" stays picked
  // even if none remain, so the copy never widens to any plan by itself.
  const offered = new Set(options.plans.map((plan) => plan.id))
  draft.planIds = draft.planIds.filter((planId) => offered.has(planId))

  // A manager's coupon always names branches, so theirs start picked.
  if (staff.role !== 'owner') {
    const own = options.branches.map((branch) => branch.id)
    const kept = draft.branchIds.filter((id) => own.includes(id))
    draft.branchIds = kept.length > 0 ? kept : own
  }

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold">New coupon</h1>
        <p className="text-sm text-muted-foreground">
          {source
            ? `Copied from ${source.code}. Give it a code of its own.`
            : 'Set who gets it and how much comes off. The desk only types the code.'}
        </p>
      </div>

      {/* Keyed, so that following a preset link while the form is open fills it. */}
      <CouponForm key={from ?? preset ?? 'new'} initial={draft} options={options} />
    </div>
  )
}

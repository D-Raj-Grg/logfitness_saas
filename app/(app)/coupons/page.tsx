import Link from 'next/link'

import { CouponList } from '@/components/coupons/coupon-list'
import { unusedPresets } from '@/components/coupons/coupon-presets'
import { canScopePlan } from '@/components/plans/plan-scope'
import { buttonVariants } from '@/components/ui/button'
import { requirePermission } from '@/lib/auth'
import { listCoupons } from '@/lib/db/coupons'

export default async function CouponsPage() {
  const staff = await requirePermission('coupons.manage')
  const coupons = await listCoupons()

  const presets = unusedPresets(coupons.map((coupon) => coupon.code))
  const editableIds = new Set(
    coupons
      .filter((coupon) => canScopePlan(staff.role, staff.branchIds, coupon.branch_ids))
      .map((coupon) => coupon.id)
  )

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Coupons</h1>
          <p className="text-sm text-muted-foreground">
            Discounts the desk gives with a code. The rules are checked on every sale.
          </p>
        </div>
        <Link href="/coupons/new" className={buttonVariants()}>
          New coupon
        </Link>
      </div>

      {coupons.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-lg border border-dashed p-8 text-center">
          <div className="flex flex-col gap-1">
            <p className="font-medium">No coupons yet</p>
            <p className="text-sm text-muted-foreground">
              Start with one of these for members who stopped coming. You can change
              everything before you save.
            </p>
          </div>
          <div className="flex w-full flex-col justify-center gap-3 sm:flex-row">
            {presets.map((preset) => (
              <Link
                key={preset.id}
                href={`/coupons/new?preset=${preset.id}`}
                className="flex flex-col gap-1 rounded-lg border bg-card p-4 text-left transition-colors outline-none hover:border-primary/50 focus-visible:ring-2 focus-visible:ring-ring/50 sm:max-w-72"
              >
                <span className="font-mono text-sm font-medium">{preset.code}</span>
                <span className="text-sm text-muted-foreground">{preset.summary}</span>
              </Link>
            ))}
          </div>
        </div>
      ) : (
        <>
          <CouponList rows={coupons} editableIds={editableIds} />
          {presets.length > 0 ? (
            <p className="text-sm text-muted-foreground">
              Ready-made win-back coupons:{' '}
              {presets.map((preset, index) => (
                <span key={preset.id}>
                  {index > 0 ? ', ' : null}
                  <Link
                    href={`/coupons/new?preset=${preset.id}`}
                    className="font-mono text-foreground underline underline-offset-2"
                    title={preset.summary}
                  >
                    {preset.code}
                  </Link>
                </span>
              ))}
            </p>
          ) : null}
        </>
      )}
    </div>
  )
}

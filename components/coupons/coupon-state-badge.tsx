import { Badge } from '@/components/ui/badge'
import { COUPON_STATE_LABELS, type CouponState } from '@/lib/coupons'

export function CouponStateBadge({ state }: { state: CouponState }) {
  return (
    <Badge
      variant={state === 'on' ? 'default' : state === 'scheduled' ? 'outline' : 'secondary'}
    >
      {COUPON_STATE_LABELS[state]}
    </Badge>
  )
}

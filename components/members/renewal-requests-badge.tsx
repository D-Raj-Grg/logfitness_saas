import Link from 'next/link'
import { BellRing } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { countPendingPinResetRequests } from '@/lib/db/pin-reset-requests'
import { countPendingRenewalRequests } from '@/lib/db/renewal-requests'

/**
 * "3 renewal requests" (or PIN requests, or both summed) on the member list heading, the only way into
 * /members/requests. Nothing renders when no one is waiting, and a failed
 * count renders nothing too rather than taking the list down with it.
 */
export async function RenewalRequestsBadge({
  branchIds,
}: {
  branchIds?: string[] | null
}) {
  const [renewals, pins] = await Promise.all([
    countPendingRenewalRequests(branchIds).catch(() => 0),
    countPendingPinResetRequests(branchIds).catch(() => 0),
  ])
  const count = renewals + pins
  if (count === 0) return null
  const noun = pins === 0 ? 'renewal request' : renewals === 0 ? 'PIN request' : 'request'

  return (
    <Button variant="outline" size="sm" render={<Link href="/members/requests" />}>
      <BellRing />
      {count === 1 ? `1 ${noun}` : `${count} ${noun}s`}
    </Button>
  )
}

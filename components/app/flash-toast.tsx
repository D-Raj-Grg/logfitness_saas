'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect } from 'react'
import { toast } from 'sonner'

// For actions that end in redirect(): the page that called them is gone, so the
// destination says it. Fixed messages only, so a typed URL cannot invent one.
const MESSAGES: Record<string, string> = {
  registered: 'Member registered.',
  'member-deleted': 'Member deleted.',
  'coupon-created': 'Coupon created.',
  'coupon-saved': 'Coupon saved.',
  'coupon-deleted': 'Coupon deleted.',
}

export function FlashToast() {
  const params = useSearchParams()
  const pathname = usePathname()
  const router = useRouter()

  useEffect(() => {
    const message = MESSAGES[params.get('done') ?? '']
    if (!message) return
    // The id stops a second run of this effect from stacking a copy.
    toast.success(message, { id: 'flash' })
    const rest = new URLSearchParams(params)
    rest.delete('done')
    const query = rest.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }, [params, pathname, router])

  return null
}

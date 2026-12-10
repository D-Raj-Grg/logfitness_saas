'use client'

import { useEffect } from 'react'
import { toast } from 'sonner'

// Effects can run again for the same result (a hidden page shown again), so
// each result object toasts once.
const shown = new WeakSet<object>()

/**
 * Toasts a Server Action's `success` message. Errors stay inline, next to the
 * field or button they belong to.
 */
export function useSuccessToast(state: { success?: string }) {
  useEffect(() => {
    if (!state.success || shown.has(state)) return
    shown.add(state)
    toast.success(state.success)
  }, [state])
}

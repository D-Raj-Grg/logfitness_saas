'use client'

import { createContext, useCallback, useContext, useLayoutEffect, useState } from 'react'

type Labels = Readonly<Record<string, string>>
type SetLabel = (segment: string, label: string | null) => void

// Two contexts so that naming a record re-renders the breadcrumbs only, never
// the page that supplied the name.
const LabelsContext = createContext<Labels>({})
const SetLabelContext = createContext<SetLabel | null>(null)

/** Sits around the header and the page: the page names a record, the header shows it. */
export function BreadcrumbLabelProvider({ children }: { children: React.ReactNode }) {
  const [labels, setLabels] = useState<Labels>({})
  const setLabel = useCallback<SetLabel>((segment, label) => {
    setLabels((current) => {
      const next = { ...current }
      if (label === null) delete next[segment]
      else next[segment] = label
      return next
    })
  }, [])

  return (
    <SetLabelContext value={setLabel}>
      <LabelsContext value={labels}>{children}</LabelsContext>
    </SetLabelContext>
  )
}

export function useBreadcrumbLabels() {
  return useContext(LabelsContext)
}

/**
 * Rendered by a detail page to put a name in place of the id in its URL.
 * Labels are keyed by that id, so one record can never wear another's name.
 * The layout effect lands before paint: no flash of the generic word when the
 * page arrives, and the first client render still matches the server's.
 */
export function BreadcrumbLabel({ segment, label }: { segment: string; label: string }) {
  const setLabel = useContext(SetLabelContext)

  useLayoutEffect(() => {
    setLabel?.(segment, label)
    return () => setLabel?.(segment, null)
  }, [setLabel, segment, label])

  return null
}

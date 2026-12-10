export const HISTORY_TABS = ['activity', 'profile', 'plans', 'money', 'attendance', 'messages'] as const

export type HistoryTab = (typeof HISTORY_TABS)[number]

/** `?tab=` values from before memberships/freezes and payments/invoices merged. */
const OLD_TABS: Record<string, HistoryTab> = {
  memberships: 'plans',
  freezes: 'plans',
  payments: 'money',
  invoices: 'money',
}

/**
 * The tab a member profile URL opens on. A date or page in the URL means the
 * reader is in the middle of looking at attendance, so an unknown or missing
 * `tab` stays there.
 */
export function historyTabFor(
  tab: string | null | undefined,
  browsingAttendance = false
): HistoryTab {
  return (
    HISTORY_TABS.find((value) => value === tab) ??
    (tab && Object.hasOwn(OLD_TABS, tab) ? OLD_TABS[tab] : undefined) ??
    (browsingAttendance ? 'attendance' : 'activity')
  )
}

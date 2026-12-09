/** The tabs of /settings/notifications, in order; `?tab=` picks one. */
export const NOTIFICATION_SETTINGS_TABS = ['sending', 'messages', 'wording'] as const
export type NotificationSettingsTab = (typeof NOTIFICATION_SETTINGS_TABS)[number]

export function parseNotificationSettingsTab(value: unknown): NotificationSettingsTab {
  return (NOTIFICATION_SETTINGS_TABS as readonly unknown[]).includes(value)
    ? (value as NotificationSettingsTab)
    : 'sending'
}

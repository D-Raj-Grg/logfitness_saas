'use client'

import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  NOTIFICATION_SETTINGS_TABS,
  type NotificationSettingsTab,
} from '@/lib/notifications/settings-tabs'

const LABELS: Record<NotificationSettingsTab, string> = {
  sending: 'Sending',
  messages: 'Automatic messages',
  wording: 'Wording',
}

/**
 * The three parts of the notifications settings, with the open one in the URL
 * (`?tab=`) so a link can land on it. Switching rewrites the URL in place
 * (history.replaceState, which the Next router follows) instead of navigating:
 * all three panels are already rendered, so there is nothing to fetch.
 */
export function NotificationSettingsTabs({
  initial,
  panels,
}: {
  initial: NotificationSettingsTab
  panels: Record<NotificationSettingsTab, React.ReactNode>
}) {
  return (
    <Tabs
      defaultValue={initial}
      className="gap-6"
      onValueChange={(value) => {
        const url = new URL(window.location.href)
        if (value === 'sending') url.searchParams.delete('tab')
        else url.searchParams.set('tab', String(value))
        window.history.replaceState(null, '', url)
      }}
    >
      <TabsList>
        {NOTIFICATION_SETTINGS_TABS.map((tab) => (
          <TabsTrigger key={tab} value={tab}>
            {LABELS[tab]}
          </TabsTrigger>
        ))}
      </TabsList>
      {NOTIFICATION_SETTINGS_TABS.map((tab) => (
        <TabsContent key={tab} value={tab}>
          {panels[tab]}
        </TabsContent>
      ))}
    </Tabs>
  )
}

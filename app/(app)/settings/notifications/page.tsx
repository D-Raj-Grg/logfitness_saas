import Link from 'next/link'

import { NotificationSettingsTabs } from '@/components/notifications/notification-settings-tabs'
import { ProviderForm } from '@/components/notifications/provider-form'
import { RulesForm } from '@/components/notifications/rules-form'
import { SmsRouteControl } from '@/components/notifications/sms-route-control'
import { SmsRoutingCard } from '@/components/notifications/sms-routing-card'
import {
  TemplateEditor,
  type TemplateSlot,
} from '@/components/notifications/template-editor'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { requirePermission } from '@/lib/auth'
import {
  getSmsSendingStatus,
  listNotificationProviders,
  listNotificationRules,
  listNotificationTemplates,
  notificationHasCredential,
  previewNotificationTemplate,
  type NotificationChannel,
  type NotificationEvent,
} from '@/lib/db/notifications'
import { getOrgProfile } from '@/lib/db/orgs'
import { listSmsModemDevices } from '@/lib/db/sms-modem'
import { DEFAULT_TIMEZONE, todayInTimezone } from '@/lib/format'
import { NOTIFICATION_PROVIDERS } from '@/lib/notifications/labels'
import { parseNotificationSettingsTab } from '@/lib/notifications/settings-tabs'
import { smsModemOnline } from '@/lib/notifications/sms-modem'
import { SMS_RETRY_DEFAULTS } from '@/lib/validation/notifications'

const CHANNELS: NotificationChannel[] = ['sms', 'viber', 'email']
const CHANNEL_LABELS: Record<NotificationChannel, string> = {
  sms: 'SMS',
  viber: 'Viber',
  email: 'Email',
}
const EDITABLE_EVENTS: NotificationEvent[] = [
  'renewal_reminder',
  'dues_reminder',
  'birthday_greeting',
  'visitor_welcome',
  'visitor_follow_up',
  'member_welcome',
  'payment_received',
  'dues_cleared',
  'app_invite',
  'app_invite_ios',
  'app_invite_android',
  // 'membership_renewed' joins this list once a Flutter build that knows the
  // event is out: a template saved for it would break that app's template list.
]

/**
 * The instant the page rendered, handed to the SMS routing card so its first
 * client render judges "online" against the same clock as the server did.
 */
function serverNow() {
  return Date.now()
}

/** An integer org setting within bounds, or the default when absent or odd. */
function intSetting(bag: unknown, key: string, min: number, max: number, fallback: number) {
  if (typeof bag !== 'object' || bag === null || Array.isArray(bag)) return fallback
  const value = (bag as Record<string, unknown>)[key]
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback
}

export default async function NotificationSettingsPage({
  searchParams,
}: PageProps<'/settings/notifications'>) {
  const staff = await requirePermission('settings.notifications')
  const raw = await searchParams
  const tab = parseNotificationSettingsTab(Array.isArray(raw.tab) ? raw.tab[0] : raw.tab)

  const [providers, rules, templates, modemDevices, org] = await Promise.all([
    listNotificationProviders(),
    listNotificationRules(),
    listNotificationTemplates(),
    listSmsModemDevices(),
    getOrgProfile(staff.orgId),
  ])

  // The credential flags and the template previews both depend on the first
  // wave but not on each other, so they go out together rather than one after
  // the other.
  const [tokenFlags, slots] = await Promise.all([
    // A boolean per gateway, never the token. Reading one back is impossible by
    // design -- notification_credential is callable by no client role at all.
    Promise.all(
      providers.map(
        async (provider) =>
          [provider.id, await notificationHasCredential(provider.id)] as const
      )
    ),
    // The wording shown is whatever a message would actually use: the gym's own
    // row if it has one, and the built-in otherwise. Resolving it through the
    // database rather than duplicating the defaults here is what stops the
    // preview and the send from drifting apart.
    Promise.all(
      EDITABLE_EVENTS.map(async (event): Promise<TemplateSlot> => {
        const own = templates.find(
          (template) =>
            template.event === event && template.channel === 'sms' && template.is_active
        )
        const resolved = await previewNotificationTemplate(
          staff.orgId,
          event,
          'sms',
          own?.locale ?? 'en'
        )
        return {
          event,
          templateId: own?.id ?? null,
          body: resolved?.body ?? '',
          locale: own?.locale ?? 'en',
        }
      })
    ),
  ])
  const hasToken = Object.fromEntries(tokenFlags)

  // The active one wins. Only active rows are unique per channel, so a channel
  // can hold a paused row alongside a live one, and editing the paused one while
  // the live one keeps sending is the wrong surprise.
  const byChannel = Object.fromEntries(
    CHANNELS.map((channel) => {
      const forChannel = providers.filter((row) => row.channel === channel)
      return [channel, forChannel.find((row) => row.is_active) ?? forChannel[0] ?? null]
    })
  ) as Record<NotificationChannel, (typeof providers)[number] | null>

  const renderedAt = serverNow()
  const sending = await getSmsSendingStatus(staff.orgId, {
    settings: org?.settings ?? null,
    providers,
    modems: modemDevices,
    simOnline: modemDevices.some(
      (device) => device.status === 'active' && smsModemOnline(device.modem, renderedAt)
    ),
  })
  const retryMax = intSetting(org?.settings, 'sms_retry_max', 1, 10, SMS_RETRY_DEFAULTS.retryMax)
  const giveUpHours = intSetting(
    org?.settings,
    'sms_give_up_hours',
    1,
    72,
    SMS_RETRY_DEFAULTS.giveUpHours
  )

  const routeWarning = sending.canSend
    ? null
    : sending.route === 'sim'
      ? 'No SIM is enabled, so no SMS goes out. Turn a SIM on below, or switch to Gateway.'
      : 'No SMS gateway is connected with a token, so no SMS goes out. Connect one below.'

  const channelState = (channel: NotificationChannel) => {
    const provider = byChannel[channel]
    if (!provider) return { label: 'Not set up', dot: 'bg-muted-foreground/40' }
    if (!provider.is_active) return { label: 'Paused', dot: 'bg-amber-500' }
    if (!hasToken[provider.id]) return { label: 'No token', dot: 'bg-amber-500' }
    return { label: 'Connected', dot: 'bg-emerald-500' }
  }

  const sendingPanel = (
    <div className="flex flex-col gap-8">
      <SmsRouteControl
        route={sending.route}
        retryMax={retryMax}
        giveUpHours={giveUpHours}
        warning={routeWarning}
      />

      <SmsRoutingCard
        devices={modemDevices}
        route={sending.route}
        today={todayInTimezone(org?.timezone ?? DEFAULT_TIMEZONE)}
        renderedAt={renderedAt}
      />

      <section aria-labelledby="gateways-heading" className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <h3 id="gateways-heading" className="text-sm font-semibold">
            Gateways
          </h3>
          <p className="text-xs text-muted-foreground">
            Your own accounts, so the credits and sender IDs are yours. Tokens are
            stored encrypted and cannot be read back, only replaced or cleared.
          </p>
        </div>
        <Accordion
          multiple
          className="rounded-lg"
          defaultValue={sending.route === 'gateway' ? ['sms'] : []}
        >
          {CHANNELS.map((channel) => {
            const provider = byChannel[channel] ?? null
            const state = channelState(channel)
            return (
              <AccordionItem key={channel} value={channel}>
                <AccordionTrigger className="items-center hover:no-underline">
                  <span className="flex flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="font-medium">{CHANNEL_LABELS[channel]}</span>
                    {provider ? (
                      <span className="text-sm font-normal text-muted-foreground">
                        {NOTIFICATION_PROVIDERS[provider.provider] ?? provider.provider}
                      </span>
                    ) : null}
                    <span className="inline-flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
                      <span aria-hidden className={`size-1.5 rounded-full ${state.dot}`} />
                      {state.label}
                    </span>
                    {channel === 'sms' && sending.route === 'sim' ? (
                      <span className="text-xs font-normal text-muted-foreground">
                        · not used while SMS go through the SIM
                      </span>
                    ) : null}
                  </span>
                </AccordionTrigger>
                <AccordionContent>
                  <ProviderForm
                    channel={channel}
                    provider={provider}
                    hasToken={provider ? (hasToken[provider.id] ?? false) : false}
                  />
                </AccordionContent>
              </AccordionItem>
            )
          })}
        </Accordion>
      </section>
    </div>
  )

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="text-lg font-semibold">Notifications</h2>
        <p className="text-sm text-muted-foreground">
          How messages go out, which ones are sent, and what they say.{' '}
          <Link href="/notifications" className="underline underline-offset-4">
            See what has been sent
          </Link>
          .
        </p>
      </div>

      <NotificationSettingsTabs
        initial={tab}
        panels={{
          sending: sendingPanel,
          messages: <RulesForm rules={rules} />,
          wording: <TemplateEditor slots={slots} />,
        }}
      />
    </div>
  )
}

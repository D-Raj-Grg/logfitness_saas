import Link from 'next/link'

import { getOrgProfile } from '@/lib/db/orgs'
import { getSmsSendingStatus, listNotificationProviders } from '@/lib/db/notifications'
import { listSmsModemDevices } from '@/lib/db/sms-modem'
import { formatTime } from '@/lib/format'
import { smsModemOnline } from '@/lib/notifications/sms-modem'

const SETTINGS_HREF = '/settings/notifications?tab=sending'

/** The instant this rendered, for judging whether the SIM is online. */
function renderTime() {
  return Date.now()
}

/**
 * Says, above a list of messages, why SMS cannot go out right now on the
 * route the owner picked. Owner-only: gateway rows are owner-only under RLS,
 * and only the owner can change the route. Renders nothing when SMS can send.
 */
export async function SmsRouteBanner({
  orgId,
  idle,
  refused = 0,
}: {
  orgId: string
  /** What the page does with no way to send, e.g. "Reminders are worked out but wait." */
  idle: string
  /** Messages waiting while the network refuses the SIM; 0 = no refusal. */
  refused?: number
}) {
  const [org, providers, modems] = await Promise.all([
    getOrgProfile(orgId),
    listNotificationProviders(),
    listSmsModemDevices().catch(() => []),
  ])
  const now = renderTime()
  const simOnline = modems.some(
    (device) => device.status === 'active' && smsModemOnline(device.modem, now)
  )

  const status = await getSmsSendingStatus(orgId, {
    settings: org?.settings ?? null,
    providers,
    modems,
    simOnline,
  }).catch(() => null)
  if (!status) return null

  if (status.route === 'sim' && status.canSend) {
    if (!status.simOffline) {
      if (refused === 0) return null
      return (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
          The mobile network has been refusing SMS from the SIM, so messages are waiting ({refused}).
          The SIM tries again by itself, and sending again will not speed it up. If it lasts
          for hours, ask the operator (Ncell 9005) to lift the SMS block.{' '}
          <Link href={SETTINGS_HREF} className="underline underline-offset-4">
            Check the SIM
          </Link>
          .
        </p>
      )
    }
    return (
      <p className="text-sm text-muted-foreground">
        {status.simOfflineSince
          ? `SIM offline since ${formatTime(status.simOfflineSince, org?.timezone ?? undefined)}.`
          : 'The SIM has not come online yet.'}{' '}
        Messages wait and send when it is back.{' '}
        <Link href={SETTINGS_HREF} className="underline underline-offset-4">
          Check the SIM
        </Link>
        .
      </p>
    )
  }

  if (status.canSend) return null

  return (
    <div className="rounded-lg border border-dashed p-4 text-sm">
      <p className="font-medium">
        {status.route === 'sim'
          ? 'SMS goes through the SIM, but no SIM modem is set up'
          : 'SMS goes through a gateway, but none is connected'}
      </p>
      <p className="mt-1 text-muted-foreground">
        {idle}{' '}
        <Link href={SETTINGS_HREF} className="underline underline-offset-4">
          {status.route === 'sim' ? 'Set one up' : 'Connect one'}
        </Link>
        .
      </p>
    </div>
  )
}

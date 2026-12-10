'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { requirePermission } from '@/lib/auth'
import {
  clearNotificationCredential,
  deleteNotificationProvider,
  deleteNotificationTemplate,
  enqueueNotification,
  insertNotificationProvider,
  listNotificationProviders,
  readGatewayBalance,
  requestGatewayBalance,
  setNotificationCredential,
  updateNotificationProvider,
  previewSendNow,
  sendNotificationNow,
  updateNotificationRule,
  upsertNotificationTemplate,
} from '@/lib/db/notifications'
import type { GatewayBalance, SendNowPreview, SendNowResult } from '@/lib/db/notifications'
import { sendAnnouncementTest } from '@/lib/db/announcements'
import {
  listSmsModemDevices,
  queueDeviceCommand,
  readDeviceCommand,
  updateSmsModemSettings,
} from '@/lib/db/sms-modem'
import type { DeviceCommandView } from '@/lib/notifications/sms-modem'
import { setOrgSetting } from '@/lib/db/orgs'
import { rpcErrorMessage } from '@/lib/rpc-error'
import type { Json } from '@/lib/types/database'
import {
  notificationProviderFormSchema,
  notificationRuleEnabledSchema,
  notificationRuleFieldsSchema,
  notificationTemplateFormSchema,
  notificationTestSendSchema,
  sendNowEventSchema,
  sendNowSchema,
  sendNowTestSchema,
  providerActiveSchema,
  smsModemCommandSchema,
  smsModemEnabledSchema,
  smsModemSettingsSchema,
  smsRetryPolicySchema,
  smsRouteSchema,
  type NotificationProviderInput,
} from '@/lib/validation/notifications'

/** What a typed (non-form) settings action hands back to an auto-saving control. */
export type ToggleResult = { error?: string; success?: string }

export type NotificationSettingsState = {
  error?: string
  success?: string
  fieldErrors?: Record<string, string[] | undefined>
}

type DbError = { code?: string; message?: string }

function dbErrorMessage(error: unknown) {
  const { code, message } = (error ?? {}) as DbError
  if (code === '23505') {
    return 'There is already a gateway for that channel. Edit it instead of adding a second one.'
  }
  if (code === '23514') {
    return 'The gateway address must be an https:// address.'
  }
  if (code === '42501') return 'Only an owner can change this.'
  if (message) return message
  return 'Something went wrong. Try again.'
}

const FIELD_LABELS: Record<string, string> = {
  provider: 'Gateway',
  senderId: 'Sender ID',
  endpointUrl: 'Address',
  apiToken: 'API token',
  configJson: 'Request',
  campaign: 'Campaign ID',
  routeid: 'Route ID',
  senderNtc: 'NTC sender ID',
  senderNcell: 'Ncell sender ID',
}

/** One line naming what is wrong, for the banner above the form. */
function summarise(fieldErrors: Record<string, string[] | undefined>) {
  const lines = Object.entries(fieldErrors)
    .filter(([, messages]) => messages?.length)
    .map(([field, messages]) => `${FIELD_LABELS[field] ?? field}: ${messages?.[0]}`)

  if (lines.length === 0) return 'That did not save. Check the form and try again.'
  return lines.join(' · ')
}

function providerFormValues(formData: FormData) {
  return {
    providerId: formData.get('providerId'),
    channel: formData.get('channel'),
    provider: formData.get('provider'),
    senderId: formData.get('senderId'),
    endpointUrl: formData.get('endpointUrl'),
    apiToken: formData.get('apiToken'),
    isActive: formData.get('isActive') === 'on',
    configJson: formData.get('configJson'),
    campaign: formData.get('campaign'),
    routeid: formData.get('routeid'),
    senderNtc: formData.get('senderNtc'),
    senderNcell: formData.get('senderNcell'),
  }
}

/**
 * What ends up in `notification_providers.config`. A custom gateway describes
 * its whole request there; SMSPasal only carries the two account ids, and a
 * blank one is dropped rather than stored as an empty string -- the request
 * builder omits the parameter entirely when the key is absent, which is what
 * makes the gateway fall back to the account default.
 */
function providerConfig(input: NotificationProviderInput): Json {
  const base =
    input.configJson && input.provider === 'custom_http'
      ? (JSON.parse(input.configJson) as Record<string, unknown>)
      : {}

  if (input.provider !== 'smspasal_sms') return base as Json

  return {
    ...base,
    ...(input.campaign ? { campaign: input.campaign } : {}),
    ...(input.routeid ? { routeid: input.routeid } : {}),
    ...(input.senderNtc ? { sender_ntc: input.senderNtc } : {}),
    ...(input.senderNcell ? { sender_ncell: input.senderNcell } : {}),
  } as Json
}

/**
 * One form for connecting a gateway and for editing one. The token is
 * write-only: a blank field means "leave whatever is stored alone", because
 * there is no way to read a token back to prefill it and a placeholder would
 * only invite someone to save the placeholder.
 */
export async function saveNotificationProvider(
  _prevState: NotificationSettingsState,
  formData: FormData
): Promise<NotificationSettingsState> {
  const staff = await requirePermission('settings.notifications')

  const parsed = notificationProviderFormSchema.safeParse(providerFormValues(formData))
  if (!parsed.success) {
    const fieldErrors = z.flattenError(parsed.error).fieldErrors
    // A summary as well as the per-field text. Some of these fields are only on
    // screen for some gateways, and a complaint about an input the owner cannot
    // see reads as a button that does nothing.
    return { error: summarise(fieldErrors), fieldErrors }
  }

  const input = parsed.data
  // Already proved to be a JSON object by the schema; the generated column
  // type is Json, so it is cast rather than re-validated here.
  const config = providerConfig(input)

  try {
    let providerId = input.providerId || null

    if (providerId) {
      await updateNotificationProvider(providerId, {
        provider: input.provider,
        sender_id: input.senderId,
        endpoint_url: input.endpointUrl,
        config,
        is_active: input.isActive,
      })
    } else {
      const row = await insertNotificationProvider({
        org_id: staff.orgId,
        channel: input.channel,
        provider: input.provider,
        sender_id: input.senderId,
        endpoint_url: input.endpointUrl,
        config,
        is_active: input.isActive,
        created_by: staff.staffId,
      })
      providerId = row.id
    }

    if (input.apiToken) {
      await setNotificationCredential(providerId, input.apiToken)
    }
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/settings/notifications')
  revalidatePath('/notifications')
  return { success: 'Gateway saved.' }
}

/** The "Active" switch on a gateway. Credentials keep their own Save. */
export async function setProviderActive(
  providerId: string,
  active: boolean
): Promise<ToggleResult> {
  await requirePermission('settings.notifications')

  const parsed = providerActiveSchema.safeParse({ providerId, active })
  if (!parsed.success) return { error: 'That gateway does not exist.' }

  try {
    await updateNotificationProvider(parsed.data.providerId, { is_active: parsed.data.active })
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/settings/notifications')
  revalidatePath('/notifications')
  revalidatePath('/announcements')
  return { success: parsed.data.active ? 'Sending on this gateway.' : 'Paused.' }
}

export async function removeNotificationProvider(
  _prevState: NotificationSettingsState,
  formData: FormData
): Promise<NotificationSettingsState> {
  await requirePermission('settings.notifications')

  const parsed = z.object({ providerId: z.uuid() }).safeParse({
    providerId: formData.get('providerId'),
  })
  if (!parsed.success) return { error: 'That gateway does not exist.' }

  try {
    // The token goes with it -- an after-delete trigger drops the vault secret,
    // so removing a gateway does not leave a live credential behind.
    await deleteNotificationProvider(parsed.data.providerId)
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/settings/notifications')
  return { success: 'Gateway removed.' }
}

export async function forgetNotificationToken(
  _prevState: NotificationSettingsState,
  formData: FormData
): Promise<NotificationSettingsState> {
  await requirePermission('settings.notifications')

  const parsed = z.object({ providerId: z.uuid() }).safeParse({
    providerId: formData.get('providerId'),
  })
  if (!parsed.success) return { error: 'That gateway does not exist.' }

  try {
    await clearNotificationCredential(parsed.data.providerId)
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/settings/notifications')
  return { success: 'Token cleared. Nothing will be sent on that channel until a new one is set.' }
}

/** The on/off switch on one automatic message. */
export async function setNotificationRuleEnabled(
  ruleId: string,
  enabled: boolean
): Promise<ToggleResult> {
  await requirePermission('settings.notifications')

  const parsed = notificationRuleEnabledSchema.safeParse({ ruleId, enabled })
  if (!parsed.success) return { error: 'That message does not exist.' }

  try {
    await updateNotificationRule(parsed.data.ruleId, { enabled: parsed.data.enabled })
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/settings/notifications')
  return { success: parsed.data.enabled ? 'Turned on.' : 'Turned off.' }
}

/**
 * One rule's timing, saved as the owner leaves a field. Only the fields given
 * are written, so saving the time never touches the amount.
 */
export async function saveNotificationRuleFields(input: {
  ruleId: string
  sendAtLocal?: string
  minAmount?: number
  repeatAfterDays?: number
}): Promise<ToggleResult> {
  await requirePermission('settings.notifications')

  const parsed = notificationRuleFieldsSchema.safeParse(input)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'That did not save.' }
  }

  const { ruleId, sendAtLocal, minAmount, repeatAfterDays } = parsed.data
  try {
    await updateNotificationRule(ruleId, {
      ...(sendAtLocal !== undefined ? { send_at_local: sendAtLocal } : {}),
      // Money is integer paisa everywhere below the render boundary.
      ...(minAmount !== undefined ? { min_amount_paisa: Math.round(minAmount * 100) } : {}),
      ...(repeatAfterDays !== undefined ? { repeat_after_days: repeatAfterDays } : {}),
    })
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/settings/notifications')
  return { success: 'Saved.' }
}

export async function saveNotificationTemplate(
  _prevState: NotificationSettingsState,
  formData: FormData
): Promise<NotificationSettingsState> {
  const staff = await requirePermission('settings.notifications')

  const parsed = notificationTemplateFormSchema.safeParse({
    event: formData.get('event'),
    channel: formData.get('channel'),
    locale: formData.get('locale'),
    subject: formData.get('subject'),
    body: formData.get('body'),
  })
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  try {
    await upsertNotificationTemplate({
      org_id: staff.orgId,
      event: parsed.data.event,
      channel: parsed.data.channel,
      locale: parsed.data.locale,
      subject: parsed.data.subject,
      body: parsed.data.body,
      is_active: true,
      updated_by: staff.staffId,
    })
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/settings/notifications')
  return { success: 'Wording saved. It applies to messages queued from now on.' }
}

/** Drop the gym's own wording so the built-in text takes over again. */
export async function resetNotificationTemplate(
  _prevState: NotificationSettingsState,
  formData: FormData
): Promise<NotificationSettingsState> {
  await requirePermission('settings.notifications')

  const parsed = z.object({ templateId: z.uuid() }).safeParse({
    templateId: formData.get('templateId'),
  })
  if (!parsed.success) return { error: 'There is nothing to reset.' }

  try {
    await deleteNotificationTemplate(parsed.data.templateId)
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/settings/notifications')
  return { success: 'Reset to the standard wording.' }
}

/**
 * Send one real message to one number the owner chooses. This is the only way
 * to find out whether a token, a sender ID and a route actually work -- every
 * gateway accepts a plausible-looking request and only tells you the truth when
 * a handset lights up.
 */
export async function sendTestNotification(
  _prevState: NotificationSettingsState,
  formData: FormData
): Promise<NotificationSettingsState> {
  const staff = await requirePermission('settings.notifications')

  const parsed = notificationTestSendSchema.safeParse({
    channel: formData.get('channel'),
    to: formData.get('to'),
  })
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  const providers = await listNotificationProviders()
  const gateway = providers.find(
    (provider) => provider.channel === parsed.data.channel && provider.is_active
  )
  // The gym's own SIM counts too: with no paid gateway it carries every SMS.
  const sim =
    parsed.data.channel === 'sms' &&
    (await listSmsModemDevices()).some(
      (device) => device.status === 'active' && device.modem?.enabled
    )
  if (!gateway && !sim) {
    return { error: 'There is no gateway on that channel yet, so nothing would go out.' }
  }

  try {
    await enqueueNotification({
      channel: parsed.data.channel,
      event: 'test_message',
      to: parsed.data.to,
      body: `Test message from ${staff.orgName}. If you are reading it, the gateway works.`,
      staffId: staff.staffId,
    })
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/notifications')
  return {
    success:
      'Queued. It goes out within a minute — watch the Notifications log for what the gateway said.',
  }
}

/**
 * The two halves of a balance check. The key is in Vault, so the console cannot
 * call the gateway itself -- the database does, with pg_net, and the answer is
 * collected by a second call a moment later. `start` is idempotent within its
 * throttle window, so a double click costs nothing.
 */
export async function startGatewayBalanceCheck(
  providerId: string
): Promise<{ error?: string }> {
  await requirePermission('settings.notifications')

  const parsed = z.uuid().safeParse(providerId)
  if (!parsed.success) return { error: 'That gateway does not exist.' }

  try {
    await requestGatewayBalance(parsed.data)
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }
  return {}
}

export async function pollGatewayBalance(
  providerId: string
): Promise<GatewayBalance & { error: string | null }> {
  await requirePermission('settings.notifications')

  const parsed = z.uuid().safeParse(providerId)
  if (!parsed.success) {
    return { pending: false, routes: null, error: 'That gateway does not exist.', checked_at: null }
  }

  try {
    return await readGatewayBalance(parsed.data)
  } catch (error) {
    return { pending: false, routes: null, error: dbErrorMessage(error), checked_at: null }
  }
}

// --------------------------------------------------------------------------
// SIM modem (docs/sms-modem.md). Owner only, like the RPCs: a modem reads
// every SMS of the org, so routing is the owner's call (migration 20261206120500).
// --------------------------------------------------------------------------


const MODEM_FIELD_LABELS: Record<string, string> = {
  dailyLimit: 'Daily limit',
  balanceUssd: 'Balance code',
  sendGapSec: 'Gap between SMS',
  networkPauseMin: 'Pause after a network refusal',
}

/** Daily limit, balance code and send pacing. The on/off is its own switch (setSmsModemEnabled). */
export async function saveSmsModemSettings(
  _prevState: NotificationSettingsState,
  formData: FormData
): Promise<NotificationSettingsState> {
  await requirePermission('settings.notifications')

  const parsed = smsModemSettingsSchema.safeParse({
    deviceId: formData.get('deviceId'),
    dailyLimit: formData.get('dailyLimit'),
    balanceUssd: formData.get('balanceUssd'),
    sendGapSec: formData.get('sendGapSec'),
    networkPauseMin: formData.get('networkPauseMin'),
  })
  if (!parsed.success) {
    const fieldErrors = z.flattenError(parsed.error).fieldErrors
    const first = Object.entries(fieldErrors).find(([, messages]) => messages?.length)
    return {
      error: first
        ? `${MODEM_FIELD_LABELS[first[0]] ?? first[0]}: ${first[1]?.[0]}`
        : 'That did not save. Check the form and try again.',
      fieldErrors,
    }
  }

  try {
    await updateSmsModemSettings(parsed.data)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The SIM settings could not be saved.') }
  }

  revalidatePath('/settings/notifications')
  return { success: 'SIM settings saved.' }
}

/** The "SIM enabled" switch: sms_modems.enabled through update_sms_modem_settings. */
export async function setSmsModemEnabled(
  deviceId: string,
  enabled: boolean
): Promise<ToggleResult> {
  await requirePermission('settings.notifications')

  const parsed = smsModemEnabledSchema.safeParse({ deviceId, enabled })
  if (!parsed.success) return { error: 'That device does not exist.' }

  try {
    await updateSmsModemSettings({
      deviceId: parsed.data.deviceId,
      enabled: parsed.data.enabled,
    })
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The SIM could not be switched.') }
  }

  revalidatePath('/settings/notifications')
  revalidatePath('/notifications')
  revalidatePath('/announcements')
  return {
    success: parsed.data.enabled
      ? 'SIM on.'
      : 'SIM off. On the SIM route, SMS now wait until it is back on.',
  }
}

// --------------------------------------------------------------------------
// The SMS route (org settings, owner only via set_org_setting). One route,
// no fallback: the owner picks SIM or gateway, and how long to keep trying.
// --------------------------------------------------------------------------

export async function setSmsRoute(route: string): Promise<ToggleResult> {
  await requirePermission('settings.notifications')

  const parsed = smsRouteSchema.safeParse(route)
  if (!parsed.success) return { error: 'Pick SIM or Gateway.' }

  try {
    await setOrgSetting('sms_route', parsed.data)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The route could not be saved.') }
  }

  revalidatePath('/settings/notifications')
  revalidatePath('/notifications')
  revalidatePath('/announcements')
  return {
    success:
      parsed.data === 'sim'
        ? 'SMS now go through the SIM.'
        : 'SMS now go through the gateway.',
  }
}

export async function saveSmsRetryPolicy(input: {
  retryMax?: number
  giveUpHours?: number
}): Promise<ToggleResult> {
  await requirePermission('settings.notifications')

  const parsed = smsRetryPolicySchema.safeParse(input)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'That did not save.' }
  }

  try {
    if (parsed.data.retryMax !== undefined) {
      await setOrgSetting('sms_retry_max', parsed.data.retryMax)
    }
    if (parsed.data.giveUpHours !== undefined) {
      await setOrgSetting('sms_give_up_hours', parsed.data.giveUpHours)
    }
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The retry settings could not be saved.') }
  }

  revalidatePath('/settings/notifications')
  return { success: 'Retry settings saved.' }
}

/**
 * Queue one command for the modem. The device pulls it on its next heartbeat
 * (every 60 s), so the result is collected by pollDeviceCommand afterwards.
 */
export async function queueSmsModemCommand(
  input: unknown
): Promise<{ command?: DeviceCommandView; error?: string }> {
  await requirePermission('settings.notifications')

  const parsed = smsModemCommandSchema.safeParse(input)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    return { error: issue?.message ?? 'That command is not valid.' }
  }

  const args =
    parsed.data.command === 'test_sms'
      ? { to: parsed.data.to.replace(/[\s-]/g, ''), body: parsed.data.body }
      : {}

  try {
    const command = await queueDeviceCommand(parsed.data.deviceId, parsed.data.command, args)
    return { command }
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The command could not be queued.') }
  }
}

export async function pollDeviceCommand(
  commandId: string
): Promise<{ command: DeviceCommandView | null; error?: string }> {
  await requirePermission('settings.notifications')

  const parsed = z.uuid().safeParse(commandId)
  if (!parsed.success) return { command: null, error: 'That command does not exist.' }

  try {
    return { command: await readDeviceCommand(parsed.data) }
  } catch (error) {
    return { command: null, error: rpcErrorMessage(error, 'Could not read the command.') }
  }
}

// "Send now": the owner follows up by hand instead of waiting for the nightly
// run. Postgres picks the people and renders each message.

export async function loadSendNowPreview(
  event: unknown
): Promise<{ preview?: SendNowPreview; error?: string }> {
  await requirePermission('settings.notifications')
  const parsed = sendNowEventSchema.safeParse(event)
  if (!parsed.success) return { error: 'Unknown message.' }
  try {
    return { preview: await previewSendNow(parsed.data) }
  } catch (error) {
    return { error: rpcErrorMessage(error, 'Could not count who this would reach.') }
  }
}

export async function runSendNow(
  input: unknown
): Promise<{ result?: SendNowResult; error?: string }> {
  await requirePermission('settings.notifications')
  const parsed = sendNowSchema.safeParse(input)
  if (!parsed.success) return { error: 'Unknown message.' }
  try {
    const result = await sendNotificationNow(parsed.data.event, parsed.data.includeRecent)
    revalidatePath('/notifications')
    return { result }
  } catch (error) {
    return { error: rpcErrorMessage(error, 'Nothing was sent. Try again.') }
  }
}

export async function sendNowTest(input: unknown): Promise<{ ok?: true; error?: string }> {
  await requirePermission('settings.notifications')
  const parsed = sendNowTestSchema.safeParse(input)
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? 'Check the number.' }
  }
  try {
    // The sample is already rendered, so the announcement test sends it as is.
    await sendAnnouncementTest({ body: parsed.data.body, to: parsed.data.to })
    return { ok: true }
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The test did not go out.') }
  }
}

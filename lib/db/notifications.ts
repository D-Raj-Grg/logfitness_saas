import { orIlike } from '@/lib/db/like'
import { isRangeNotSatisfiable, lastPageFor } from '@/lib/db/paging'
import { createClient } from '@/lib/supabase/server'
import type { Database } from '@/lib/types/database'

export type NotificationMessageRow = Database['public']['Tables']['notification_messages']['Row']
export type NotificationProviderRow = Database['public']['Tables']['notification_providers']['Row']
export type NotificationRuleRow = Database['public']['Tables']['notification_rules']['Row']
export type NotificationTemplateRow = Database['public']['Tables']['notification_templates']['Row']

export type NotificationChannel = Database['public']['Enums']['notification_channel']
export type NotificationEvent = Database['public']['Enums']['notification_event']
export type NotificationProvider = Database['public']['Enums']['notification_provider']
export type NotificationStatus = Database['public']['Enums']['notification_status']

function unwrap<T>(result: { data: unknown; error: { message: string; code?: string } | null }) {
  if (result.error) throw result.error
  return result.data as T
}

export type NotificationListFilter = {
  /** null = every branch RLS allows, which is what an owner sees by default. */
  branchIds: string[] | null
  status?: NotificationStatus
  event?: NotificationEvent
  channel?: NotificationChannel
  /**
   * Which route carried it. `gateway` also takes rows from before the SIM
   * route existed: no route recorded, but a gateway provider set.
   */
  via?: 'sim' | 'gateway'
  /** Free text over the recipient address and the message itself. */
  q?: string
  page: number
  pageSize: number
}

export type NotificationListResult = {
  rows: NotificationMessageRow[]
  total: number
  page: number
  pageSize: number
}

/**
 * The delivery log, newest first. RLS bounds it to the org and, for anyone who
 * is not an owner or a manager, to their own branches; `branchIds` is the
 * branch switcher's filter on top of that.
 */
export async function listNotifications(
  filter: NotificationListFilter
): Promise<NotificationListResult> {
  const supabase = await createClient()

  const query = (page: number) => {
    let request = supabase
      .from('notification_messages')
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false })
      // A sweep writes every row of a batch in one transaction, so created_at
      // repeats. Without a unique final sort key a row can land on two pages
      // while another lands on none.
      .order('id', { ascending: false })

    if (filter.branchIds) {
      // A message raised for the whole org carries no branch; it belongs to
      // everyone who can see the org rather than to nobody.
      request = request.or(
        `branch_id.is.null,branch_id.in.(${filter.branchIds.join(',')})`
      )
    }

    if (filter.status) request = request.eq('status', filter.status)
    if (filter.event) request = request.eq('event', filter.event)
    if (filter.channel) request = request.eq('channel', filter.channel)
    if (filter.via === 'sim') request = request.eq('route', 'sim')
    if (filter.via === 'gateway') {
      request = request.or(
        'route.eq.gateway,and(route.is.null,provider.not.is.null,provider.neq.device_sim)'
      )
    }

    const term = filter.q?.trim()
    if (term) {
      const pattern = orIlike(term, 'contains')
      request = request.or(`to_address.ilike.${pattern},body.ilike.${pattern}`)
    }

    const from = (page - 1) * filter.pageSize
    return request.range(from, from + filter.pageSize - 1)
  }

  let page = filter.page
  let result = await query(page)

  // Past the end (a stale bookmark, rows deleted): show the last real page.
  if (page > 1 && (isRangeNotSatisfiable(result.error) || result.data?.length === 0)) {
    const start = await query(1)
    page = lastPageFor(start.count ?? 0, filter.pageSize)
    result = page === 1 ? start : await query(page)
  }

  if (result.error) throw result.error

  return {
    rows: result.data ?? [],
    total: result.count ?? 0,
    page,
    pageSize: filter.pageSize,
  }
}

/**
 * How many messages are sitting in each state, for the log's summary strip.
 *
 * One `head: true` count per state rather than selecting every row and counting
 * in TypeScript: a chain sending thirty thousand messages a month would have
 * pulled all of them across the wire to produce four integers, and any
 * `db-max-rows` cap would have silently made the numbers wrong rather than slow.
 */
export async function notificationStatusCounts(
  branchIds: string[] | null,
  statuses: readonly NotificationStatus[]
) {
  const supabase = await createClient()

  const results = await Promise.all(
    statuses.map(async (status) => {
      let request = supabase
        .from('notification_messages')
        .select('id', { count: 'exact', head: true })
        .eq('status', status)

      if (branchIds) {
        request = request.or(`branch_id.is.null,branch_id.in.(${branchIds.join(',')})`)
      }

      const { count, error } = await request
      if (error) throw error
      return [status, count ?? 0] as const
    })
  )

  return Object.fromEntries(results) as Partial<Record<NotificationStatus, number>>
}

/** What the modem or server wrote when the network refused a try. */
const REFUSAL = /SIM paused|network out of order/i
const REFUSAL_FILTER = 'last_error.ilike."*SIM paused*",last_error.ilike."*Network out of order*"'

/**
 * The SIM's queue as it stands: each due SMS's place in line (the modem takes
 * the oldest first), and whether the network is refusing right now -- a queued
 * row was refused more recently than anything got through.
 */
export async function getSmsQueue(waitingPins: PinMessageWaiting[]) {
  const supabase = await createClient()
  // A minute ahead: a message the SIM handed back untried returns that soon.
  const soon = new Date(Date.now() + 60_000).toISOString()
  const [due, refused, sent, claimed] = await Promise.all([
    supabase
      .from('notification_messages')
      .select('id, created_at, priority_at')
      .eq('status', 'queued')
      .eq('channel', 'sms')
      .lte('next_attempt_at', soon)
      .order('priority_at', { ascending: false, nullsFirst: false })
      .order('created_at')
      .order('id')
      .limit(1000),
    supabase
      .from('notification_messages')
      // updated_at is when the refusal was reported; a queued row's sent_at
      // is when it was claimed, which is before the batch's successes.
      .select('updated_at')
      .eq('status', 'queued')
      .eq('channel', 'sms')
      .not('sent_at', 'is', null)
      .or(REFUSAL_FILTER)
      .order('updated_at', { ascending: false })
      .limit(1),
    supabase
      .from('notification_messages')
      .select('sent_at')
      .eq('status', 'sent')
      .eq('route', 'sim')
      .not('sent_at', 'is', null)
      .order('sent_at', { ascending: false })
      .limit(1),
    // Claimed by the SIM and not reported yet: these still go first.
    supabase
      .from('notification_messages')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'sending')
      .eq('channel', 'sms')
      .eq('route', 'sim'),
  ])
  if (due.error) throw due.error
  if (refused.error) throw refused.error
  if (sent.error) throw sent.error
  if (claimed.error) throw claimed.error
  const ahead =
    (claimed.count ?? 0) +
    waitingPins.filter((row) => row.status === 'sending' && row.route === 'sim').length

  // PIN texts are hidden from the table reads above, but they are in the line.
  const pins = waitingPins.filter((row) => row.status === 'queued' && row.channel === 'sms')
  const line = [...(due.data ?? []), ...pins.filter((row) => new Date(row.next_attempt_at).getTime() <= new Date(soon).getTime())].sort(
    // The modem's own order: moved-up first, then oldest.
    (a, b) =>
      (b.priority_at ?? '').localeCompare(a.priority_at ?? '') ||
      a.created_at.localeCompare(b.created_at) ||
      a.id.localeCompare(b.id)
  )

  const time = (value: string | null | undefined) => (value ? new Date(value).getTime() : 0)
  const refusedAt = Math.max(
    time(refused.data?.[0]?.updated_at),
    ...pins
      .filter((row) => row.last_error && REFUSAL.test(row.last_error))
      // No updated_at here: handed back means "due a minute after the report".
      .map((row) => Math.max(time(row.sent_at), time(row.next_attempt_at) - 60_000))
  )

  return {
    positions: Object.fromEntries(line.map((row, index) => [row.id, ahead + index + 1])),
    waiting: ahead + line.length,
    refusing: refusedAt > time(sent.data?.[0]?.sent_at),
  }
}

// --------------------------------------------------------------------------
// gateways
// --------------------------------------------------------------------------

export async function listNotificationProviders() {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('notification_providers')
    .select('*')
    .order('channel', { ascending: true })
    .order('id', { ascending: true })

  if (error) throw error
  return data ?? []
}

/**
 * Whether a gateway holds a token. Deliberately a boolean and not the token:
 * `notification_credential` is callable by no client role at all, so there is
 * no path from the console to the secret itself.
 */
export async function notificationHasCredential(providerId: string) {
  const supabase = await createClient()
  return unwrap<boolean>(
    await supabase.rpc('notification_has_credential', { p_provider_id: providerId })
  )
}

export async function insertNotificationProvider(
  values: Database['public']['Tables']['notification_providers']['Insert']
) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('notification_providers')
    .insert(values)
    .select('id')
    .single()

  if (error) throw error
  return data
}

export async function updateNotificationProvider(
  providerId: string,
  values: Database['public']['Tables']['notification_providers']['Update']
) {
  const supabase = await createClient()

  const { error } = await supabase
    .from('notification_providers')
    .update(values)
    .eq('id', providerId)

  if (error) throw error
}

export async function deleteNotificationProvider(providerId: string) {
  const supabase = await createClient()

  const { error } = await supabase
    .from('notification_providers')
    .delete()
    .eq('id', providerId)

  if (error) throw error
}

export async function setNotificationCredential(providerId: string, token: string) {
  const supabase = await createClient()
  const { error } = await supabase.rpc('set_notification_credential', {
    p_provider_id: providerId,
    p_secret: token,
  })
  if (error) throw error
}

export async function clearNotificationCredential(providerId: string) {
  const supabase = await createClient()
  const { error } = await supabase.rpc('clear_notification_credential', {
    p_provider_id: providerId,
  })
  if (error) throw error
}

/**
 * One route's remaining credits, exactly as the gateway names them. SMSPasal
 * documents these as strings and answers with numbers, so both are accepted
 * rather than trusting either.
 */
export type GatewayBalanceRoute = {
  ROUTE_ID: string | number
  ROUTE: string
  BALANCE: string | number
}

export type GatewayBalance = {
  pending: boolean
  routes: GatewayBalanceRoute[] | null
  error: string | null
  checked_at: string | null
}

/**
 * Ask the gateway how many credits are left. The answer does not come back
 * here: the API key lives in Vault, so the request is made by the database with
 * pg_net and `readGatewayBalance` collects the reply a moment later.
 */
export async function requestGatewayBalance(providerId: string) {
  const supabase = await createClient()
  const { error } = await supabase.rpc('request_notification_gateway_balance', {
    p_provider_id: providerId,
  })
  if (error) throw error
}

export async function readGatewayBalance(providerId: string) {
  const supabase = await createClient()
  const value = unwrap<unknown>(
    await supabase.rpc('read_notification_gateway_balance', { p_provider_id: providerId })
  )
  return value as GatewayBalance
}

// --------------------------------------------------------------------------
// rules
// --------------------------------------------------------------------------

export async function listNotificationRules() {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('notification_rules')
    .select('*')
    .order('event', { ascending: true })
    .order('offset_days', { ascending: false })
    .order('id', { ascending: true })

  if (error) throw error
  return data ?? []
}

export async function updateNotificationRule(
  ruleId: string,
  values: Database['public']['Tables']['notification_rules']['Update']
) {
  const supabase = await createClient()

  const { error } = await supabase.from('notification_rules').update(values).eq('id', ruleId)
  if (error) throw error
}

// --------------------------------------------------------------------------
// templates
// --------------------------------------------------------------------------

export async function listNotificationTemplates() {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('notification_templates')
    .select('*')
    .order('event', { ascending: true })
    .order('channel', { ascending: true })
    .order('locale', { ascending: true })

  if (error) throw error
  return data ?? []
}

/**
 * What a message would actually say: the org's own wording when it has edited
 * one, and the built-in otherwise. Reading it through the database rather than
 * duplicating the defaults in TypeScript is what keeps the preview honest.
 *
 * This is the console's half of a deliberate split. The nightly sweeps use
 * `resolve_notification_template`, which is SECURITY DEFINER and callable by no
 * client role, because cron holds no claims and must resolve wording for every
 * org. This one is SECURITY INVOKER, so it returns the caller's own gym's row
 * through RLS and nothing at all for anybody else's.
 */
export async function previewNotificationTemplate(
  orgId: string,
  event: NotificationEvent,
  channel: NotificationChannel,
  locale: string
) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('notification_template_preview', {
    p_org_id: orgId,
    p_event: event,
    p_channel: channel,
    p_locale: locale,
  })

  if (error) throw error
  return (data ?? [])[0] ?? null
}

export async function upsertNotificationTemplate(
  values: Database['public']['Tables']['notification_templates']['Insert']
) {
  const supabase = await createClient()

  const { error } = await supabase
    .from('notification_templates')
    .upsert(values, { onConflict: 'org_id,event,channel,locale' })

  if (error) throw error
}

/** Drop an org's wording so the built-in takes over again. */
export async function deleteNotificationTemplate(templateId: string) {
  const supabase = await createClient()

  const { error } = await supabase.from('notification_templates').delete().eq('id', templateId)
  if (error) throw error
}

// --------------------------------------------------------------------------
// one message
// --------------------------------------------------------------------------

export async function enqueueNotification(args: {
  channel: NotificationChannel
  event: NotificationEvent
  to: string
  body: string
  subject?: string | null
  memberId?: string | null
  staffId?: string | null
  branchId?: string | null
  dedupeKey?: string | null
}) {
  const supabase = await createClient()

  return unwrap<string>(
    await supabase.rpc('enqueue_notification', {
      p_channel: args.channel,
      p_event: args.event,
      p_to: args.to,
      p_body: args.body,
      p_subject: args.subject ?? undefined,
      p_member_id: args.memberId ?? undefined,
      p_staff_id: args.staffId ?? undefined,
      p_branch_id: args.branchId ?? undefined,
      p_dedupe_key: args.dedupeKey ?? undefined,
    })
  )
}

export async function retryNotification(notificationId: string) {
  const supabase = await createClient()
  const { error } = await supabase.rpc('retry_notification', { p_id: notificationId })
  if (error) throw error
}

/** Moves a waiting message to the front of the SIM's queue. */
export async function prioritiseNotification(notificationId: string) {
  const supabase = await createClient()
  const { error } = await supabase.rpc('prioritise_notification', { p_id: notificationId })
  if (error) throw error
}

export async function cancelNotification(notificationId: string) {
  const supabase = await createClient()
  const { error } = await supabase.rpc('cancel_notification', { p_id: notificationId })
  if (error) throw error
}

// --------------------------------------------------------------------------
// one member, by hand
// --------------------------------------------------------------------------

export type MemberMessagePreview = {
  to_address: string | null
  subject: string | null
  body: string | null
  opt_out: boolean
  reachable: boolean
  has_gateway: boolean
}

/**
 * What this member would be told, and every reason they would not be. The
 * wording comes back from Postgres rather than being assembled here, so the
 * text the desk reads before pressing Send is the text the sweep would have
 * sent at 02:30.
 */
export async function previewMemberNotification(
  memberId: string,
  event: NotificationEvent,
  channel: NotificationChannel = 'sms'
) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('member_notification_preview', {
    p_member_id: memberId,
    p_event: event,
    p_channel: channel,
  })

  if (error) throw error
  return ((data ?? [])[0] ?? null) as MemberMessagePreview | null
}

/** Returns the message id. A blank body means "use the gym's own wording". */
export async function sendMemberNotification(args: {
  memberId: string
  event: NotificationEvent
  channel?: NotificationChannel
  body?: string | null
  subject?: string | null
}) {
  const supabase = await createClient()

  return unwrap<string>(
    await supabase.rpc('send_member_notification', {
      p_member_id: args.memberId,
      p_event: args.event,
      p_channel: args.channel ?? 'sms',
      p_body: args.body ?? undefined,
      p_subject: args.subject ?? undefined,
    })
  )
}

/**
 * Everything this member has ever been told, newest first, for the profile's
 * own log. `notification_messages_member_idx` covers the order; RLS bounds it
 * to the org and the reader's branches exactly as /notifications is bounded.
 */
export async function listNotificationsForMember(memberId: string, limit = 25) {
  const supabase = await createClient()

  const { data, error } = await supabase
    .from('notification_messages')
    .select('*')
    .eq('member_id', memberId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit)

  if (error) throw error
  return data ?? []
}

// --------------------------------------------------------------------------
// one visitor, by hand
// --------------------------------------------------------------------------

/**
 * The member preview's twin, minus `opt_out`: a walk-in has no standing
 * instruction to honour, because they have no history with the gym yet. The
 * desk takes them out of the follow-up sweep by marking them "not joining".
 */
export type VisitorMessagePreview = {
  to_address: string | null
  subject: string | null
  body: string | null
  reachable: boolean
  has_gateway: boolean
}

export async function previewVisitorNotification(
  visitorId: string,
  event: NotificationEvent,
  channel: NotificationChannel = 'sms'
) {
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('visitor_notification_preview', {
    p_visitor_id: visitorId,
    p_event: event,
    p_channel: channel,
  })

  if (error) throw error
  return ((data ?? [])[0] ?? null) as VisitorMessagePreview | null
}

/** Returns the message id. A blank body means "use the gym's own wording". */
export async function sendVisitorNotification(args: {
  visitorId: string
  event: NotificationEvent
  channel?: NotificationChannel
  body?: string | null
  subject?: string | null
}) {
  const supabase = await createClient()

  return unwrap<string>(
    await supabase.rpc('send_visitor_notification', {
      p_visitor_id: args.visitorId,
      p_event: args.event,
      p_channel: args.channel ?? 'sms',
      p_body: args.body ?? undefined,
      p_subject: args.subject ?? undefined,
    })
  )
}

import type { SendNowEvent } from '@/lib/notifications/send-now'
export type { SendNowEvent }

export type SendNowPreview = {
  total: number
  /** Got the same message in the last 3 days. */
  recent: number
  noNumber: number
  canSend: boolean
  sampleName: string | null
  sampleBody: string | null
}

export type SendNowResult = { queued: number; noNumber: number; skippedRecent: number }

/** Who "Send now" would reach, and one message worded exactly as it goes out. */
export async function previewSendNow(event: SendNowEvent): Promise<SendNowPreview> {
  const supabase = await createClient()
  const raw = unwrap<Record<string, unknown>>(
    await supabase.rpc('send_now_preview', { p_event: event })
  )
  return {
    total: Number(raw.total ?? 0),
    recent: Number(raw.recent ?? 0),
    noNumber: Number(raw.no_number ?? 0),
    canSend: Boolean(raw.can_send),
    sampleName: (raw.sample_name as string | null) ?? null,
    sampleBody: (raw.sample_body as string | null) ?? null,
  }
}

export async function sendNotificationNow(
  event: SendNowEvent,
  includeRecent: boolean
): Promise<SendNowResult> {
  const supabase = await createClient()
  const raw = unwrap<Record<string, unknown>>(
    await supabase.rpc('send_notification_now', {
      p_event: event,
      p_include_recent: includeRecent,
    })
  )
  return {
    queued: Number(raw.queued ?? 0),
    noNumber: Number(raw.no_number ?? 0),
    skippedRecent: Number(raw.skipped_recent ?? 0),
  }
}

// --------------------------------------------------------------------------
// SMS route (org setting `sms_route`): one route per org, no fallback.
// --------------------------------------------------------------------------

export type SmsRoute = 'sim' | 'gateway'

export type SmsSendingStatus = {
  /** The effective route: the owner's setting, or the database's default. */
  route: SmsRoute
  /** Whether an SMS queued now has something to go out on. */
  canSend: boolean
  /** The SIM route: is a modem enabled on an active device? */
  simConfigured: boolean
  /** The SIM route: a modem is set up but none is online (including never seen). */
  simOffline: boolean
  /** The SIM route: when the online modem was last heard from, if none is online. */
  simOfflineSince: string | null
}

/**
 * The generated types may not carry `sms_route` yet (it ships with the
 * single-route migration), so the call goes through an untyped view of rpc.
 */
type UntypedRpc = (
  fn: string,
  args: Record<string, unknown>
) => PromiseLike<{ data: unknown; error: { message: string; code?: string } | null }>

/** The org's route; the SIM when the database will not say. */
export async function getSmsRoute(orgId: string): Promise<SmsRoute> {
  const supabase = await createClient()
  const rpc = supabase.rpc.bind(supabase) as unknown as UntypedRpc
  const { data } = await rpc('sms_route', { p_org_id: orgId })
  return data === 'gateway' ? 'gateway' : 'sim'
}

/**
 * Which route SMS takes for this org and whether it can send at all. Asks the
 * database (`sms_route`, `org_can_send`) and, if either RPC is not callable by
 * this role, works the same answer out from the rows the owner can read --
 * the banner is a hint, and it must never take the page down.
 */
export async function getSmsSendingStatus(
  orgId: string,
  input: {
    settings: unknown
    providers: NotificationProviderRow[]
    modems: {
      status: 'active' | 'disabled'
      modem: { enabled: boolean; last_seen_at: string | null } | null
    }[]
    simOnline: boolean
  }
): Promise<SmsSendingStatus> {
  const supabase = await createClient()
  const rpc = supabase.rpc.bind(supabase) as unknown as UntypedRpc

  const simConfigured = input.modems.some(
    (device) => device.status === 'active' && device.modem?.enabled
  )

  const [routeResult, canSendResult] = await Promise.all([
    rpc('sms_route', { p_org_id: orgId }),
    rpc('org_can_send', { p_org_id: orgId, p_channel: 'sms' }),
  ])

  let route: SmsRoute
  if (!routeResult.error && (routeResult.data === 'sim' || routeResult.data === 'gateway')) {
    route = routeResult.data
  } else {
    const bag = input.settings
    const stored =
      typeof bag === 'object' && bag !== null && !Array.isArray(bag)
        ? (bag as Record<string, unknown>).sms_route
        : undefined
    route = stored === 'sim' || stored === 'gateway' ? stored : simConfigured ? 'sim' : 'gateway'
  }

  let canSend: boolean
  if (!canSendResult.error && typeof canSendResult.data === 'boolean') {
    canSend = canSendResult.data
  } else {
    canSend =
      route === 'sim'
        ? simConfigured
        : input.providers.some((provider) => provider.channel === 'sms' && provider.is_active)
  }

  // A gateway with no token sends nothing either, whatever is_active says.
  if (canSend && route === 'gateway') {
    const active = input.providers.find(
      (provider) => provider.channel === 'sms' && provider.is_active
    )
    canSend = active ? await notificationHasCredential(active.id).catch(() => true) : false
  }

  const lastSeen = input.modems
    .filter((device) => device.status === 'active' && device.modem?.enabled)
    .map((device) => device.modem?.last_seen_at ?? null)
    .filter((value): value is string => value !== null)
    .sort()
    .at(-1)

  return {
    route,
    canSend,
    simConfigured,
    simOffline: route === 'sim' && simConfigured && !input.simOnline,
    simOfflineSince:
      route === 'sim' && simConfigured && !input.simOnline ? (lastSeen ?? null) : null,
  }
}

// --------------------------------------------------------------------------
// PIN messages still waiting (body masked by the database)
// --------------------------------------------------------------------------

export type PinMessageWaiting = {
  id: string
  created_at: string
  member_id: string | null
  branch_id: string | null
  channel: string
  event: string
  to_address: string
  status: string
  route: string | null
  created_by: string | null
  attempts: number
  last_error: string | null
  body: string
  next_attempt_at: string
  scheduled_for: string
  sent_at: string | null
  retry_window_started_at: string
  priority_at: string | null
}

/** Queued / sending app invites and Forgot PIN texts, PIN masked. */
export async function listPinMessagesWaiting(branchIds: string[] | null) {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('pin_messages_waiting', {
    p_branch_ids: branchIds ?? undefined,
  })
  if (error) throw error
  return (data ?? []) as PinMessageWaiting[]
}

/**
 * A waiting PIN message as a log row, so it sits in the same table as every
 * other message. Fields the RPC does not return are empty: the row is not
 * final yet, so it has no provider answer or delivery report.
 */
export function pinWaitingAsRow(r: PinMessageWaiting, orgId: string): NotificationMessageRow {
  return {
    announcement_id: null,
    attempts: r.attempts,
    body: r.body,
    branch_id: r.branch_id,
    channel: r.channel as NotificationMessageRow['channel'],
    created_at: r.created_at,
    created_by: r.created_by,
    dedupe_key: '',
    delivered_at: null,
    delivery_status: null,
    device_id: null,
    event: r.event as NotificationMessageRow['event'],
    id: r.id,
    last_error: r.last_error,
    member_id: r.member_id,
    next_attempt_at: r.next_attempt_at,
    priority_at: r.priority_at,
    org_id: orgId,
    provider: null,
    provider_message_id: null,
    provider_status: null,
    request_id: null,
    retry_window_started_at: r.retry_window_started_at,
    route: r.route,
    scheduled_for: r.scheduled_for,
    sent_at: r.sent_at,
    sim_attempts: 0,
    sim_refs: null,
    status: r.status as NotificationMessageRow['status'],
    subject: null,
    to_address: r.to_address,
    updated_at: r.created_at,
  } as NotificationMessageRow
}

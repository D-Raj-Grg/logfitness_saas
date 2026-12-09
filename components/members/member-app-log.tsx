import { formatDateTime } from '@/lib/format'
import type { Database } from '@/lib/types/database'

type Message = Database['public']['Tables']['notification_messages']['Row']

const INVITE_EVENTS = new Set(['app_invite', 'app_invite_ios', 'app_invite_android'])

const FORMAT_LABEL: Record<string, string> = {
  app_invite: 'download page',
  app_invite_ios: 'iPhone link',
  app_invite_android: 'Android link',
}

function inviteOutcome(m: Message): { text: string; tone: 'ok' | 'warn' | 'bad' | 'idle' } {
  if (m.status === 'failed') return { text: m.last_error ? `Failed: ${m.last_error}` : 'Failed', tone: 'bad' }
  if (m.status === 'skipped' || m.status === 'cancelled') return { text: 'Not sent', tone: 'bad' }
  if (m.status === 'sent') {
    if (m.delivery_status === 'delivered')
      return { text: m.delivered_at ? `Delivered ${formatDateTime(m.delivered_at)}` : 'Delivered', tone: 'ok' }
    if (m.delivery_status === 'failed') return { text: 'Sent, phone did not receive it', tone: 'bad' }
    return { text: m.sent_at ? `Sent ${formatDateTime(m.sent_at)}` : 'Sent', tone: 'ok' }
  }
  return { text: 'Sending...', tone: 'idle' }
}

const TONE = {
  ok: 'text-emerald-700 dark:text-emerald-400',
  warn: 'text-amber-700 dark:text-amber-400',
  bad: 'text-destructive',
  idle: 'text-muted-foreground',
}

/**
 * App activity for one member: each invite and what became of it, and their
 * sign-ins. A queued invite is hidden from staff (it carries the PIN), so an
 * app_invited_at newer than every visible invite reads as "sending".
 */
export function MemberAppLog({
  messages,
  appInvitedAt,
  appInvitedVia,
  appFirstLoginAt,
  appLastLoginAt,
}: {
  messages: Message[]
  appInvitedAt: string | null
  appInvitedVia: string | null
  appFirstLoginAt: string | null
  appLastLoginAt: string | null
}) {
  const invites = messages.filter((m) => INVITE_EVENTS.has(m.event))
  const newestVisible = invites[0]?.created_at ?? null
  const pending =
    appInvitedAt && (!newestVisible || new Date(appInvitedAt).getTime() - new Date(newestVisible).getTime() > 5000)

  type Entry = { at: string; title: string; detail: string; tone: keyof typeof TONE }
  const entries: Entry[] = []
  if (appLastLoginAt && appLastLoginAt !== appFirstLoginAt)
    entries.push({ at: appLastLoginAt, title: 'Last signed in to the app', detail: '', tone: 'ok' })
  if (appFirstLoginAt)
    entries.push({ at: appFirstLoginAt, title: 'First signed in to the app', detail: '', tone: 'ok' })
  if (pending && appInvitedAt)
    entries.push({
      at: appInvitedAt,
      title: `Invite ${appInvitedVia === 'email' ? 'by email' : 'by SMS'}`,
      detail: 'Sending...',
      tone: 'idle',
    })
  for (const m of invites) {
    const o = inviteOutcome(m)
    entries.push({
      at: m.created_at,
      title: `Invite by ${m.channel === 'email' ? 'email' : 'SMS'} (${FORMAT_LABEL[m.event] ?? 'invite'})`,
      detail: o.text,
      tone: o.tone,
    })
  }
  entries.sort((a, b) => b.at.localeCompare(a.at))

  if (entries.length === 0) return null

  return (
    <div className="flex flex-col gap-1.5 py-3">
      <div className="text-xs font-medium text-muted-foreground">App activity</div>
      <ul className="flex flex-col gap-1 text-sm">
        {entries.slice(0, 10).map((e, i) => (
          <li key={i} className="flex flex-wrap items-baseline justify-between gap-x-3">
            <span>
              {e.title}
              {e.detail ? <span className={`ml-2 text-xs ${TONE[e.tone]}`}>{e.detail}</span> : null}
            </span>
            <span className="text-xs tabular-nums text-muted-foreground">{formatDateTime(e.at)}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

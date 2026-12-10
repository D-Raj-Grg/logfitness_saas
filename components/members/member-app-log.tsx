import { formatDateTime } from '@/lib/format'
import { plainSendError } from '@/lib/notifications/plain-error'
import type { Database } from '@/lib/types/database'

type Message = Database['public']['Tables']['notification_messages']['Row']

const INVITE_EVENTS = new Set(['app_invite', 'app_invite_ios', 'app_invite_android'])

const FORMAT_LABEL: Record<string, string> = {
  app_invite: 'download page',
  app_invite_ios: 'iPhone link',
  app_invite_android: 'Android link',
}

function inviteOutcome(m: Message): {
  text: string
  tone: 'ok' | 'warn' | 'bad' | 'idle'
  raw?: string
} {
  if (m.status === 'failed') {
    const why = plainSendError(m.last_error)
    return { text: why ? `Failed. ${why}` : 'Failed', tone: 'bad', raw: m.last_error ?? undefined }
  }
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

type Entry = { at: string; title: string; detail: string; tone: keyof typeof TONE; raw?: string }

function Line({ entry }: { entry: Entry }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-3">
      <span>
        {entry.title}
        {entry.detail ? (
          <span title={entry.raw} className={`ml-2 text-xs ${TONE[entry.tone]}`}>
            {entry.detail}
          </span>
        ) : null}
      </span>
      <span className="text-xs tabular-nums text-muted-foreground">{formatDateTime(entry.at)}</span>
    </li>
  )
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
      raw: o.raw,
    })
  }
  entries.sort((a, b) => b.at.localeCompare(a.at))

  if (entries.length === 0) return null

  const [latest, ...older] = entries

  return (
    <div className="flex flex-col gap-1.5 py-3">
      <div className="text-xs font-medium text-muted-foreground">App activity</div>
      <ul className="text-sm">
        <Line entry={latest} />
      </ul>
      {older.length > 0 ? (
        <details className="text-sm">
          <summary className="w-fit cursor-pointer text-xs text-muted-foreground hover:text-foreground">
            History
          </summary>
          <ul className="mt-1 flex flex-col gap-1">
            {older.slice(0, 9).map((entry, i) => (
              <Line key={i} entry={entry} />
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  )
}

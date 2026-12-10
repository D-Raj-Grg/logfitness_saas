import Link from 'next/link'

import { Pagination } from '@/components/app/pagination'
import { SearchResults, SearchScope } from '@/components/app/url-search'
import { LiveRefresh } from '@/components/notifications/live-refresh'
import { CallsList } from '@/components/phone/calls-list'
import { ConversationList } from '@/components/phone/conversation-list'
import { ConversationSearch } from '@/components/phone/conversation-search'
import { NewMessageDialog } from '@/components/phone/new-message-dialog'
import { PhoneNav } from '@/components/phone/phone-nav'
import { MarkCallsSeen } from '@/components/phone/phone-effects'
import {
  CallForwardingCard,
  DeliveryReportsCard,
  SmsCentreCard,
  OptOutsCard,
} from '@/components/phone/phone-settings'
import { ThreadView } from '@/components/phone/thread-view'
import { Skeleton } from '@/components/ui/skeleton'
import { requirePermission } from '@/lib/auth'
import {
  getPhoneThread,
  listPhoneConversations,
  listSimCalls,
  listSmsOptOuts,
  phoneUnreadCounts,
  type PhoneThread,
} from '@/lib/db/phone'
import { lastSmscTries, listSmsModemDevices } from '@/lib/db/sms-modem'
import { getMyPermissions } from '@/lib/permissions'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { cn } from '@/lib/utils'
import { pageSizeSchema } from '@/lib/validation/pagination'
import { phoneQuerySchema } from '@/lib/validation/phone'

function first(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value
}

const CALLS_PAGE_SIZE = 50

/**
 * The gym SIM as a phone: SMS threads, the call log, and forwarding and
 * opt-outs. Owner and managers (the RPCs refuse anyone else); the settings
 * tab is read-only for a manager. Contract: docs/sms-modem.md § Phone.
 */
export default async function PhonePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  await requirePermission('phone.view')
  const perms = await getMyPermissions()
  const canManageSim = perms.includes('phone.send')
  const canReply = perms.includes('phone.reply')
  const raw = await searchParams

  const query = phoneQuerySchema.parse({
    tab: first(raw.tab),
    q: first(raw.q),
    n: first(raw.n),
    page: first(raw.page),
  })

  const counts = await phoneUnreadCounts().catch(() => ({ sms: 0, calls: 0 }))

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Phone</h1>
          <p className="text-sm text-muted-foreground">
            SMS and calls to the gym SIM. Replies go out from the same number.
          </p>
        </div>
        {query.tab === 'messages' && canReply ? <NewMessageDialog /> : null}
      </div>

      <PhoneNav active={query.tab} counts={{ messages: counts.sms, calls: counts.calls }} />

      {query.tab === 'messages' ? (
        <MessagesTab q={query.q} n={query.n ?? null} canReply={canReply} />
      ) : query.tab === 'calls' ? (
        <CallsTab page={query.page} pageSize={first(raw.pageSize)} unseen={counts.calls} />
      ) : (
        <SettingsTab isOwner={canManageSim} />
      )}
    </div>
  )
}

async function MessagesTab({
  q,
  n,
  canReply,
}: {
  q: string
  n: string | null
  canReply: boolean
}) {
  const [conversations, threadResult] = await Promise.all([
    listPhoneConversations(q),
    n
      ? getPhoneThread(n).then(
          (thread): { thread: PhoneThread; error?: undefined } => ({ thread }),
          (error: unknown) => ({
            thread: null,
            error: rpcErrorMessage(error, 'This conversation could not be opened.'),
          })
        )
      : Promise.resolve(null),
  ])

  const thread = threadResult?.thread ?? null
  const waiting = thread
    ? thread.messages.filter(
        (message) =>
          message.dir === 'out' &&
          (message.status === 'queued' ||
            message.status === 'sending' ||
            (message.status === 'sent' && message.delivery_status === 'pending'))
      ).length
    : 0

  return (
    <div className="grid h-[calc(100svh-15rem)] min-h-[28rem] overflow-hidden rounded-lg border md:grid-cols-[20rem_minmax(0,1fr)]">
      {/* On a phone the list and the thread take turns; the thread's back
          arrow returns to the list. */}
      <aside
        aria-label="Conversations"
        className={cn('flex min-h-0 flex-col border-r', n ? 'hidden md:flex' : 'flex')}
      >
        <SearchScope>
          <div className="border-b p-3">
            <ConversationSearch q={q} />
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <SearchResults className="flex flex-1 flex-col" fallback={<ConversationListSkeleton />}>
              <ConversationList
                conversations={conversations}
                activeMsisdn={thread?.msisdn ?? n}
                search={q}
              />
            </SearchResults>
          </div>
        </SearchScope>
      </aside>

      <section
        aria-label="Conversation"
        className={cn('min-h-0 flex-col', n ? 'flex' : 'hidden md:flex')}
      >
        {thread ? (
          <>
            <ThreadView thread={thread} canReply={canReply} />
            {waiting > 0 ? (
              <div className="border-t px-3 py-1.5">
                <LiveRefresh pending={waiting} />
              </div>
            ) : null}
          </>
        ) : threadResult?.error ? (
          <div className="m-auto flex flex-col items-center gap-2 p-6 text-center">
            <p className="text-sm font-medium">{threadResult.error}</p>
            <Link href="/phone" className="text-sm underline underline-offset-4">
              Back to conversations
            </Link>
          </div>
        ) : (
          <div className="m-auto p-6 text-center">
            <p className="text-sm font-medium">Pick a conversation</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {canReply ? 'Or start one with New message.' : 'Pick one from the list to read it.'}
            </p>
          </div>
        )}
      </section>
    </div>
  )
}

/** Same row shape as ConversationList. */
function ConversationListSkeleton() {
  return (
    <div aria-hidden className="flex flex-col">
      {Array.from({ length: 6 }, (_, index) => (
        <div key={index} className="flex items-start gap-3 border-b px-3 py-3">
          <Skeleton className="size-8 rounded-full" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-3.5 w-2/3" />
            <Skeleton className="h-3 w-full" />
          </div>
        </div>
      ))}
    </div>
  )
}

async function CallsTab({
  page,
  pageSize: rawPageSize,
  unseen,
}: {
  page: number
  pageSize: string | undefined
  unseen: number
}) {
  const pageSize = rawPageSize ? pageSizeSchema.parse(rawPageSize) : CALLS_PAGE_SIZE
  const result = await listSimCalls(page, pageSize)

  return (
    <div className="flex flex-col gap-4">
      <MarkCallsSeen unseen={unseen} />
      <CallsList calls={result.rows} />
      {result.total > 0 ? (
        <Pagination
          basePath="/phone"
          page={result.page}
          pageSize={result.pageSize}
          total={result.total}
          params={{ tab: 'calls', pageSize: rawPageSize }}
        />
      ) : null}
    </div>
  )
}

async function SettingsTab({ isOwner }: { isOwner: boolean }) {
  const [devices, optOuts] = await Promise.all([listSmsModemDevices(), listSmsOptOuts()])
  const smscTries = await lastSmscTries(devices.map((device) => device.id))
  const forwardPending = devices.filter((device) => device.modem?.forward_state === 'pending').length

  return (
    <div className="flex flex-col gap-6">
      {!isOwner ? (
        <p className="text-sm text-muted-foreground">
          These settings are the owner&apos;s. You can see them here but not change them.
        </p>
      ) : null}

      {devices.length === 0 ? (
        <div className="rounded-lg border border-dashed p-10 text-center">
          <p className="font-medium">No SIM modem yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Turn on SIM modem for a door reader in{' '}
            <Link href="/settings/devices" className="underline underline-offset-4">
              Settings → Devices
            </Link>
            . Its SIM then receives SMS and calls for the gym.
          </p>
        </div>
      ) : (
        <>
          {forwardPending > 0 ? <LiveRefresh pending={forwardPending} /> : null}
          <CallForwardingCard devices={devices} isOwner={isOwner} />
          <DeliveryReportsCard devices={devices} isOwner={isOwner} />
          <SmsCentreCard devices={devices} isOwner={isOwner} tries={smscTries} />
        </>
      )}

      <OptOutsCard rows={optOuts} isOwner={isOwner} />
    </div>
  )
}

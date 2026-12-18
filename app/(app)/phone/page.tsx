import Link from 'next/link'
import { Suspense } from 'react'

import { Pagination } from '@/components/app/pagination'
import { SearchResults, SearchScope } from '@/components/app/url-search'
import { LiveRefresh } from '@/components/notifications/live-refresh'
import { CallsList } from '@/components/phone/calls-list'
import { ConversationList } from '@/components/phone/conversation-list'
import { ConversationSearch } from '@/components/phone/conversation-search'
import { NewMessageDialog } from '@/components/phone/new-message-dialog'
import { PhoneNav, PhoneTabPanel, PhoneTabs } from '@/components/phone/phone-nav'
import { PhonePanes } from '@/components/phone/phone-panes'
import { MarkCallsSeen } from '@/components/phone/phone-effects'
import {
  CallForwardingCard,
  DeliveryReportsCard,
  SmsCentreCard,
  OptOutsCard,
} from '@/components/phone/phone-settings'
import {
  CallsSkeleton,
  ConversationListSkeleton,
  MessagesSkeleton,
  SettingsSkeleton,
  ThreadSkeleton,
} from '@/components/phone/phone-skeletons'
import { ThreadView } from '@/components/phone/thread-view'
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
  // The counts start with the permission check rather than after it: the RPC
  // is RLS-bound, and a refused reader is redirected before anything renders.
  const countsPromise = phoneUnreadCounts().catch(() => ({ sms: 0, calls: 0 }))
  const [, perms, raw, counts] = await Promise.all([
    requirePermission('phone.view'),
    getMyPermissions(),
    searchParams,
    countsPromise,
  ])
  const canManageSim = perms.includes('phone.send')
  const canReply = perms.includes('phone.reply')

  const query = phoneQuerySchema.parse({
    tab: first(raw.tab),
    q: first(raw.q),
    n: first(raw.n),
    page: first(raw.page),
  })
  const rawPageSize = first(raw.pageSize)

  return (
    <PhoneTabs active={query.tab}>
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

        <PhoneNav counts={{ messages: counts.sms, calls: counts.calls }} />

        {/* Each tab streams in behind its own skeleton, so a tab switch (and a
            calls page change) paints as soon as the header is ready. */}
        <PhoneTabPanel>
          {query.tab === 'messages' ? (
            <Suspense key="messages" fallback={<MessagesSkeleton thread={Boolean(query.n)} />}>
              <MessagesTab q={query.q} n={query.n ?? null} canReply={canReply} />
            </Suspense>
          ) : query.tab === 'calls' ? (
            <Suspense
              key={`calls:${query.page}:${rawPageSize ?? ''}`}
              fallback={<CallsSkeleton />}
            >
              <CallsTab page={query.page} pageSize={rawPageSize} unseen={counts.calls} />
            </Suspense>
          ) : (
            <Suspense key="settings" fallback={<SettingsSkeleton />}>
              <SettingsTab isOwner={canManageSim} />
            </Suspense>
          )}
        </PhoneTabPanel>
      </div>
    </PhoneTabs>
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
  // Start the thread before waiting on the list, so both queries run side by
  // side. The catch turns a failure into a value (no unhandled rejection while
  // the list is awaited); ThreadPane shows it.
  const threadPromise: Promise<ThreadResult> | null = n
    ? getPhoneThread(n).then(
        (thread) => ({ ok: true as const, thread }),
        (error: unknown) => ({ ok: false as const, error })
      )
    : null
  const conversations = await listPhoneConversations(q)

  return (
    <PhonePanes
      msisdn={n}
      list={
        <SearchScope>
          <div className="border-b p-3">
            <ConversationSearch q={q} />
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
            <SearchResults className="flex flex-1 flex-col" fallback={<ConversationListSkeleton />}>
              <ConversationList conversations={conversations} search={q} />
            </SearchResults>
          </div>
        </SearchScope>
      }
    >
      {n && threadPromise ? (
        // Keyed on the number: a new thread gets a fresh boundary, so the
        // list is never held back waiting for the thread.
        <Suspense key={n} fallback={<ThreadSkeleton composer={canReply} />}>
          <ThreadPane thread={threadPromise} canReply={canReply} />
        </Suspense>
      ) : (
        <div className="m-auto p-6 text-center">
          <p className="text-sm font-medium">Pick a conversation</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {canReply ? 'Or start one with New message.' : 'Pick one from the list to read it.'}
          </p>
        </div>
      )}
    </PhonePanes>
  )
}

type ThreadResult = { ok: true; thread: PhoneThread } | { ok: false; error: unknown }

async function ThreadPane({
  thread: threadPromise,
  canReply,
}: {
  thread: Promise<ThreadResult>
  canReply: boolean
}) {
  const result = await threadPromise
  if (!result.ok) {
    const { error } = result
    return (
      <div className="m-auto flex flex-col items-center gap-2 p-6 text-center">
        <p className="text-sm font-medium">
          {rpcErrorMessage(error, 'This conversation could not be opened.')}
        </p>
        <Link href="/phone" className="text-sm underline underline-offset-4">
          Back to conversations
        </Link>
      </div>
    )
  }
  const { thread } = result

  const waiting = thread.messages.filter(
    (message) =>
      message.dir === 'out' &&
      (message.status === 'queued' ||
        message.status === 'sending' ||
        (message.status === 'sent' && message.delivery_status === 'pending'))
  ).length

  return (
    <>
      <ThreadView thread={thread} canReply={canReply} />
      {waiting > 0 ? (
        <div className="border-t px-3 py-1.5">
          <LiveRefresh pending={waiting} />
        </div>
      ) : null}
    </>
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

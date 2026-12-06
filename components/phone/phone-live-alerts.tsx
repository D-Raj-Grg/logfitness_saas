'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef } from 'react'
import { toast } from 'sonner'

import { phoneAlertCallerName } from '@/app/(app)/phone/actions'
import { maskMsisdn, phoneThreadHref } from '@/lib/phone/format'
import { createClient } from '@/lib/supabase/client'

/** Realtime is down: refresh this often so the badge and the page still catch up. */
const POLL_MS = 45_000
/**
 * The device uploads what it queued while offline in one go. Only something
 * that happened recently is news; older rows still land on the page, quietly.
 */
const FRESH_MS = 10 * 60_000

type InboundPayload = {
  id?: string
  from_msisdn?: string
  member_id?: string | null
  visitor_id?: string | null
  received_at?: string
  keyword?: string | null
}

type CallPayload = {
  id?: string
  from_msisdn?: string | null
  member_id?: string | null
  visitor_id?: string | null
  started_at?: string
  ended_at?: string | null
}

function fresh(at: string | null | undefined) {
  const time = at ? Date.parse(at) : NaN
  return Number.isFinite(time) && Date.now() - time <= FRESH_MS
}

/**
 * Mounted once in the console shell for the owner and managers. Listens for
 * new rows in sms_inbound and sim_calls as the signed-in staff member (RLS
 * decides what the socket is told), toasts "New SMS from …" / "Missed call
 * from …", and re-renders the server tree so the sidebar badge and the Phone
 * page move too. Falls back to refreshing every 45 s; renders nothing.
 */
export function PhoneLiveAlerts() {
  const router = useRouter()
  const routerRef = useRef(router)
  useEffect(() => {
    routerRef.current = router
  }, [router])

  useEffect(() => {
    const supabase = createClient()
    let poll: ReturnType<typeof setInterval> | null = null
    let stopped = false

    const stopPolling = () => {
      if (poll) clearInterval(poll)
      poll = null
    }
    const startPolling = () => {
      if (poll || stopped) return
      poll = setInterval(() => {
        if (document.visibilityState === 'visible') routerRef.current.refresh()
      }, POLL_MS)
    }

    async function who(row: { member_id?: string | null; visitor_id?: string | null }) {
      if (!row.member_id && !row.visitor_id) return null
      return phoneAlertCallerName({
        memberId: row.member_id ?? null,
        visitorId: row.visitor_id ?? null,
      }).catch(() => null)
    }

    async function onSms(row: InboundPayload) {
      routerRef.current.refresh()
      if (!row.id || !row.from_msisdn || !fresh(row.received_at)) return
      const name = (await who(row)) ?? maskMsisdn(row.from_msisdn)
      if (stopped) return
      const href = phoneThreadHref(row.from_msisdn)
      toast(`New SMS from ${name}`, {
        id: `sms-${row.id}`,
        description:
          row.keyword === 'stop'
            ? 'They opted out of offers.'
            : row.keyword === 'start'
              ? 'They opted back in to offers.'
              : undefined,
        duration: 15_000,
        action: { label: 'Open', onClick: () => routerRef.current.push(href) },
      })
    }

    async function onCall(row: CallPayload) {
      routerRef.current.refresh()
      if (!row.id || !fresh(row.ended_at ?? row.started_at)) return
      const name = (await who(row)) ?? maskMsisdn(row.from_msisdn)
      if (stopped) return
      toast(`Missed call from ${name}`, {
        id: `call-${row.id}`,
        duration: 15_000,
        action: {
          label: 'Open',
          onClick: () => routerRef.current.push('/phone?tab=calls'),
        },
      })
    }

    const channel = supabase
      .channel('phone-live')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'sms_inbound' },
        (payload) => void onSms(payload.new as InboundPayload)
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'sim_calls' },
        (payload) => void onCall(payload.new as CallPayload)
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') stopPolling()
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          startPolling()
        }
      })

    return () => {
      stopped = true
      stopPolling()
      void supabase.removeChannel(channel)
    }
  }, [])

  return null
}

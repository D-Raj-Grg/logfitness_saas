'use client'

import { useActionState, useEffect, useRef, useState, useTransition } from 'react'
import { toast } from 'sonner'

import {
  addOptOut,
  checkCallForwarding,
  checkSmsCentre,
  removeOptOut,
  saveCallForwarding,
  saveDeliveryReports,
  saveSmsCentre,
  turnOffCallForwarding,
  type PhoneActionState,
} from '@/app/(app)/phone/actions'
import { FieldError } from '@/components/auth/auth-form-message'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { SmsOptOutRow } from '@/lib/db/phone'
import type { SmsModemDevice } from '@/lib/db/sms-modem'
import { formatDateTime } from '@/lib/format'
import type { CallForwardState } from '@/lib/notifications/sms-modem'
import { formatMsisdn } from '@/lib/phone/format'
import { cn } from '@/lib/utils'

const RING_SECONDS = [5, 10, 15, 20, 25, 30] as const

const FORWARD_STATES: Record<CallForwardState, { label: string; className: string }> = {
  off: { label: 'Off', className: 'border-border bg-muted text-muted-foreground' },
  pending: {
    label: 'Waiting for the SIM',
    className: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  },
  on: {
    label: 'On',
    className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  },
  failed: {
    label: 'Operator refused',
    className: 'border-destructive/30 bg-destructive/10 text-destructive',
  },
}

/** A server result as a toast, once per result. */
function useResultToast(state: PhoneActionState) {
  const seen = useRef<PhoneActionState | null>(null)
  useEffect(() => {
    if (seen.current === state) return
    seen.current = state
    if (state.error) toast.error(state.error)
    else if (state.success) toast.success(state.success)
  }, [state])
}

function showResult(result: PhoneActionState) {
  if (result.error) toast.error(result.error)
  else if (result.success) toast.success(result.success)
}

function OwnerOnlyNote() {
  return (
    <p className="text-xs text-muted-foreground">Only the owner can change this.</p>
  )
}

// --------------------------------------------------------------------------
// call forwarding
// --------------------------------------------------------------------------

function ForwardingForm({ device, isOwner }: { device: SmsModemDevice; isOwner: boolean }) {
  const modem = device.modem
  const state = (modem?.forward_state ?? 'off') as CallForwardState
  const look = FORWARD_STATES[state] ?? FORWARD_STATES.off
  const [result, formAction, pending] = useActionState<PhoneActionState, FormData>(
    saveCallForwarding,
    {}
  )
  const [afterSec, setAfterSec] = useState(String(modem?.forward_after_sec ?? 15))
  const [busy, startTransition] = useTransition()
  useResultToast(result)

  const id = (name: string) => `forward-${device.id}-${name}`
  const disabled = !isOwner || device.status !== 'active'

  return (
    <section aria-label={`Call forwarding on ${device.name}`} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-medium">{device.name}</span>
        <Badge variant="outline" className={look.className}>
          {look.label}
        </Badge>
        {modem?.forward_number && state !== 'off' ? (
          <span className="text-sm text-muted-foreground tabular-nums">
            to {formatMsisdn(modem.forward_number)} after {modem.forward_after_sec} s
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {modem?.forward_checked_at
          ? `Last confirmed by the operator ${formatDateTime(modem.forward_checked_at)}.`
          : 'Not confirmed by the operator yet.'}
      </p>

      <form action={formAction} className="flex flex-col gap-4">
        <input type="hidden" name="deviceId" value={device.id} />
        <div className="grid gap-4 sm:grid-cols-[minmax(0,16rem)_10rem]">
          <div className="flex flex-col gap-2">
            <Label htmlFor={id('number')}>Forward to</Label>
            <Input
              id={id('number')}
              name="number"
              type="tel"
              inputMode="tel"
              placeholder="98XXXXXXXX"
              defaultValue={modem?.forward_number ?? ''}
              disabled={disabled}
              aria-invalid={result.fieldErrors?.number ? true : undefined}
              required
            />
            <FieldError messages={result.fieldErrors?.number} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor={id('after')}>Ring first for</Label>
            <Select
              name="afterSec"
              value={afterSec}
              onValueChange={(value) => setAfterSec(String(value))}
              disabled={disabled}
            >
              <SelectTrigger id={id('after')} className="w-full">
                <SelectValue>{`${afterSec} seconds`}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {RING_SECONDS.map((seconds) => (
                  <SelectItem key={seconds} value={String(seconds)}>
                    {seconds} seconds
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {isOwner ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={disabled || pending || busy}>
              {pending ? 'Saving…' : 'Save forwarding'}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={disabled || pending || busy || (!modem?.forward_number && state === 'off')}
              onClick={() =>
                startTransition(async () => showResult(await turnOffCallForwarding(device.id)))
              }
            >
              Turn off
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={disabled || pending || busy}
              onClick={() =>
                startTransition(async () => showResult(await checkCallForwarding(device.id)))
              }
            >
              Check with operator
            </Button>
          </div>
        ) : (
          <OwnerOnlyNote />
        )}
        {device.status !== 'active' ? (
          <p className="text-xs text-muted-foreground">This device is disabled.</p>
        ) : null}
      </form>
    </section>
  )
}

export function CallForwardingCard({
  devices,
  isOwner,
}: {
  devices: SmsModemDevice[]
  isOwner: boolean
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Call forwarding</CardTitle>
        <CardDescription>
          The SIM can&apos;t answer a call. When nobody picks up, the operator sends the call on
          to the number you set here. Forwarded minutes are billed to the gym SIM, and the
          operator has to support forwarding on your pack.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6 divide-y [&>*:not(:last-child)]:pb-6">
        {devices.map((device) => (
          <ForwardingForm key={device.id} device={device} isOwner={isOwner} />
        ))}
      </CardContent>
    </Card>
  )
}

// --------------------------------------------------------------------------
// delivery reports
// --------------------------------------------------------------------------

function DeliveryReportsToggle({ device, isOwner }: { device: SmsModemDevice; isOwner: boolean }) {
  const [on, setOn] = useState(device.modem?.delivery_reports ?? true)
  const [pending, startTransition] = useTransition()
  const id = `dlr-${device.id}`

  return (
    <div className="flex items-start gap-2">
      <Checkbox
        id={id}
        checked={on}
        disabled={!isOwner || pending}
        className="mt-0.5"
        onCheckedChange={(checked) => {
          const next = checked === true
          setOn(next)
          startTransition(async () => {
            const result = await saveDeliveryReports({ deviceId: device.id, on: next })
            if (result.error) setOn(!next)
            showResult(result)
          })
        }}
      />
      <div className="flex flex-col gap-0.5">
        <Label htmlFor={id} className="font-normal">
          Ask the network to confirm delivery ({device.name})
        </Label>
        <p className="text-xs text-muted-foreground">
          Shows two ticks once a message reaches the phone. Some operators charge a little for
          each report.
        </p>
      </div>
    </div>
  )
}

export function DeliveryReportsCard({
  devices,
  isOwner,
}: {
  devices: SmsModemDevice[]
  isOwner: boolean
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Delivery reports</CardTitle>
        <CardDescription>For SMS sent through the SIM. Gateway messages are not affected.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {devices.map((device) => (
          <DeliveryReportsToggle key={device.id} device={device} isOwner={isOwner} />
        ))}
        {!isOwner ? <OwnerOnlyNote /> : null}
      </CardContent>
    </Card>
  )
}

// --------------------------------------------------------------------------
// SMS centre number
// --------------------------------------------------------------------------

type SmscTry = { status: string; result: string | null }

function SmsCentreForm({
  device,
  isOwner,
  last,
}: {
  device: SmsModemDevice
  isOwner: boolean
  last?: SmscTry
}) {
  const modem = device.modem
  const [result, formAction, pending] = useActionState<PhoneActionState, FormData>(saveSmsCentre, {})
  const [busy, startTransition] = useTransition()
  useResultToast(result)

  const id = `smsc-${device.id}`
  const disabled = !isOwner || device.status !== 'active'

  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="deviceId" value={device.id} />
      <p className="text-sm">
        <span className="font-medium">{device.name}</span>
        <span className="text-muted-foreground">
          {modem?.smsc
            ? ` · on the SIM: ${modem.smsc}${modem.smsc_checked_at ? ` (read ${formatDateTime(modem.smsc_checked_at)})` : ''}`
            : ' · not read yet'}
        </span>
      </p>
      {last && last.status !== 'done' ? (
        <p className="text-xs text-muted-foreground">
          {last.status === 'failed'
            ? `Last try failed: ${last.result ?? 'no reason given'}`
            : last.status === 'expired'
              ? 'Last try timed out: the device did not answer.'
              : 'Waiting for the device. Reload in a minute.'}
        </p>
      ) : null}
      <div className="flex flex-col gap-2">
        <Label htmlFor={id}>New number</Label>
        <Input
          id={id}
          name="number"
          type="tel"
          inputMode="tel"
          placeholder="+977XXXXXXXXXX"
          className="max-w-64"
          disabled={disabled}
          aria-invalid={result.fieldErrors?.number ? true : undefined}
          required
        />
        <FieldError messages={result.fieldErrors?.number} />
      </div>
      {isOwner ? (
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={disabled || pending || busy}>
            {pending ? 'Saving…' : 'Change number'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={disabled || pending || busy}
            onClick={() => startTransition(async () => showResult(await checkSmsCentre(device.id)))}
          >
            Read from SIM
          </Button>
        </div>
      ) : (
        <OwnerOnlyNote />
      )}
    </form>
  )
}

export function SmsCentreCard({
  devices,
  isOwner,
  tries,
}: {
  devices: SmsModemDevice[]
  isOwner: boolean
  tries: Record<string, SmscTry>
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>SMS centre number</CardTitle>
        <CardDescription>
          The operator&apos;s number every SMS passes through. It is already on the SIM: change it
          only if messages never send, because a wrong number stops all of them. Ask your operator
          for the right one.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        {devices.map((device) => (
          <SmsCentreForm key={device.id} device={device} isOwner={isOwner} last={tries[device.id]} />
        ))}
      </CardContent>
    </Card>
  )
}

// --------------------------------------------------------------------------
// opt-outs
// --------------------------------------------------------------------------

function RemoveOptOutButton({ msisdn }: { msisdn: string }) {
  const [pending, startTransition] = useTransition()
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={pending}
      aria-label={`Remove ${formatMsisdn(msisdn)} from the opt-out list`}
      onClick={() => startTransition(async () => showResult(await removeOptOut(msisdn)))}
    >
      {pending ? 'Removing…' : 'Remove'}
    </Button>
  )
}

function AddOptOutForm() {
  const [result, formAction, pending] = useActionState<PhoneActionState, FormData>(addOptOut, {})
  useResultToast(result)

  return (
    <form action={formAction} className="flex flex-wrap items-end gap-2">
      <div className="flex flex-col gap-2">
        <Label htmlFor="optout-number">Add a number</Label>
        <Input
          id="optout-number"
          name="msisdn"
          type="tel"
          inputMode="tel"
          placeholder="98XXXXXXXX"
          className="w-48"
          aria-invalid={result.fieldErrors?.msisdn ? true : undefined}
          required
        />
      </div>
      <Button type="submit" variant="outline" disabled={pending}>
        {pending ? 'Adding…' : 'Stop offers'}
      </Button>
      <div className="basis-full">
        <FieldError messages={result.fieldErrors?.msisdn} />
      </div>
    </form>
  )
}

export function OptOutsCard({ rows, isOwner }: { rows: SmsOptOutRow[]; isOwner: boolean }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Opted out of offers</CardTitle>
        <CardDescription>
          A member who texts STOP, UNSUBSCRIBE, BAND or बन्द to the gym SIM gets no more
          announcements; START brings them back. Reminders and receipts still go.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {isOwner ? <AddOptOutForm /> : <OwnerOnlyNote />}
        {rows.length === 0 ? (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            Nobody has opted out.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Number</TableHead>
                  <TableHead>How</TableHead>
                  <TableHead>Since</TableHead>
                  {isOwner ? <TableHead className="text-right">Actions</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.msisdn}>
                    <TableCell className="font-medium tabular-nums">
                      {formatMsisdn(row.msisdn)}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={cn(
                          row.source === 'sms_stop' &&
                            'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400'
                        )}
                      >
                        {row.source === 'sms_stop' ? 'Texted STOP' : 'Added by staff'}
                      </Badge>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                      {formatDateTime(row.created_at)}
                    </TableCell>
                    {isOwner ? (
                      <TableCell className="text-right">
                        <RemoveOptOutButton msisdn={row.msisdn} />
                      </TableCell>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

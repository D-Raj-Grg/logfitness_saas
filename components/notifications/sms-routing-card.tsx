'use client'

import { useActionState, useEffect, useRef, useState, useTransition } from 'react'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'

import {
  pollDeviceCommand,
  queueSmsModemCommand,
  saveSmsModemSettings,
  setSmsModemEnabled,
  type NotificationSettingsState,
} from '@/app/(app)/settings/notifications/actions'
import { FieldError } from '@/components/auth/auth-form-message'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { SmsModemDevice } from '@/lib/db/sms-modem'
import { formatDateTime } from '@/lib/format'
import {
  commandFinished,
  DEVICE_COMMAND_LABELS,
  DEVICE_COMMAND_STATUS_LABELS,
  sentTodayFor,
  signalBars,
  signalDbm,
  smsModemOfflineReason,
  smsModemOnline,
  type DeviceCommandKind,
  type DeviceCommandView,
} from '@/lib/notifications/sms-modem'
import { relativeTimeLabel } from '@/lib/relative-time'
import { cn } from '@/lib/utils'

/** The modem reports every 60 s; a 15 s refresh shows a change within one beat. */
const REFRESH_MS = 15_000
/** Command polling: every 3 s for up to two minutes (two heartbeats). */
const COMMAND_POLL_MS = 3_000
const COMMAND_POLL_MAX = 40

function seenLabel(value: string | null, now: number) {
  if (!value) return 'Never'
  return relativeTimeLabel(value, new Date(now)) ?? formatDateTime(value)
}

// --------------------------------------------------------------------------
// small pieces
// --------------------------------------------------------------------------

function StatusDot({ online }: { online: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'size-1.5 rounded-full',
        online ? 'bg-emerald-500' : 'bg-muted-foreground/40'
      )}
    />
  )
}

function OnlineBadge({ online }: { online: boolean }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'gap-1.5',
        online
          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
          : 'border-border bg-muted text-muted-foreground'
      )}
    >
      <StatusDot online={online} />
      {online ? 'Online' : 'Offline'}
    </Badge>
  )
}

function SignalBars({ csq }: { csq: number | null }) {
  const bars = signalBars(csq)
  const dbm = signalDbm(csq)
  return (
    <span className="inline-flex items-center gap-2">
      <span
        className="inline-flex h-4 items-end gap-0.5"
        role="img"
        aria-label={`Signal ${bars} of 4 bars`}
      >
        {[1, 2, 3, 4].map((bar) => (
          <span
            key={bar}
            className={cn(
              'w-1 rounded-[1px]',
              bar <= bars
                ? bars <= 1
                  ? 'bg-amber-500'
                  : 'bg-foreground'
                : 'bg-muted-foreground/25'
            )}
            style={{ height: `${bar * 25}%` }}
          />
        ))}
      </span>
      <span className="tabular-nums">{dbm == null ? 'Unknown' : `${dbm} dBm`}</span>
    </span>
  )
}

function Fact({
  label,
  children,
  className,
}: {
  label: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col gap-0.5', className)}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium">{children}</dd>
    </div>
  )
}

function DailyUsage({ sent, limit }: { sent: number; limit: number }) {
  const share = limit > 0 ? Math.min(1, sent / limit) : 1
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between text-xs">
        <span className="text-muted-foreground">Sent today</span>
        <span className="font-medium tabular-nums">
          {sent} / {limit}
        </span>
      </div>
      <div
        className="h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={sent}
        aria-label="SMS sent by the SIM today"
      >
        <div
          className={cn(
            'h-full rounded-full transition-[width] duration-500',
            share >= 1 ? 'bg-destructive' : share >= 0.8 ? 'bg-amber-500' : 'bg-emerald-500'
          )}
          style={{ width: `${share * 100}%` }}
        />
      </div>
      {share >= 1 ? (
        <p className="text-xs text-muted-foreground">
          Limit reached. The rest wait until tomorrow.
        </p>
      ) : null}
    </div>
  )
}

// --------------------------------------------------------------------------
// commands
// --------------------------------------------------------------------------

type CommandInput =
  | { command: Exclude<DeviceCommandKind, 'test_sms'> }
  | { command: 'test_sms'; to: string; body: string }

/**
 * Queue a command and follow it until the device reports back. The modem
 * only pulls on its 60 s heartbeat, so "waiting" for most of a minute is
 * normal; the poll gives up after two minutes and says so.
 */
function useDeviceCommand(deviceId: string) {
  const [current, setCurrent] = useState<DeviceCommandView | null>(null)
  const [busy, setBusy] = useState(false)
  const cancelled = useRef(false)

  useEffect(() => {
    cancelled.current = false
    return () => {
      cancelled.current = true
    }
  }, [])

  async function run(input: CommandInput) {
    setBusy(true)
    const label = DEVICE_COMMAND_LABELS[input.command]
    const queued = await queueSmsModemCommand({ deviceId, ...input })

    if (queued.error || !queued.command) {
      setBusy(false)
      toast.error(`${label}: ${queued.error ?? 'could not be queued.'}`)
      return false
    }

    setCurrent(queued.command)
    toast.message(`${label} queued. The device picks it up within a minute.`)

    let latest = queued.command
    for (let attempt = 0; attempt < COMMAND_POLL_MAX; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, COMMAND_POLL_MS))
      if (cancelled.current) return true
      const polled = await pollDeviceCommand(latest.id)
      if (polled.command) {
        latest = polled.command
        setCurrent(latest)
        if (commandFinished(latest.status)) break
      }
    }

    setBusy(false)
    const result = latest.result ? ` ${latest.result}` : ''
    if (latest.status === 'done') toast.success(`${label}: done.${result}`)
    else if (latest.status === 'failed') toast.error(`${label}: failed.${result}`)
    else if (latest.status === 'expired') {
      toast.error(`${label}: the device never picked it up.`)
    } else {
      toast.message(
        `${label}: still ${latest.status === 'picked' ? 'running' : 'waiting'} after two minutes. The result will show here once it reports.`
      )
    }
    return true
  }

  return { current, busy, run }
}

function CommandStatus({ command }: { command: DeviceCommandView }) {
  const finished = commandFinished(command.status)
  const tone =
    command.status === 'done'
      ? 'text-emerald-700 dark:text-emerald-400'
      : command.status === 'failed' || command.status === 'expired'
        ? 'text-destructive'
        : 'text-muted-foreground'

  return (
    <div role="status" className="flex flex-col gap-1 rounded-md bg-muted/40 px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{DEVICE_COMMAND_LABELS[command.command]}</span>
        <span aria-hidden className="text-muted-foreground">·</span>
        <span className={cn('inline-flex items-center gap-1.5', tone)}>
          {!finished ? (
            <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-sky-500" />
          ) : null}
          {DEVICE_COMMAND_STATUS_LABELS[command.status]}
        </span>
      </div>
      {command.result ? (
        <p className="break-words text-xs text-muted-foreground">{command.result}</p>
      ) : null}
    </div>
  )
}

function TestSmsDialog({
  disabled,
  onSend,
}: {
  disabled: boolean
  onSend: (to: string, body: string) => Promise<boolean>
}) {
  const [open, setOpen] = useState(false)
  const [to, setTo] = useState('')
  const [body, setBody] = useState('Test from Lord of Gyms SIM')
  const [sending, setSending] = useState(false)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" disabled={disabled} />}>
        Send test SMS
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form
          className="flex flex-col gap-4"
          onSubmit={async (event) => {
            event.preventDefault()
            setSending(true)
            // The dialog closes as soon as the command is queued; its progress
            // shows on the card, where the other commands' does.
            const sendPromise = onSend(to, body)
            setOpen(false)
            await sendPromise
            setSending(false)
          }}
        >
          <DialogHeader>
            <DialogTitle>Send a test through the SIM</DialogTitle>
            <DialogDescription>
              Goes out from the SIM in the device, not the gateway. It costs whatever
              the SIM pack charges for one SMS.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sim-test-to">Mobile number</Label>
            <Input
              id="sim-test-to"
              type="tel"
              inputMode="tel"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              placeholder="98XXXXXXXX"
              required
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="sim-test-body">Message</Label>
            <Textarea
              id="sim-test-body"
              rows={3}
              maxLength={320}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              required
            />
            <p className="text-xs text-muted-foreground tabular-nums">
              {body.length} / 320
            </p>
          </div>
          <DialogFooter>
            <Button type="submit" disabled={sending || !to.trim() || !body.trim()}>
              Send test
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function RestartDeviceButton({
  deviceName,
  disabled,
  onConfirm,
}: {
  deviceName: string
  disabled: boolean
  onConfirm: () => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant="ghost" size="sm" disabled={disabled} />}>
        Restart device
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Restart {deviceName}?</AlertDialogTitle>
          <AlertDialogDescription>
            The whole board reboots, door reader included. The door does not answer
            taps for about half a minute while it comes back.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            onClick={() => {
              setOpen(false)
              onConfirm()
            }}
          >
            Restart device
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

// --------------------------------------------------------------------------
// the modem tile
// --------------------------------------------------------------------------

/** "SIM enabled": sms_modems.enabled, saved the moment it is flipped. */
function SimEnabledSwitch({ device }: { device: SmsModemDevice }) {
  const saved = device.modem?.enabled ?? true
  const [checked, setChecked] = useState(saved)
  const [last, setLast] = useState(saved)
  if (saved !== last) {
    setLast(saved)
    setChecked(saved)
  }
  const [pending, startTransition] = useTransition()
  const id = `sim-${device.id}-enabled`

  return (
    <div className="flex items-center gap-2">
      <Switch
        id={id}
        checked={checked}
        disabled={pending}
        onCheckedChange={(next) => {
          const on = Boolean(next)
          setChecked(on)
          startTransition(async () => {
            const result = await setSmsModemEnabled(device.id, on)
            if (result.error) {
              setChecked(!on)
              toast.error(`${device.name}: ${result.error}`)
            } else {
              toast.success(`${device.name}: ${result.success ?? 'saved.'}`)
            }
          })
        }}
      />
      <Label htmlFor={id} className="text-sm font-normal">
        SIM enabled
      </Label>
    </div>
  )
}

function ModemTile({
  device,
  now,
  today,
  route,
}: {
  device: SmsModemDevice
  now: number
  today: string
  route: 'sim' | 'gateway'
}) {
  const modem = device.modem
  const online = device.status === 'active' && smsModemOnline(modem, now)
  const reason =
    device.status === 'disabled' ? 'Device is disabled' : smsModemOfflineReason(modem, now)
  const { current, busy, run } = useDeviceCommand(device.id)

  return (
    <section
      aria-label={`SIM on ${device.name}`}
      className="flex flex-col gap-4 rounded-lg border p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{device.name}</span>
            <OnlineBadge online={online} />
            {modem?.paused ? (
              <Badge
                variant="outline"
                className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
              >
                Paused
              </Badge>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            {online
              ? route === 'sim'
                ? 'Sending SMS.'
                : 'Online. Handles calls and replies; SMS go through the gateway.'
              : route === 'sim'
                ? `${reason}. SMS wait until it is back.`
                : `${reason}.`}{' '}
            Last seen {seenLabel(modem?.last_seen_at ?? null, now)}
            {modem?.fw ? ` · fw ${modem.fw}` : ''}
          </p>
        </div>
        <SimEnabledSwitch device={device} />
      </div>

      {modem?.last_seen_at ? (
        <>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 lg:grid-cols-6">
            <Fact label="Signal">
              <SignalBars csq={modem.csq} />
            </Fact>
            <Fact label="Operator">{modem.operator || 'Unknown'}</Fact>
            <Fact label="SIM">
              <span
                className={cn(
                  modem.sim_state && modem.sim_state !== 'READY' && 'text-destructive'
                )}
              >
                {modem.sim_state ?? 'Unknown'}
              </span>
            </Fact>
            <Fact label="Network">
              <span
                className={cn(
                  'capitalize',
                  modem.reg_state &&
                    modem.reg_state !== 'home' &&
                    modem.reg_state !== 'roaming' &&
                    'text-destructive'
                )}
              >
                {modem.reg_state ?? 'unknown'}
              </span>
            </Fact>
            <Fact label="Balance">
              <span className="break-words">{modem.balance_text || 'Not checked'}</span>
            </Fact>
            <div className="col-span-2 sm:col-span-1">
              <DailyUsage sent={sentTodayFor(modem, today)} limit={modem.daily_limit} />
            </div>
          </dl>

          {modem.last_error ? (
            <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs break-words">
              <p className="text-destructive">Last error: {modem.last_error}</p>
              {isNetworkRefusal(modem.last_error) ? (
                <p className="mt-1 text-muted-foreground">
                  The mobile network refused the SMS. The SIM and its balance are fine: the
                  operator usually does this to a SIM that sends many SMS quickly. The SIM
                  pauses for {modem.network_pause_min > 0 ? `${modem.network_pause_min} min` : 'a while'}{' '}
                  and messages wait in the queue. If it lasts for hours, call the operator
                  (Ncell 9005) and ask them to lift the SMS block, and raise the gap below.
                </p>
              ) : null}
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          This device has not reported a SIM yet. Flash the SMS firmware onto it and it
          shows up here within a minute of booting.
        </p>
      )}

      <div className="flex flex-col gap-3 border-t pt-3">
        <ModemSettingsForm device={device} />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !modem?.balance_ussd}
            title={modem?.balance_ussd ? undefined : 'Set a balance code first'}
            onClick={() => run({ command: 'check_balance' })}
          >
            Check balance
          </Button>
          <TestSmsDialog
            disabled={busy}
            onSend={(to, body) => run({ command: 'test_sms', to, body })}
          />
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => run({ command: 'restart_sim' })}
          >
            Restart SIM
          </Button>
          <RestartDeviceButton
            deviceName={device.name}
            disabled={busy}
            onConfirm={() => run({ command: 'restart_device' })}
          />
        </div>
        {current ? <CommandStatus command={current} /> : null}
      </div>
    </section>
  )
}

// --------------------------------------------------------------------------
// settings
// --------------------------------------------------------------------------

/**
 * The operator refused the send: CMS 38/41/42/47/331/332 or their words, as the
 * board reports them (verbose +CMEE=2), or the board's own pause notice.
 */
function isNetworkRefusal(error: string) {
  return /network out of order|temporary failure|congestion|resources unavailable|no network service|network timeout|network refused|CMS ERROR:\s*(38|41|42|47|331|332)\b/i.test(
    error
  )
}

/** "about 120 SMS an hour" for a gap in seconds; one SMS per gap, one part each. */
function paceHint(gapSec: number) {
  if (!Number.isFinite(gapSec) || gapSec < 5 || gapSec > 300) return '5 to 300 seconds'
  const perHour = Math.floor(3600 / gapSec)
  return `about ${perHour} SMS an hour`
}

/** Daily limit, balance code and send pacing, with one Save. The on/off is the switch above. */
function ModemSettingsForm({ device }: { device: SmsModemDevice }) {
  const modem = device.modem
  const [state, formAction, pending] = useActionState<NotificationSettingsState, FormData>(
    saveSmsModemSettings,
    {}
  )
  const seen = useRef<NotificationSettingsState | null>(null)

  useEffect(() => {
    if (seen.current === state) return
    seen.current = state
    if (state.error) toast.error(`${device.name}: ${state.error}`)
    else if (state.success) toast.success(`${device.name}: ${state.success}`)
  }, [state, device.name])

  const id = (name: string) => `sim-${device.id}-${name}`
  const [gap, setGap] = useState(modem?.send_gap_sec ?? 30)

  return (
    <form action={formAction} className="flex flex-wrap items-end gap-3">
      <input type="hidden" name="deviceId" value={device.id} />

      <div className="flex flex-col gap-1">
        <Label htmlFor={id('limit')} className="text-xs font-normal text-muted-foreground">
          Daily limit (SMS parts)
        </Label>
        <Input
          id={id('limit')}
          name="dailyLimit"
          type="number"
          min={1}
          max={2000}
          inputMode="numeric"
          defaultValue={modem?.daily_limit ?? 300}
          className="h-8 w-28 tabular-nums"
          aria-invalid={state.fieldErrors?.dailyLimit ? true : undefined}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={id('ussd')} className="text-xs font-normal text-muted-foreground">
          Balance code (USSD)
        </Label>
        <Input
          id={id('ussd')}
          name="balanceUssd"
          defaultValue={modem?.balance_ussd ?? ''}
          placeholder="*400#"
          className="h-8 w-28 font-mono"
          maxLength={20}
          aria-invalid={state.fieldErrors?.balanceUssd ? true : undefined}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={id('gap')} className="text-xs font-normal text-muted-foreground">
          Gap between SMS (seconds)
        </Label>
        <Input
          id={id('gap')}
          name="sendGapSec"
          type="number"
          min={5}
          max={300}
          inputMode="numeric"
          defaultValue={modem?.send_gap_sec ?? 30}
          onChange={(event) => setGap(Number(event.target.value))}
          className="h-8 w-28 tabular-nums"
          aria-describedby={id('gap-hint')}
          aria-invalid={state.fieldErrors?.sendGapSec ? true : undefined}
        />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor={id('pause')} className="text-xs font-normal text-muted-foreground">
          Pause after network refusal (min)
        </Label>
        <Input
          id={id('pause')}
          name="networkPauseMin"
          type="number"
          min={0}
          max={240}
          inputMode="numeric"
          defaultValue={modem?.network_pause_min ?? 30}
          className="h-8 w-28 tabular-nums"
          aria-describedby={id('gap-hint')}
          aria-invalid={state.fieldErrors?.networkPauseMin ? true : undefined}
        />
      </div>
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? 'Saving…' : 'Save'}
      </Button>
      <p id={id('gap-hint')} className="basis-full text-xs text-muted-foreground">
        Sending pace: {paceHint(gap)}. Operators block a SIM that sends many SMS
        quickly; 30 seconds or more is safer for a prepaid SIM. A long SMS waits the
        same gap between its parts. When the network refuses an SMS, the SIM stops
        for the pause time and retries later (0 turns the pause off).
      </p>
      <FieldError
        messages={[
          ...(state.fieldErrors?.dailyLimit ?? []),
          ...(state.fieldErrors?.balanceUssd ?? []),
          ...(state.fieldErrors?.sendGapSec ?? []),
          ...(state.fieldErrors?.networkPauseMin ?? []),
        ]}
      />
    </form>
  )
}

// --------------------------------------------------------------------------
// the section
// --------------------------------------------------------------------------

export function SmsRoutingCard({
  devices,
  route,
  today,
  renderedAt,
}: {
  /** Devices with `sms_modem` on, with their modem row if it has reported. */
  devices: SmsModemDevice[]
  /** The org's SMS route, to word each tile's status. */
  route: 'sim' | 'gateway'
  /** The gym's calendar day, YYYY-MM-DD, for the sent-today rollover. */
  today: string
  /** Server render time, so the first client render agrees with the server's. */
  renderedAt: number
}) {
  const router = useRouter()
  const [now, setNow] = useState(renderedAt)

  // While the page is open: re-run the server component (fresh modem row) and
  // move the clock the online rule is judged against.
  useEffect(() => {
    if (devices.length === 0) return
    const timer = setInterval(() => {
      setNow(Date.now())
      router.refresh()
    }, REFRESH_MS)
    const onFocus = () => {
      setNow(Date.now())
      router.refresh()
    }
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [devices.length, router])

  return (
    <section aria-labelledby="sim-heading" className="flex flex-col gap-3">
      <h3 id="sim-heading" className="text-sm font-semibold">
        SIM
      </h3>
      {devices.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed p-4 text-sm">
          <p className="max-w-prose text-muted-foreground">
            No device carries a SIM yet. Fit a SIM800L module to a door board, then turn
            on <span className="font-medium text-foreground">SIM modem</span> for that
            device.
          </p>
          <Button variant="outline" size="sm" render={<Link href="/settings/devices" />}>
            Go to Devices
          </Button>
        </div>
      ) : (
        <>
          {devices.map((device) => (
            <ModemTile
              key={device.id}
              device={device}
              now={now}
              today={today}
              route={route}
            />
          ))}
          {devices.length > 1 ? (
            <p className="text-xs text-muted-foreground">
              More than one device has SIM modem on. One online SIM sends at a time.
            </p>
          ) : null}
        </>
      )}
    </section>
  )
}

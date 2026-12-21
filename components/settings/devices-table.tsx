'use client'

import { useOptimistic, useState, useTransition } from 'react'

import Link from 'next/link'
import { TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'

import {
  cancelPendingDeviceKey,
  renameDevice,
  replaceDeviceKeyNow,
  rotateDeviceKey,
  setDeviceSmsModem,
  setDeviceStatus,
  type DeviceFormState,
} from '@/app/(app)/settings/devices/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { DeviceKeyReveal } from '@/components/settings/register-device-form'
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
import { Checkbox } from '@/components/ui/checkbox'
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import type { DeviceListRow } from '@/lib/db/devices'
import { deviceHealth, deviceProblem } from '@/lib/device-health'
import { formatDateTime } from '@/lib/format'
import { useDismissibleActionState } from '@/hooks/use-dismissible-action-state'

function RenameDeviceDialog({ device }: { device: DeviceListRow }) {
  const [open, setOpen] = useState(false)
  const [state, formAction, pending, dismiss] = useDismissibleActionState<DeviceFormState>(
    async (prev, formData) => {
      const result = await renameDevice(prev, formData)
      if (result.success) {
        toast.success('Reader renamed.')
        setOpen(false)
      }
      return result
    },
    {}
  )
  const onOpenChange = (next: boolean) => {
    dismiss()
    setOpen(next)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger render={<Button variant="ghost" size="sm" />}>Rename</DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <form action={formAction} className="flex flex-col gap-4">
          <input type="hidden" name="deviceId" value={device.id} />
          <DialogHeader>
            <DialogTitle>Rename {device.name}</DialogTitle>
            <DialogDescription>
              The attendance log shows this name for every check-in at this reader,
              past ones included.
            </DialogDescription>
          </DialogHeader>

          <AuthFormMessage error={state.error} />

          <div className="flex flex-col gap-2">
            <Label htmlFor={`device-name-${device.id}`}>Name</Label>
            <Input
              id={`device-name-${device.id}`}
              name="name"
              defaultValue={device.name}
              maxLength={60}
              required
            />
            <FieldError messages={state.fieldErrors?.name} />
          </div>

          <DialogFooter>
            <Button type="submit" disabled={pending}>
              {pending ? 'Saving...' : 'Save'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/**
 * A new key is also how a lost one is recovered: the plaintext was shown once
 * and nobody, this screen included, can read it back. By default the old key
 * works until the reader connects with the new one, so the door never shuts.
 * Blocking the old key at once is a separate, second step. The new key is
 * shown inside the dialog, which stays open until the person closes it.
 */
function NewKeyDialog({ device }: { device: DeviceListRow }) {
  const [open, setOpen] = useState(false)
  const [blockNow, setBlockNow] = useState(false)
  // Dismissed on every open and close, so neither an earlier error nor an
  // earlier key reappears when the dialog is opened again.
  const [state, formAction, pending, dismiss] = useDismissibleActionState<DeviceFormState>(
    (prev, formData) =>
      formData.get('blockNow') ? replaceDeviceKeyNow(prev, formData) : rotateDeviceKey(prev, formData),
    {}
  )
  const showKey = state.key ?? null

  function onOpenChange(next: boolean) {
    // Closing mid-request would throw away the only sight of the key.
    if (pending) return
    dismiss()
    setBlockNow(false)
    setOpen(next)
  }

  function showBlockStep(next: boolean) {
    dismiss()
    setBlockNow(next)
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger render={<Button variant="ghost" size="sm" />}>New key</AlertDialogTrigger>
      <AlertDialogContent>
        {showKey ? (
          <div className="flex flex-col gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>New key for {device.name}</AlertDialogTitle>
              <AlertDialogDescription>{state.success}</AlertDialogDescription>
            </AlertDialogHeader>
            <DeviceKeyReveal deviceKey={showKey} />
            <AlertDialogFooter>
              <AlertDialogAction onClick={() => onOpenChange(false)}>
                I have copied it
              </AlertDialogAction>
            </AlertDialogFooter>
          </div>
        ) : blockNow ? (
          <form key="block" action={formAction} className="flex flex-col gap-4">
            <input type="hidden" name="deviceId" value={device.id} />
            <input type="hidden" name="blockNow" value="1" />
            <AlertDialogHeader>
              <AlertDialogTitle>Block the old key for {device.name} now?</AlertDialogTitle>
              <AlertDialogDescription>
                Only for a leaked key or a stolen reader. The key starting{' '}
                <span className="font-mono">{device.key_prefix}</span> stops working at once,
                and the door refuses every card until the reader is flashed with the new key.
              </AlertDialogDescription>
            </AlertDialogHeader>

            <AuthFormMessage error={state.error} />

            <AlertDialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={pending}
                onClick={() => showBlockStep(false)}
              >
                Back
              </Button>
              <AlertDialogAction type="submit" variant="destructive" disabled={pending}>
                {pending ? 'Blocking...' : 'Block old key now'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </form>
        ) : (
          <form key="new" action={formAction} className="flex flex-col gap-4">
            <input type="hidden" name="deviceId" value={device.id} />
            <AlertDialogHeader>
              <AlertDialogTitle>Make a new key for {device.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                The door keeps working. The old key (starting{' '}
                <span className="font-mono">{device.key_prefix}</span>) works until the reader
                connects with the new one.
                {device.pending_key_prefix ? (
                  <>
                    {' '}
                    The key already waiting (starting{' '}
                    <span className="font-mono">{device.pending_key_prefix}</span>) is dropped:
                    do not flash it.
                  </>
                ) : null}
              </AlertDialogDescription>
            </AlertDialogHeader>

            <AuthFormMessage error={state.error} />

            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
              <AlertDialogAction type="submit" disabled={pending}>
                {pending ? 'Making...' : 'Make a new key'}
              </AlertDialogAction>
            </AlertDialogFooter>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-sm">
              <span className="text-muted-foreground">Key leaked or reader stolen?</span>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={pending}
                onClick={() => showBlockStep(true)}
              >
                Block old key now
              </Button>
            </div>
          </form>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}

function CancelNewKeyDialog({ device }: { device: DeviceListRow }) {
  const [open, setOpen] = useState(false)
  const [state, formAction, pending, dismiss] = useDismissibleActionState<DeviceFormState>(
    async (prev, formData) => {
      const result = await cancelPendingDeviceKey(prev, formData)
      if (result.success) {
        toast.success(`${device.name}: ${result.success}`)
        setOpen(false)
      }
      return result
    },
    {}
  )
  const onOpenChange = (next: boolean) => {
    dismiss()
    setOpen(next)
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger
        render={<Button variant="outline" size="sm" aria-label={`Cancel the new key for ${device.name}`} />}
      >
        Cancel
      </AlertDialogTrigger>
      <AlertDialogContent>
        <form action={formAction} className="flex flex-col gap-4">
          <input type="hidden" name="deviceId" value={device.id} />
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel the new key for {device.name}?</AlertDialogTitle>
            <AlertDialogDescription>
              The reader keeps its current key. If it is already flashed with the new one, do
              not cancel: the door would refuse every card.
              {device.pending_for === 'sms' ? ' This also turns the SIM modem off.' : null}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <AuthFormMessage error={state.error} />

          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
            <AlertDialogAction type="submit" variant="destructive" disabled={pending}>
              {pending ? 'Cancelling...' : 'Cancel new key'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function StatusToggle({ device }: { device: DeviceListRow }) {
  const [open, setOpen] = useState(false)
  const disabling = device.status === 'active'
  const [state, formAction, pending, dismiss] = useDismissibleActionState<DeviceFormState>(
    async (prev, formData) => {
      const result = await setDeviceStatus(prev, formData)
      if (result.success) {
        toast.success(`${device.name}: ${result.success}`)
        setOpen(false)
      }
      return result
    },
    {}
  )
  const onOpenChange = (next: boolean) => {
    dismiss()
    setOpen(next)
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger
        render={<Button variant={disabling ? 'destructive' : 'outline'} size="sm" />}
      >
        {disabling ? 'Disable' : 'Enable'}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <form action={formAction} className="flex flex-col gap-4">
          <input type="hidden" name="deviceId" value={device.id} />
          <input type="hidden" name="status" value={disabling ? 'disabled' : 'active'} />
          <AlertDialogHeader>
            <AlertDialogTitle>
              {disabling ? `Disable ${device.name}?` : `Enable ${device.name}?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {disabling
                ? 'It refuses every card until it is enabled again. Its key and its check-in history are kept.'
                : 'It starts letting members in again with the key it already has.'}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <AuthFormMessage error={state.error} />

          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              type="submit"
              variant={disabling ? 'destructive' : 'default'}
              disabled={pending}
            >
              {pending ? 'Working...' : disabling ? 'Disable' : 'Enable'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/**
 * Whether this reader also carries a SIM and sends SMS. SMS needs a key only
 * an owner has seen. If the current key is one, turning on applies on click;
 * if not, a new key has to be flashed first, so it asks, then shows that key
 * once. Turning off always asks. The box shows the server's value: cancelling
 * a waiting key can turn the SIM modem off from elsewhere in the row.
 */
function SmsModemToggle({ device }: { device: DeviceListRow }) {
  const [pending, startTransition] = useTransition()
  const [checked, setChecked] = useOptimistic(device.sms_modem)
  const [open, setOpen] = useState(false)
  const [turnOn, setTurnOn] = useState(false)
  const [newKey, setNewKey] = useState<string | null>(null)
  const id = `device-sms-${device.id}`
  const waitingForSms = device.pending_for === 'sms'

  function apply(on: boolean) {
    // Turning on drops a waiting key that a manager has seen.
    const dropped = on && device.pending_owner_only === false ? device.pending_key_prefix : null

    startTransition(async () => {
      setChecked(on)
      const result = await setDeviceSmsModem(device.id, on)
      if (result.key) {
        // Also from the no-dialog path, if the page was out of date.
        setNewKey(result.key)
        setOpen(true)
        return
      }
      setOpen(false)
      if (result.error) {
        toast.error(`${device.name}: ${result.error}`)
      } else if (result.success) {
        toast.success(`${device.name}: ${result.success}`, {
          description: dropped
            ? `The waiting key ${dropped}… was dropped. Do not flash it.`
            : undefined,
        })
      }
    })
  }

  function onOpenChange(next: boolean) {
    // Closing mid-request would throw away the only sight of the key.
    if (pending) return
    setOpen(next)
    setNewKey(null)
  }

  return (
    <>
      <AlertDialog open={open} onOpenChange={onOpenChange}>
        <AlertDialogContent>
          {newKey ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>New key for {device.name}</AlertDialogTitle>
                <AlertDialogDescription>
                  The door keeps working with its current key. SMS starts after the reader is
                  flashed with this one. Keep it to yourself: it can read every SMS the gym
                  sends.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <DeviceKeyReveal deviceKey={newKey} />
              <AlertDialogFooter>
                <AlertDialogAction disabled={pending} onClick={() => onOpenChange(false)}>
                  I have copied it
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {turnOn
                    ? `Turn on the SIM modem for ${device.name}?`
                    : `Turn off the SIM modem for ${device.name}?`}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {turnOn
                    ? 'SMS needs a new key that only you have seen. The door keeps working with its current key. SMS starts after the reader is flashed with the new one.'
                    : waitingForSms
                      ? 'The new key waiting for it is dropped. If the reader is already flashed with that key, do not turn this off: the door would refuse every card.'
                      : 'This reader stops sending SMS. The door is not affected.'}
                  {turnOn && device.pending_key_prefix
                    ? ` The key already waiting (${device.pending_key_prefix}…) is dropped: do not flash it.`
                    : null}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  variant={turnOn ? 'default' : 'destructive'}
                  disabled={pending}
                  onClick={() => apply(turnOn)}
                >
                  {pending ? 'Working...' : turnOn ? 'Turn on and make a key' : 'Turn off'}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          )}
        </AlertDialogContent>
      </AlertDialog>
      <label htmlFor={id} className="inline-flex items-center gap-2 text-sm">
        <Checkbox
          id={id}
          checked={checked}
          disabled={pending}
          onCheckedChange={(next) => {
            const on = Boolean(next)
            if (on && device.key_owner_only) {
              apply(true)
              return
            }
            setTurnOn(on)
            setOpen(true)
          }}
        />
        <span className={pending ? 'text-muted-foreground' : undefined}>
          {checked ? 'On' : 'Off'}
        </span>
      </label>
    </>
  )
}

/** The key the reader uses, and the new one still waiting to be flashed. */
function KeyCell({ device, canCancel }: { device: DeviceListRow; canCancel: boolean }) {
  return (
    <div className="flex flex-col items-start gap-1.5">
      <span className="font-mono text-xs text-muted-foreground">{device.key_prefix}…</span>
      {device.pending_key_prefix ? (
        <>
          <Badge
            variant="outline"
            className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
          >
            Waiting for new key
          </Badge>
          <span className="text-xs text-muted-foreground">
            <span className="font-mono">{device.pending_key_prefix}…</span>
            {device.pending_since ? ` since ${formatDateTime(device.pending_since)}` : null}
          </span>
          {canCancel ? <CancelNewKeyDialog device={device} /> : null}
        </>
      ) : null}
    </div>
  )
}

function StatusCell({ device, now }: { device: DeviceListRow; now: number }) {
  const problem = deviceProblem(deviceHealth(device, now))

  return (
    <div className="flex flex-col items-start gap-1.5">
      <Badge variant={device.status === 'active' ? 'default' : 'secondary'}>
        {device.status === 'active' ? 'Active' : 'Disabled'}
      </Badge>
      {problem ? (
        <>
          <Badge variant="destructive">
            <TriangleAlert aria-hidden />
            {problem.label}
          </Badge>
          <span className="max-w-56 text-xs whitespace-normal text-destructive">
            {problem.advice}
          </span>
        </>
      ) : null}
    </div>
  )
}

export function DevicesTable({
  rows,
  branchNames,
  isOwner,
  now,
}: {
  rows: DeviceListRow[]
  branchNames: Record<string, string>
  /** Only the owner may turn a reader into a SIM modem, or change a modem's key. */
  isOwner: boolean
  /** When the page was rendered, so server and client judge "offline" alike. */
  now: number
}) {
  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
        No readers yet. Register one above, then flash its key onto the reader.
      </p>
    )
  }

  return (
    <div className="overflow-x-auto rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Branch</TableHead>
            <TableHead>Key</TableHead>
            <TableHead>Last seen</TableHead>
            <TableHead>IP address</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>SIM modem</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.id}>
              <TableCell className="font-medium">
                <span className="inline-flex flex-wrap items-center gap-2">
                  {row.name}
                  {row.sms_modem && row.key_owner_only ? (
                    <Badge
                      variant="outline"
                      className="border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-400"
                    >
                      Door + SMS
                    </Badge>
                  ) : null}
                </span>
              </TableCell>
              <TableCell className="text-muted-foreground">
                {branchNames[row.branch_id] ?? '--'}
              </TableCell>
              <TableCell>
                <KeyCell device={row} canCancel={isOwner || !row.sms_modem} />
              </TableCell>
              <TableCell className="whitespace-nowrap text-muted-foreground tabular-nums">
                {row.last_seen_at ? formatDateTime(row.last_seen_at) : 'Never'}
              </TableCell>
              <TableCell className="whitespace-nowrap">
                {row.lan_ip ? (
                  <div className="flex flex-col">
                    <span className="font-mono text-xs text-muted-foreground">{row.lan_ip}</span>
                    {/* The reader's own page, served over plain HTTP: it opens
                        only from a computer or phone on the gym WiFi. */}
                    <a
                      href={`http://${row.lan_ip}/`}
                      target="_blank"
                      rel="noreferrer"
                      title="Works only on the gym WiFi"
                      className="text-xs font-medium underline underline-offset-4"
                    >
                      Open settings
                    </a>
                  </div>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </TableCell>
              <TableCell>
                <StatusCell device={row} now={now} />
              </TableCell>
              <TableCell>
                {isOwner ? (
                  <SmsModemToggle device={row} />
                ) : (
                  <span className="text-sm text-muted-foreground">
                    {row.sms_modem ? 'On' : 'Off'}
                  </span>
                )}
              </TableCell>
              <TableCell className="text-right">
                <div className="flex justify-end gap-2">
                  {row.sms_modem ? (
                    <Button variant="ghost" size="sm" render={<Link href="/phone" />}>
                      Open phone
                    </Button>
                  ) : null}
                  <RenameDeviceDialog device={row} />
                  {isOwner || !row.sms_modem ? <NewKeyDialog device={row} /> : null}
                  <StatusToggle device={row} />
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}

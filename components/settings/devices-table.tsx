'use client'

import { useState, useTransition } from 'react'

import Link from 'next/link'
import { toast } from 'sonner'

import {
  renameDevice,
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
 * Replacing the key is also how a lost key is recovered: the plaintext was
 * shown once at registration and nobody, this screen included, can read it
 * back. The new key is shown inside the dialog, which stays open until the
 * owner closes it.
 */
function RotateKeyDialog({ device }: { device: DeviceListRow }) {
  const [open, setOpen] = useState(false)
  // Dismissed on every open and close, so neither an earlier error nor an
  // earlier key reappears when the dialog is opened again.
  const [state, formAction, pending, dismiss] = useDismissibleActionState<DeviceFormState>(
    rotateDeviceKey,
    {}
  )
  const showKey = state.key ?? null

  function onOpenChange(next: boolean) {
    dismiss()
    setOpen(next)
  }

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogTrigger render={<Button variant="ghost" size="sm" />}>
        Rotate key
      </AlertDialogTrigger>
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
        ) : (
          <form action={formAction} className="flex flex-col gap-4">
            <input type="hidden" name="deviceId" value={device.id} />
            <AlertDialogHeader>
              <AlertDialogTitle>Replace the key for {device.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                The key it is flashed with (starting{' '}
                <span className="font-mono">{device.key_prefix}</span>) stops working
                immediately. The reader denies every tap until it is flashed with the
                new key.
              </AlertDialogDescription>
            </AlertDialogHeader>

            <AuthFormMessage error={state.error} />

            <AlertDialogFooter>
              <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
              <AlertDialogAction type="submit" variant="destructive" disabled={pending}>
                {pending ? 'Replacing...' : 'Replace key'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </form>
        )}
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
 * Whether this reader also carries a SIM and sends SMS. Applied on click, with
 * a toast, like a settings switch: nothing goes out until the SIM itself
 * reports ready, so there is nothing to confirm.
 */
function SmsModemToggle({ device }: { device: DeviceListRow }) {
  const [pending, startTransition] = useTransition()
  const [checked, setChecked] = useState(device.sms_modem)
  // Turning the SIM on replaces the reader's key; it is shown here once.
  const [newKey, setNewKey] = useState<string | null>(null)
  const id = `device-sms-${device.id}`

  return (
    <>
      <AlertDialog
        open={newKey !== null}
        onOpenChange={(open) => {
          if (!open) setNewKey(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>New key for {device.name}</AlertDialogTitle>
            <AlertDialogDescription>
              A SIM modem reads every SMS the gym sends, so it got a fresh key that only you
              have seen. The old key stopped working: the reader refuses cards until it is
              flashed with this one.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {newKey ? <DeviceKeyReveal deviceKey={newKey} /> : null}
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setNewKey(null)}>I have copied it</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    <label htmlFor={id} className="inline-flex items-center gap-2 text-sm">
      <Checkbox
        id={id}
        checked={checked}
        disabled={pending}
        onCheckedChange={(next) => {
          const on = Boolean(next)
          setChecked(on)
          startTransition(async () => {
            const result = await setDeviceSmsModem(device.id, on)
            if (result.error) {
              setChecked(!on)
              toast.error(`${device.name}: ${result.error}`)
            } else if (result.success) {
              toast.success(`${device.name}: ${result.success}`)
              if (result.key) setNewKey(result.key)
            }
          })
        }}
      />
      <span className={pending ? 'text-muted-foreground' : undefined}>
        {checked ? 'On' : 'Off'}
      </span>
    </label>
    </>
  )
}

export function DevicesTable({
  rows,
  branchNames,
  isOwner,
}: {
  rows: DeviceListRow[]
  branchNames: Record<string, string>
  /** Only the owner may turn a reader into a SIM modem. */
  isOwner: boolean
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
                  {row.sms_modem ? (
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
              <TableCell className="font-mono text-xs text-muted-foreground">
                {row.key_prefix}…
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
                <Badge variant={row.status === 'active' ? 'default' : 'secondary'}>
                  {row.status === 'active' ? 'Active' : 'Disabled'}
                </Badge>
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
                  <RotateKeyDialog device={row} />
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

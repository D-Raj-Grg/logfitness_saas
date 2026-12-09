'use client'

import { useState, useTransition } from 'react'

import { toast } from 'sonner'

import { saveSmsRetryPolicy, setSmsRoute } from '@/app/(app)/settings/notifications/actions'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { SmsRoute } from '@/lib/db/notifications'

const ROUTE_LINES: Record<SmsRoute, string> = {
  sim: 'No fallback: if the SIM is offline, messages wait and send when it is back.',
  gateway: 'Every SMS goes through the paid gateway. The SIM still handles calls and replies.',
}

/** A number box that saves on blur or Enter, and only when the value changed. */
function PolicyInput({
  id,
  label,
  unit,
  min,
  max,
  saved,
  onCommit,
}: {
  id: string
  label: string
  unit: string
  min: number
  max: number
  saved: number
  onCommit: (value: number, revert: () => void) => void
}) {
  const [value, setValue] = useState(String(saved))
  const [last, setLast] = useState(saved)
  if (saved !== last) {
    setLast(saved)
    setValue(String(saved))
  }

  function commit() {
    const next = Number(value)
    if (value.trim() === '' || next === saved) {
      setValue(String(saved))
      return
    }
    onCommit(next, () => setValue(String(saved)))
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        {label}
      </Label>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          step={1}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              event.currentTarget.blur()
            }
            if (event.key === 'Escape') setValue(String(saved))
          }}
          className="h-8 w-20 tabular-nums"
        />
        <span className="text-sm text-muted-foreground">{unit}</span>
      </div>
    </div>
  )
}

export function SmsRouteControl({
  route: savedRoute,
  retryMax,
  giveUpHours,
  warning,
}: {
  route: SmsRoute
  retryMax: number
  giveUpHours: number
  /** Why the chosen route cannot send right now, if it cannot. */
  warning: React.ReactNode | null
}) {
  const [route, setRoute] = useState<SmsRoute>(savedRoute)
  const [lastRoute, setLastRoute] = useState<SmsRoute>(savedRoute)
  if (savedRoute !== lastRoute) {
    setLastRoute(savedRoute)
    setRoute(savedRoute)
  }
  const [routing, startRouting] = useTransition()
  const [, startPolicy] = useTransition()

  function savePolicy(next: { retryMax?: number; giveUpHours?: number }, revert: () => void) {
    startPolicy(async () => {
      const result = await saveSmsRetryPolicy(next)
      if (result.error) {
        revert()
        toast.error(`SMS retries: ${result.error}`)
      } else {
        toast.success(result.success ?? 'Saved.')
      }
    })
  }

  return (
    <section aria-labelledby="sms-route-heading" className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <h3 id="sms-route-heading" className="text-sm font-semibold">
          Send SMS through
        </h3>
        <ToggleGroup
          variant="outline"
          spacing={0}
          value={[route]}
          disabled={routing}
          aria-label="Send SMS through"
          onValueChange={(values) => {
            const next = values[0] as SmsRoute | undefined
            // A segmented control: pressing the selected side again keeps it.
            if (!next || next === route) return
            const previous = route
            setRoute(next)
            startRouting(async () => {
              const result = await setSmsRoute(next)
              if (result.error) {
                setRoute(previous)
                toast.error(`SMS route: ${result.error}`)
              } else {
                toast.success(result.success ?? 'Saved.')
              }
            })
          }}
        >
          {(['sim', 'gateway'] as const).map((value) => (
            <ToggleGroupItem
              key={value}
              value={value}
              className="min-w-24 aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90"
            >
              {value === 'sim' ? 'SIM' : 'Gateway'}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="text-sm text-muted-foreground">{ROUTE_LINES[route]}</p>
        {warning ? (
          <p className="text-sm text-amber-700 dark:text-amber-400">{warning}</p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <PolicyInput
            id="sms-retry-max"
            label="Retries"
            unit="tries"
            min={1}
            max={10}
            saved={retryMax}
            onCommit={(value, revert) => savePolicy({ retryMax: value }, revert)}
          />
          <PolicyInput
            id="sms-give-up-hours"
            label="Give up after"
            unit="hours"
            min={1}
            max={72}
            saved={giveUpHours}
            onCommit={(value, revert) => savePolicy({ giveUpHours: value }, revert)}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          A message that fails this many times, or is still waiting after this long, is
          marked failed. It never moves to the other route.
        </p>
      </div>
    </section>
  )
}

'use client'

import { useState, useTransition } from 'react'

import { toast } from 'sonner'

import {
  saveNotificationRuleFields,
  setNotificationRuleEnabled,
} from '@/app/(app)/settings/notifications/actions'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import type { NotificationRuleRow } from '@/lib/db/notifications'
import { cn } from '@/lib/utils'

/**
 * What each message is called and when it goes out. The name says WHAT the
 * member receives; the line under it says WHEN. Rules that share an event
 * (the 7-day and 1-day renewal reminders) are told apart by the timing in the
 * name, so no two rows read alike.
 */
function ruleCopy(rule: NotificationRuleRow): { title: string; when: string } {
  const days = rule.offset_days
  switch (rule.event) {
    case 'renewal_reminder':
      return {
        title: days === 1 ? 'Plan ends tomorrow' : `Plan ends in ${days} days`,
        when: 'Reminds the member to renew before their plan runs out.',
      }
    case 'dues_reminder':
      return {
        title: days === 0 ? 'Payment due' : `Payment overdue by ${days} days`,
        when:
          days === 0
            ? 'Asks the member to pay what they owe, starting the day it is owed.'
            : `Asks the member to pay once money has been owed for ${days} days. Repeats until they pay.`,
      }
    case 'payment_received':
      return {
        title: 'Payment receipt',
        when: 'Sent each time a payment is recorded.',
      }
    case 'dues_cleared':
      return {
        title: 'Dues cleared',
        when: 'Sent when a member’s balance reaches zero.',
      }
    case 'member_welcome':
      return {
        title: 'New member welcome',
        when: 'Sent when someone buys their first membership.',
      }
    case 'membership_renewed':
      return {
        title: 'Renewal confirmation',
        when: 'Sent when an existing member buys another plan. Replaces the payment receipt for that sale.',
      }
    case 'birthday_greeting':
      return {
        title: 'Birthday wish',
        when: 'Sent on the member’s birthday.',
      }
    case 'app_invite':
      return {
        title: 'Invite to member app',
        when: 'Sends the member app invite with their PIN when someone joins. Never sent to anyone already invited or using the app.',
      }
    case 'visitor_welcome':
      return {
        title: 'Visitor welcome',
        when: 'Sent when the front desk logs a new visitor.',
      }
    case 'visitor_follow_up':
      return {
        title: days === 1 ? 'Visitor follow-up (1 day after)' : `Visitor follow-up (${days} days after)`,
        when: 'Sent only if the visitor has not joined yet.',
      }
    default:
      return { title: rule.event.replace(/_/g, ' '), when: '' }
  }
}

/** Rules grouped by what they are about, in the order a desk thinks of them. */
const GROUPS: { title: string; description: string; events: string[] }[] = [
  {
    title: 'Plan renewals',
    description: 'Help members renew before their plan ends.',
    events: ['renewal_reminder'],
  },
  {
    title: 'Payments',
    description: 'Chase what is owed, and confirm what was paid.',
    events: ['dues_reminder', 'payment_received', 'dues_cleared'],
  },
  {
    title: 'New and returning members',
    description: 'Greet people when they join, renew or have a birthday.',
    events: ['member_welcome', 'membership_renewed', 'birthday_greeting'],
  },
  {
    title: 'Member app',
    description: 'Get new members signed in to the app.',
    events: ['app_invite'],
  },
  {
    title: 'Visitors',
    description: 'Follow up with people who walked in but have not joined.',
    events: ['visitor_welcome', 'visitor_follow_up'],
  },
]

type RuleField = 'sendAtLocal' | 'minAmount' | 'repeatAfterDays'

/**
 * A field that saves itself when the owner leaves it (or presses Enter), and
 * only if the value actually changed. A bad value goes back to the last saved
 * one, with the reason in a toast.
 */
function useFieldSave(ruleId: string, title: string) {
  const [pending, startTransition] = useTransition()

  function save(
    field: RuleField,
    value: string | number,
    onError: () => void
  ) {
    startTransition(async () => {
      const result = await saveNotificationRuleFields({ ruleId, [field]: value })
      if (result.error) {
        onError()
        toast.error(`${title}: ${result.error}`)
      } else {
        toast.success(`${title}: saved.`)
      }
    })
  }

  return { pending, save }
}

function AutoSaveInput({
  id,
  label,
  saved,
  onCommit,
  disabled,
  className,
  ...props
}: Omit<React.ComponentProps<typeof Input>, 'value' | 'defaultValue' | 'onChange'> & {
  id: string
  label: string
  /** The value last saved, as the input shows it. */
  saved: string
  /** Called with the new value when it differs from `saved`; revert() restores it. */
  onCommit: (value: string, revert: () => void) => void
}) {
  const [value, setValue] = useState(saved)
  const [last, setLast] = useState(saved)

  // A fresh server value (after revalidate) replaces what is shown, unless the
  // owner is mid-edit on something else.
  if (saved !== last) {
    setLast(saved)
    setValue(saved)
  }

  function commit() {
    if (value === saved || value.trim() === '') {
      setValue(saved)
      return
    }
    onCommit(value, () => setValue(saved))
  }

  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => setValue(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            event.currentTarget.blur()
          }
          if (event.key === 'Escape') setValue(saved)
        }}
        className={cn('h-8', className)}
        {...props}
      />
    </div>
  )
}

function RuleRow({ rule }: { rule: NotificationRuleRow }) {
  const copy = ruleCopy(rule)
  const [enabled, setEnabled] = useState(rule.enabled)
  const [toggling, startToggle] = useTransition()
  const { pending: saving, save } = useFieldSave(rule.id, copy.title)
  const busy = toggling || saving

  // Two rules have a floor, for the same reason and with different stakes: a
  // gym does not want to spend a message chasing small change, nor receipting
  // it. Everything else ignores the column.
  const hasMinAmount = rule.event === 'dues_reminder' || rule.event === 'payment_received'
  // Only the chase has a cadence. The rest either happen once or happen every
  // time the thing behind them happens.
  const hasRepeat = rule.event === 'dues_reminder'
  // These rules ride the event itself, so there is no hour to pick: they go
  // out within a minute of the walk-in, the sale or the payment. Showing a
  // time here would promise a schedule that does not exist.
  const isImmediate =
    rule.event === 'visitor_welcome' ||
    rule.event === 'member_welcome' ||
    rule.event === 'app_invite' ||
    rule.event === 'payment_received' ||
    rule.event === 'dues_cleared' ||
    rule.event === 'membership_renewed'

  const switchId = `rule-${rule.id}`

  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-3 py-3">
      <div className="flex min-w-64 flex-1 items-start gap-3">
        <Switch
          id={switchId}
          checked={enabled}
          disabled={toggling}
          className="mt-0.5"
          onCheckedChange={(next) => {
            const on = Boolean(next)
            setEnabled(on)
            startToggle(async () => {
              const result = await setNotificationRuleEnabled(rule.id, on)
              if (result.error) {
                setEnabled(!on)
                toast.error(`${copy.title}: ${result.error}`)
              } else {
                toast.success(`${copy.title}: ${result.success ?? 'saved.'}`)
              }
            })
          }}
        />
        <div className="flex min-w-0 flex-col gap-0.5">
          <Label
            htmlFor={switchId}
            className={cn('text-sm font-medium', !enabled && 'text-muted-foreground')}
          >
            {copy.title}
          </Label>
          <p className="max-w-prose text-xs text-muted-foreground">
            {copy.when}
            {isImmediate ? ' Goes out within a minute.' : ''}
          </p>
        </div>
      </div>

      <div
        className={cn(
          'flex flex-wrap items-end gap-3 transition-opacity',
          !enabled && 'opacity-60'
        )}
        aria-busy={busy}
      >
        {isImmediate ? null : (
          <AutoSaveInput
            id={`rule-time-${rule.id}`}
            label="Send at"
            type="time"
            className="w-28"
            saved={rule.send_at_local.slice(0, 5)}
            onCommit={(value, revert) => save('sendAtLocal', value, revert)}
          />
        )}

        {hasMinAmount ? (
          <AutoSaveInput
            id={`rule-min-${rule.id}`}
            label={rule.event === 'dues_reminder' ? 'If owing over (Rs)' : 'If over (Rs)'}
            type="number"
            inputMode="numeric"
            min={0}
            step="1"
            className="w-28 tabular-nums"
            saved={String(rule.min_amount_paisa / 100)}
            onCommit={(value, revert) => save('minAmount', Number(value), revert)}
          />
        ) : null}

        {hasRepeat ? (
          <AutoSaveInput
            id={`rule-repeat-${rule.id}`}
            label="Repeat every (days)"
            type="number"
            inputMode="numeric"
            min={1}
            max={365}
            className="w-24 tabular-nums"
            saved={String(rule.repeat_after_days)}
            onCommit={(value, revert) => save('repeatAfterDays', Number(value), revert)}
          />
        ) : null}
      </div>
    </div>
  )
}

export function RulesForm({ rules }: { rules: NotificationRuleRow[] }) {
  const known = new Set(GROUPS.flatMap((group) => group.events))
  const other = rules.filter((rule) => !known.has(rule.event))

  const sections = [
    ...GROUPS.map((group) => ({
      ...group,
      rules: group.events.flatMap((event) => rules.filter((rule) => rule.event === event)),
    })),
    { title: 'Other', description: '', events: [], rules: other },
  ].filter((section) => section.rules.length > 0)

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-prose text-sm text-muted-foreground">
        Which messages members and visitors get, and when. Switches and times
        save as you change them.
      </p>

      {sections.map((section) => (
        <section key={section.title} className="flex flex-col">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-b pb-2">
            <h3 className="text-sm font-semibold">{section.title}</h3>
            {section.description ? (
              <p className="text-xs text-muted-foreground">{section.description}</p>
            ) : null}
          </div>
          <div className="flex flex-col divide-y">
            {section.rules.map((rule) => (
              <RuleRow key={rule.id} rule={rule} />
            ))}
          </div>
        </section>
      ))}

      <p className="text-xs text-muted-foreground">
        Messages with a “Send at” time are prepared once a night at 02:30; a
        time earlier than that goes out the next morning. The rest go out within
        a minute of the visit, sale or payment.
      </p>
    </div>
  )
}

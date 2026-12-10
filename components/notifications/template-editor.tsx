'use client'

import { useActionState, useState } from 'react'

import {
  resetNotificationTemplate,
  saveNotificationTemplate,
  type NotificationSettingsState,
} from '@/app/(app)/settings/notifications/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useSuccessToast } from '@/hooks/use-success-toast'
import type { NotificationEvent } from '@/lib/db/notifications'
import { SEND_NOW_EVENTS, type SendNowEvent } from '@/lib/notifications/send-now'
import { SendNowDialog } from '@/components/notifications/send-now-dialog'
import { smsSegments } from '@/lib/notifications/messages'
import { insertPlaceholder } from '@/lib/notifications/placeholders'
import {
  APP_INVITE_EVENTS,
  APP_INVITE_PIN_HINT,
  APP_INVITE_PIN_MESSAGE,
  appInvitePinOk,
} from '@/lib/validation/notifications'

export type TemplateSlot = {
  event: NotificationEvent
  /** The org's own row, when it has edited this one. */
  templateId: string | null
  body: string
  locale: string
}

const EVENT_LABELS: Partial<Record<NotificationEvent, string>> = {
  renewal_reminder: 'Renewal reminder',
  dues_reminder: 'Dues reminder',
  birthday_greeting: 'Birthday greeting',
  visitor_welcome: 'Visitor welcome',
  visitor_follow_up: 'Visitor follow-up',
  member_welcome: 'New member welcome',
  payment_received: 'Payment receipt',
  dues_cleared: 'Balance cleared',
  membership_renewed: 'Membership renewed',
  app_invite: 'App invite',
  app_invite_ios: 'App invite — iPhone link',
  app_invite_android: 'App invite — Android link',
}

const INVITE_VARIABLES = ['first_name', 'member_name', 'gym_name', 'login_id', 'pin', 'app_link', 'ios_link', 'android_link']

function isInvite(event: NotificationEvent) {
  return (APP_INVITE_EVENTS as readonly string[]).includes(event)
}

/** Which placeholders actually carry a value for each reason. */
const VARIABLES: Partial<Record<NotificationEvent, string[]>> = {
  renewal_reminder: ['member_name', 'gym_name', 'branch_name', 'plan_name', 'end_date', 'days_left'],
  dues_reminder: ['member_name', 'gym_name', 'branch_name', 'due_amount'],
  birthday_greeting: ['member_name', 'gym_name', 'branch_name'],
  visitor_welcome: ['visitor_name', 'gym_name', 'branch_name', 'plan_name', 'visited_on'],
  visitor_follow_up: ['visitor_name', 'gym_name', 'branch_name', 'plan_name', 'visited_on'],
  member_welcome: ['member_name', 'gym_name', 'branch_name', 'plan_name', 'start_date', 'end_date'],
  // `due_amount` here is what is left on that invoice AFTER the payment, which
  // on the last instalment is Rs 0.
  payment_received: ['member_name', 'gym_name', 'branch_name', 'amount', 'due_amount', 'invoice_no', 'paid_on'],
  dues_cleared: ['member_name', 'gym_name', 'branch_name', 'amount', 'invoice_no'],
  // `period` and `payment_line` are whole phrases the database builds, so a
  // session pack or an unpaid renewal still reads as a sentence.
  membership_renewed: ['member_name', 'gym_name', 'branch_name', 'plan_name', 'start_date', 'end_date', 'period', 'amount', 'due_amount', 'payment_line'],
  // The three "Invite to the app" wordings: page (app_link), iPhone, Android.
  // Each must keep {{pin}}; login_id is the card number, else the phone.
  app_invite: INVITE_VARIABLES,
  app_invite_ios: INVITE_VARIABLES,
  app_invite_android: INVITE_VARIABLES,
}

const SAMPLE: Record<string, string> = {
  member_name: 'Ram Thapa',
  gym_name: 'Lord of Gyms',
  branch_name: 'Thamel',
  plan_name: 'Monthly',
  end_date: '16 Sep 2026',
  days_left: '7',
  due_amount: 'Rs 2,000',
  visitor_name: 'Bina Gurung',
  visited_on: '12 Sep 2026',
  start_date: '20 Sep 2026',
  amount: 'Rs 2,500',
  invoice_no: 'INV000241',
  paid_on: '20 Sep 2026',
  period: 'from 20 Sep 2026 to 19 Oct 2026',
  payment_line: 'Received Rs 2,500, thank you.',
  first_name: 'Ram',
  login_id: '0042',
  pin: '123456',
  app_link: 'https://lordofgyms.com/app',
  ios_link: 'https://apps.apple.com/app/id6832487768',
  android_link: 'https://example.com/log-fitness.apk',
}

/**
 * A rough preview only. The message that actually goes out is rendered in
 * Postgres by render_notification_template, so the nightly sweep and the
 * Flutter app see identical wording; this is here to show the shape while
 * someone is typing.
 */
function preview(body: string) {
  return body
    .replace(/\{\{([a-z_]+)\}\}/g, (_match, key: string) => SAMPLE[key] ?? '')
    .replace(/ {2,}/g, ' ')
    .trim()
}

function TemplateCard({ slot }: { slot: TemplateSlot }) {
  const [state, formAction, pending] = useActionState<NotificationSettingsState, FormData>(
    saveNotificationTemplate,
    {}
  )
  const [resetState, resetAction] = useActionState<NotificationSettingsState, FormData>(
    resetNotificationTemplate,
    {}
  )
  const [body, setBody] = useState(slot.body)
  useSuccessToast(state)
  useSuccessToast(resetState)

  const seg = smsSegments(body)

  return (
    <form action={formAction} className="flex flex-col gap-3 pt-1">
      <input type="hidden" name="event" value={slot.event} />
      <input type="hidden" name="channel" value="sms" />
      <input type="hidden" name="locale" value={slot.locale} />

      <Label htmlFor={`tpl-${slot.event}`} className="sr-only">
        {EVENT_LABELS[slot.event] ?? slot.event} wording
      </Label>

      <div className="flex flex-wrap gap-1">
        {(VARIABLES[slot.event] ?? []).map((name) => (
          <button
            key={name}
            type="button"
            className="rounded-3xl border px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted"
            onClick={() => setBody((current) => insertPlaceholder(current, `{{${name}}}`).text)}
          >
            {`{{${name}}}`}
          </button>
        ))}
      </div>

      {isInvite(slot.event) ? (
        <p className={appInvitePinOk(body) ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}>
          {appInvitePinOk(body)
            ? `Keep {{pin}} in the text: the member needs it to sign in. ${APP_INVITE_PIN_HINT} Sent from a member’s page with Invite to the app.`
            : `${APP_INVITE_PIN_MESSAGE} ${APP_INVITE_PIN_HINT}`}
        </p>
      ) : null}

      <Textarea
        id={`tpl-${slot.event}`}
        name="body"
        rows={3}
        value={body}
        onChange={(event) => setBody(event.target.value)}
      />
      <FieldError messages={state.fieldErrors?.body} />

      <div className="rounded-md bg-muted/50 p-3 text-sm">
        <div className="text-xs font-medium text-muted-foreground">
          {slot.event.startsWith('visitor_') ? 'A visitor would read' : 'A member would read'}
        </div>
        <div className="mt-1">{preview(body)}</div>
        <div className="mt-2 text-xs text-muted-foreground">
          {body.length} characters, {seg.count} SMS
          {seg.unicode
            ? ` (Nepali text sends as Unicode, so a message is ${seg.perSegment} characters and costs more)`
            : ''}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" variant="outline" size="sm" disabled={pending}>
          {pending ? 'Saving...' : 'Save wording'}
        </Button>
        {slot.templateId ? (
          <Button
            type="submit"
            variant="ghost"
            size="sm"
            formAction={resetAction}
            name="templateId"
            value={slot.templateId}
          >
            Use the standard wording
          </Button>
        ) : null}
        {(SEND_NOW_EVENTS as readonly NotificationEvent[]).includes(slot.event) ? (
          <SendNowDialog
            event={slot.event as SendNowEvent}
            label={EVENT_LABELS[slot.event] ?? slot.event}
            unsaved={body !== slot.body}
          />
        ) : null}
      </div>

      <AuthFormMessage error={state.error ?? resetState.error} />
    </form>
  )
}

export function TemplateEditor({ slots }: { slots: TemplateSlot[] }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-prose text-sm text-muted-foreground">
        Editing a message changes what is queued from now on. Anything already in
        the log keeps the words it was sent with.
      </p>
      <Accordion multiple className="rounded-lg">
        {slots.map((slot) => (
          <AccordionItem key={slot.event} value={slot.event}>
            <AccordionTrigger className="items-center hover:no-underline">
              <span className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-4">
                <span className="flex shrink-0 items-center gap-2 sm:w-56">
                  <span className="font-medium">{EVENT_LABELS[slot.event] ?? slot.event}</span>
                  {slot.templateId ? (
                    <Badge variant="outline" className="font-normal">
                      Yours
                    </Badge>
                  ) : null}
                </span>
                <span className="min-w-0 truncate text-xs font-normal text-muted-foreground">
                  {preview(slot.body) || 'No wording yet'}
                </span>
              </span>
            </AccordionTrigger>
            <AccordionContent keepMounted>
              <TemplateCard slot={slot} />
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </div>
  )
}

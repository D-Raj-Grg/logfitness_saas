'use client'

import Link from 'next/link'
import { unstable_rethrow, useRouter } from 'next/navigation'
import { useActionState, useEffect, useMemo, useState, useTransition } from 'react'
import { toast } from 'sonner'

import {
  createAnnouncement,
  previewAnnouncementAudience,
  testAnnouncement,
  type AnnouncementState,
} from '@/app/(app)/announcements/actions'
import {
  ANNOUNCEMENT_TEMPLATES,
  BRACKETED_PART,
  templatePlaceholders,
  type AnnouncementTemplate,
} from '@/components/announcements/announcement-templates'
import {
  ANY_TIME,
  EXPIRED_CHOICES,
  changeChoice,
  describeExpiredRange,
  pickFromLink,
  pickFromRange,
  resolvePick,
  type ExpiredChoice,
  type ExpiredPick,
} from '@/components/announcements/expired-range'
import { MessagePreview } from '@/components/announcements/message-preview'
import {
  announcementContent,
  beginAttempt,
  confirmRefused,
  confirmSent,
  useSendAttempts,
} from '@/components/announcements/send-attempts'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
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
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useSuccessToast } from '@/hooks/use-success-toast'
import type { AnnouncementAudienceCount } from '@/lib/db/announcements'
import { smsSegments } from '@/lib/notifications/messages'
import type {
  AnnouncementMemberStatus,
  AnnouncementPrefillWho,
} from '@/lib/validation/announcements'

export type ComposerBranch = { id: string; name: string }

const AUDIENCES = [
  { value: 'both', label: 'Members and visitors' },
  { value: 'members', label: 'Members only' },
  { value: 'visitors', label: 'Visitors only' },
] as const

type Audience = (typeof AUDIENCES)[number]['value']

const MEMBER_STATUSES = [
  { value: 'active', label: 'Active' },
  { value: 'expired', label: 'Expired' },
  { value: 'frozen', label: 'Frozen' },
] as const

const VISITOR_WINDOWS = [
  { value: 'all', label: 'Every open visitor' },
  { value: '30', label: 'Visited in the last 30 days' },
  { value: '90', label: 'Visited in the last 90 days' },
  { value: '180', label: 'Visited in the last 6 months' },
] as const

const PRESSED =
  'aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90'

/** Typing "31" is two changes; only the last one is worth a query. */
const COUNT_DELAY_MS = 250

export type ComposerPrefill = {
  who: AnnouncementPrefillWho | null
  audienceUnclear: boolean
  templateId?: string
  /** A branch id, `all`, or empty when somebody still has to pick one. */
  branchId: string
}

/** Who it goes to, as far as a template can set it. An empty audience is one
 * still to be picked. */
type Who = {
  audience: Audience | ''
  statuses: AnnouncementMemberStatus[]
  expired: ExpiredPick
}

const EVERYBODY: Who = { audience: 'both', statuses: [], expired: ANY_TIME }

function templateWho(template: AnnouncementTemplate | undefined): Who | null {
  if (!template?.audience) return null
  return {
    audience: template.audience.audience,
    statuses: template.audience.statuses,
    expired: pickFromRange(template.audience.expired),
  }
}

function isExpiredOnly(audience: Audience | '', statuses: string[]) {
  return audience !== 'visitors' && statuses.length === 1 && statuses[0] === 'expired'
}

/**
 * Sends under an id that belongs to this exact announcement, and never throws
 * the form away: a lost answer comes back as `unsure`, with the draft still on
 * screen and the id kept for the next try.
 */
async function sendOnce(
  _prevState: AnnouncementState,
  formData: FormData
): Promise<AnnouncementState> {
  const attempt = beginAttempt(announcementContent(formData))
  formData.set('requestId', attempt.id)

  let result: AnnouncementState
  try {
    result = await createAnnouncement({}, formData)
  } catch (error) {
    // A redirect (signed out, permission removed) comes before anything is sent.
    try {
      unstable_rethrow(error)
    } catch (redirect) {
      if (!attempt.repeat) confirmRefused(attempt.id)
      throw redirect
    }
    return { unsure: true }
  }

  if (result.success) {
    confirmSent(attempt.id)
    return attempt.repeat
      ? { success: 'Done. It goes out once, even though it was sent twice.' }
      : result
  }
  // A "no" to the second try says nothing certain about the first.
  if (!result.unsure && !attempt.repeat) confirmRefused(attempt.id)
  return result
}

/** The filters as the form sends them. */
function filterFields(filters: {
  audience: Audience
  branchId: string | null
  memberStatuses: AnnouncementMemberStatus[]
  visitorDays: number | null
  expiredMinDays: number | null
  expiredMaxDays: number | null
}): [name: string, value: string][] {
  return [
    ['audience', filters.audience],
    ['branchId', filters.branchId ?? 'all'],
    ['visitorDays', String(filters.visitorDays ?? 'all')],
    ['expiredMinDays', String(filters.expiredMinDays ?? '')],
    ['expiredMaxDays', String(filters.expiredMaxDays ?? '')],
    ...filters.memberStatuses.map((status): [string, string] => ['memberStatuses', status]),
  ]
}

function sameWho(a: Who, b: Who) {
  return (
    a.audience === b.audience &&
    a.statuses.length === b.statuses.length &&
    a.statuses.every((status) => b.statuses.includes(status)) &&
    a.expired.choice === b.expired.choice &&
    (a.expired.choice !== 'custom' ||
      (a.expired.from === b.expired.from && a.expired.to === b.expired.to))
  )
}

export function AnnouncementComposer({
  branches,
  gymName,
  simLeftToday,
  prefill,
}: {
  branches: ComposerBranch[]
  gymName: string
  /** SMS parts the gym's SIM can still send today; null when no modem is online. */
  simLeftToday: number | null
  /** From the link that opened the page. Read once. */
  prefill: ComposerPrefill
}) {
  const router = useRouter()
  const [state, formAction, pending] = useActionState<AnnouncementState, FormData>(
    sendOnce,
    {}
  )

  const [initial] = useState(() => {
    const template = ANNOUNCEMENT_TEMPLATES.find((item) => item.id === prefill.templateId)
    const fromTemplate = templateWho(template)
    // An audience in the link wins, whole: never half the link's and half the
    // template's.
    const fromLink: Who | null = prefill.who
      ? {
          audience: prefill.who.audience,
          statuses: prefill.who.statuses,
          expired: prefill.who.days ? pickFromLink(prefill.who.days) : ANY_TIME,
        }
      : null
    // An audience the link got wrong is not "everybody": it is one to pick.
    const otherwise: Who = prefill.audienceUnclear ? { ...EVERYBODY, audience: '' } : EVERYBODY
    return {
      template,
      who: fromLink ?? fromTemplate ?? otherwise,
      before: !fromLink && fromTemplate ? { who: otherwise, setTo: fromTemplate } : null,
    }
  })

  const [audience, setAudience] = useState<Audience | ''>(initial.who.audience)
  const [statuses, setStatuses] = useState<AnnouncementMemberStatus[]>(initial.who.statuses)
  const [expiredPick, setExpiredPick] = useState<ExpiredPick>(initial.who.expired)
  const [visitorWindow, setVisitorWindow] = useState<string>('all')
  const [branchId, setBranchId] = useState<string>(prefill.branchId)
  const [title, setTitle] = useState(initial.template?.title ?? '')
  const [body, setBody] = useState(initial.template?.body ?? '')
  // A template picked while a message is already written waits here until
  // the desk says to replace it -- their wording is never lost silently.
  const [pendingTemplate, setPendingTemplate] = useState<AnnouncementTemplate | null>(
    null
  )
  // Every template picked in this form, the current one last, so a placeholder
  // from any of them left in the message still blocks the send.
  const [pickedTemplates, setPickedTemplates] = useState<AnnouncementTemplate[]>(
    initial.template ? [initial.template] : []
  )
  const currentTemplate = pickedTemplates.at(-1)
  // The audience as it was before a template chose one, so picking a template
  // that does not (a holiday notice after "Welcome back") puts it back rather
  // than quietly texting only expired members. `setTo` is what the template
  // set, to tell whether the desk changed it since.
  const [beforeTemplate, setBeforeTemplate] = useState<{ who: Who; setTo: Who } | null>(
    initial.before
  )
  const [later, setLater] = useState(false)
  const [scheduledLocal, setScheduledLocal] = useState('')
  const [testPhone, setTestPhone] = useState('')
  const [testing, startTesting] = useTransition()

  useSuccessToast(state)
  const sent = Boolean(state.success)

  // Replace, not push: Back must not land on a form for something already sent.
  useEffect(() => {
    if (sent) router.replace('/announcements')
  }, [sent, router])

  const expiredOnly = isExpiredOnly(audience, statuses)
  const picked = resolvePick(expiredOnly ? expiredPick : ANY_TIME)
  // An empty first box is a range not started yet, not a mistake.
  const customWrong =
    picked.error !== undefined && (expiredPick.from + expiredPick.to).trim() !== ''
  const expiredReady = picked.error === undefined
  const expiredMinDays = picked.range?.min ?? null
  const expiredMaxDays = picked.range?.max ?? null

  // The one description of who gets it. The count is asked with it and the
  // hidden inputs send it, so the two cannot differ. Null while a part of it is
  // still to be picked or a custom range is not a range yet.
  const filters = useMemo(
    () =>
      expiredReady && audience !== '' && branchId !== ''
        ? {
            audience,
            branchId: branchId === 'all' ? null : branchId,
            memberStatuses: audience === 'visitors' ? [] : statuses,
            visitorDays:
              audience === 'members' || visitorWindow === 'all' ? null : Number(visitorWindow),
            expiredMinDays,
            expiredMaxDays,
          }
        : null,
    [
      audience,
      branchId,
      statuses,
      visitorWindow,
      expiredReady,
      expiredMinDays,
      expiredMaxDays,
    ]
  )

  // An answer is kept with the filters it was asked for. The moment any filter
  // moves it no longer matches, and there is no number to send on until the
  // new one is in.
  const [counted, setCounted] = useState<{
    filters: typeof filters
    count?: AnnouncementAudienceCount
    error?: string
  } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!filters) return
    let current = true

    const timer = setTimeout(async () => {
      try {
        const result = await previewAnnouncementAudience(filters)
        if (current) setCounted({ filters, count: result.count, error: result.error })
      } catch (error) {
        // A redirect (signed out, permission removed) is not a failure.
        unstable_rethrow(error)
        if (current) setCounted({ filters, error: 'Could not count who gets it.' })
      }
    }, COUNT_DELAY_MS)

    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [filters, attempt])

  const answer = filters && counted?.filters === filters ? counted : null
  const count = answer?.count ?? null

  const segments = smsSegments(body)

  // What the send will cost, in the unit gyms actually buy: a Devanagari
  // message is three segments where an English one is one.
  const messageCount = count ? count.reachable * segments.count : 0

  // A `datetime-local` value has no zone. Sent as-is it would be read as UTC,
  // which in Kathmandu is 5h45m wrong -- so it is turned into a real instant
  // in the browser's zone, which is the one the desk is standing in.
  const scheduledIso = useMemo(() => {
    if (!later || !scheduledLocal) return ''
    const when = new Date(scheduledLocal)
    return Number.isNaN(when.getTime()) ? '' : when.toISOString()
  }, [later, scheduledLocal])

  // A template's own placeholder ("[date]") still in the message blocks the
  // send; any other [bracket] -- a sample value, or one typed on purpose --
  // only warns.
  const unfilled = useMemo(
    () =>
      pickedTemplates.some((template) =>
        templatePlaceholders(template).some((part) => body.includes(part))
      ),
    [pickedTemplates, body]
  )
  const bracketed = !unfilled && BRACKETED_PART.test(body)

  function setWho(who: Who) {
    setAudience(who.audience)
    setStatuses(who.statuses)
    setExpiredPick(who.expired)
  }

  // Days since a plan ended belong to expired members alone, so moving off
  // them drops the days rather than keeping them out of sight.
  function changeAudience(next: Audience) {
    setAudience(next)
    if (!isExpiredOnly(next, statuses)) setExpiredPick(ANY_TIME)
  }

  function changeStatuses(next: AnnouncementMemberStatus[]) {
    setStatuses(next)
    if (!isExpiredOnly(audience, next)) setExpiredPick(ANY_TIME)
  }

  function applyTemplate(template: AnnouncementTemplate) {
    setTitle(template.title)
    setBody(template.body)
    setPendingTemplate(null)
    setPickedTemplates((all) => [...all.filter((item) => item.id !== template.id), template])

    const current: Who = { audience, statuses, expired: expiredPick }
    const next = templateWho(template)

    if (next) {
      // Remember only the desk's own choice, not one a template already set. If
      // they changed what the template set, what is there now is their choice.
      const untouched = beforeTemplate !== null && sameWho(current, beforeTemplate.setTo)
      setBeforeTemplate({ who: untouched ? beforeTemplate.who : current, setTo: next })
      setWho(next)
      const range = describeExpiredRange(
        template.audience?.expired?.min,
        template.audience?.expired?.max
      )
      toast.info(
        `Set to expired members only${range ? `, ${range}` : ''}. You can change it under Who.`
      )
      return
    }

    if (beforeTemplate) {
      setBeforeTemplate(null)
      // Changed by hand since? Then it is the desk's choice -- leave it.
      if (sameWho(current, beforeTemplate.setTo)) {
        const label = AUDIENCES.find((item) => item.value === beforeTemplate.who.audience)?.label
        setWho(beforeTemplate.who)
        toast.info(
          label
            ? `Send to is back to ${label.toLowerCase()}. You can change it under Who.`
            : 'Pick who gets it under Who.'
        )
      }
    }
  }

  function pickTemplate(template: AnnouncementTemplate) {
    const written = body.trim()
    const isTemplate = ANNOUNCEMENT_TEMPLATES.some((item) => item.body === written)
    if (written && !isTemplate) {
      setPendingTemplate(template)
      return
    }
    applyTemplate(template)
  }

  // Sends that never got an answer. The same announcement again is safe, the
  // database knows its id. A different one is a second text to people who may
  // already have the first, so somebody has to say that is meant.
  const attempts = useSendAttempts()
  const content = useMemo(() => {
    if (!filters) return null
    const form = new FormData()
    form.set('title', title)
    form.set('body', body)
    for (const [name, value] of filterFields(filters)) form.append(name, value)
    form.set('scheduledFor', scheduledIso)
    return announcementContent(form)
  }, [filters, title, body, scheduledIso])
  const unanswered =
    !pending && !sent
      ? attempts.filter((item) => item.status === 'unknown' && !item.acknowledged)
      : []
  const isRetry = attempts.some((item) => item.status === 'unknown' && item.content === content)
  const [confirmedContent, setConfirmedContent] = useState<string | null>(null)
  const confirmed = content !== null && confirmedContent === content
  const needsConfirm = unanswered.length > 0 && !isRetry

  const blocked =
    pending ||
    sent ||
    (needsConfirm && !confirmed) ||
    !count ||
    count.reachable === 0 ||
    unfilled ||
    body.trim().length === 0 ||
    (later && scheduledIso === '')

  return (
    <form
      action={formAction}
      // Enter in a one-line box would press Send, and Send texts everybody.
      onKeyDown={(event) => {
        if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
          event.preventDefault()
        }
      }}
      className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start"
    >
      {filters
        ? filterFields(filters).map(([name, value]) => (
            <input key={`${name}:${value}`} type="hidden" name={name} value={value} />
          ))
        : null}
      <input type="hidden" name="scheduledFor" value={scheduledIso} />

      <div className="flex min-w-0 flex-col gap-6">
        <Card>
          <CardHeader>
            <CardTitle role="heading" aria-level={2}>
              Who
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor="announcement-audience">Send to</Label>
                <Select
                  value={audience || null}
                  onValueChange={(value) => {
                    if (value) changeAudience(value as Audience)
                  }}
                >
                  <SelectTrigger id="announcement-audience">
                    <SelectValue>
                      {AUDIENCES.find((item) => item.value === audience)?.label ?? 'Choose who'}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {AUDIENCES.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldError messages={state.fieldErrors?.audience} />
              </div>

              {branches.length > 1 || prefill.branchId === '' ? (
                <div className="flex flex-col gap-2">
                  <Label htmlFor="announcement-branch">Branch</Label>
                  <Select
                    value={branchId || null}
                    onValueChange={(value) => {
                      if (value) setBranchId(value)
                    }}
                  >
                    <SelectTrigger id="announcement-branch">
                      <SelectValue>
                        {branchId === 'all'
                          ? 'Every branch'
                          : (branches.find((item) => item.id === branchId)?.name ??
                            'Choose a branch')}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Every branch</SelectItem>
                      {branches.map((branch) => (
                        <SelectItem key={branch.id} value={branch.id}>
                          {branch.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              ) : null}
            </div>

            {audience !== 'visitors' ? (
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">Members</span>
                <div className="flex flex-wrap gap-4" role="group" aria-label="Members">
                  {MEMBER_STATUSES.map((status) => (
                    <label
                      key={status.value}
                      className="flex items-center gap-2 text-sm"
                      htmlFor={`announcement-status-${status.value}`}
                    >
                      <Checkbox
                        id={`announcement-status-${status.value}`}
                        checked={statuses.includes(status.value)}
                        onCheckedChange={(checked) =>
                          changeStatuses(
                            checked
                              ? [...statuses, status.value]
                              : statuses.filter((item) => item !== status.value)
                          )
                        }
                      />
                      {status.label}
                    </label>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground">
                  None ticked means everyone who has not left. Members who opted out of
                  messages are never included.
                </p>
                <FieldError messages={state.fieldErrors?.memberStatuses} />
              </div>
            ) : null}

            {expiredOnly ? (
              <div className="flex flex-col gap-2">
                <span className="text-sm font-medium">Plan ended</span>
                <ToggleGroup
                  variant="outline"
                  size="sm"
                  spacing={1}
                  className="flex-wrap"
                  aria-label="Plan ended"
                  value={[expiredPick.choice]}
                  onValueChange={(values) => {
                    const next = values[0] as ExpiredChoice | undefined
                    // Pressing the picked one again keeps it.
                    if (next) setExpiredPick(changeChoice(expiredPick, next))
                  }}
                >
                  {EXPIRED_CHOICES.map((option) => (
                    <ToggleGroupItem key={option.value} value={option.value} className={PRESSED}>
                      {option.label}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                {expiredPick.choice === 'custom' ? (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <Label htmlFor="announcement-expired-from">From</Label>
                      <Input
                        id="announcement-expired-from"
                        inputMode="numeric"
                        maxLength={4}
                        className="w-20"
                        value={expiredPick.from}
                        onChange={(item) =>
                          setExpiredPick({ ...expiredPick, from: item.target.value })
                        }
                        aria-invalid={customWrong || undefined}
                        aria-describedby="announcement-expired-note"
                      />
                      <Label htmlFor="announcement-expired-to">to</Label>
                      <Input
                        id="announcement-expired-to"
                        inputMode="numeric"
                        maxLength={4}
                        className="w-20"
                        value={expiredPick.to}
                        onChange={(item) =>
                          setExpiredPick({ ...expiredPick, to: item.target.value })
                        }
                        aria-invalid={customWrong || undefined}
                        aria-describedby="announcement-expired-note"
                      />
                      <span>days ago</span>
                    </div>
                    <p
                      id="announcement-expired-note"
                      className={
                        customWrong ? 'text-sm text-destructive' : 'text-xs text-muted-foreground'
                      }
                    >
                      {customWrong
                        ? picked.error
                        : 'Leave the second box empty for that many days or more.'}
                    </p>
                  </div>
                ) : null}
                <FieldError
                  messages={state.fieldErrors?.expiredMinDays ?? state.fieldErrors?.expiredMaxDays}
                />
              </div>
            ) : null}

            {audience !== 'members' ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor="announcement-visitors">Visitors</Label>
                <Select
                  value={visitorWindow}
                  onValueChange={(value) => setVisitorWindow(String(value))}
                >
                  <SelectTrigger id="announcement-visitors">
                    <SelectValue>
                      {VISITOR_WINDOWS.find((item) => item.value === visitorWindow)?.label}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {VISITOR_WINDOWS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">
                  Walk-ins marked “not joining” are never included, and one who has since
                  joined is counted once, as a member.
                </p>
              </div>
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle role="heading" aria-level={2}>
              Message
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">Start from a template</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Message templates">
                {ANNOUNCEMENT_TEMPLATES.map((template) => (
                  <Button
                    key={template.id}
                    type="button"
                    size="xs"
                    aria-pressed={body === template.body}
                    variant={body === template.body ? 'secondary' : 'outline'}
                    onClick={() => pickTemplate(template)}
                  >
                    {template.label}
                  </Button>
                ))}
              </div>
              {pendingTemplate ? (
                <div
                  role="status"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 px-3 py-2 text-sm"
                >
                  <span>Replace your message with “{pendingTemplate.label}”?</span>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      onClick={() => setPendingTemplate(null)}
                    >
                      Keep mine
                    </Button>
                    <Button type="button" size="xs" onClick={() => applyTemplate(pendingTemplate)}>
                      Replace
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="announcement-title">Title</Label>
              <Input
                id="announcement-title"
                name="title"
                maxLength={120}
                value={title}
                onChange={(item) => setTitle(item.target.value)}
                placeholder="Closed for Vishwakarma Puja"
                required
              />
              <FieldError messages={state.fieldErrors?.title} />
              <p className="text-xs text-muted-foreground">
                For your own log. It is not part of the SMS.
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between gap-2">
                <Label htmlFor="announcement-body">Message</Label>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {body.length} characters · {segments.count} SMS
                  {segments.unicode ? ' (Nepali)' : ''}
                </span>
              </div>
              <Textarea
                id="announcement-body"
                name="body"
                rows={5}
                maxLength={1000}
                value={body}
                onChange={(item) => setBody(item.target.value)}
                placeholder="The gym is closed tomorrow for Vishwakarma Puja. We reopen at 6am on Thursday."
              />
              <FieldError messages={state.fieldErrors?.body} />
              {unfilled ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  Fill in the parts in [brackets] before you send.
                </p>
              ) : bracketed ? (
                <p className="text-xs text-amber-700 dark:text-amber-400">
                  The [brackets] will be sent as written. Fill them in if they are meant to be.
                </p>
              ) : null}
              {currentTemplate?.offer && body.trim().length > 0 ? (
                <p className="text-xs text-muted-foreground">
                  The discount is not automatic. When they renew, the desk types it in the
                  Discount box.
                </p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                Sent as written. <code>{'{{name}}'}</code>, <code>{'{{gym_name}}'}</code> and{' '}
                <code>{'{{branch_name}}'}</code> are filled in per person.
              </p>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle role="heading" aria-level={2}>
              When
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-sm" htmlFor="announcement-later">
                <Checkbox
                  id="announcement-later"
                  checked={later}
                  onCheckedChange={(checked) => setLater(Boolean(checked))}
                />
                Send it later
              </label>
              {later ? (
                <Input
                  type="datetime-local"
                  value={scheduledLocal}
                  onChange={(item) => setScheduledLocal(item.target.value)}
                  aria-label="When to send"
                />
              ) : null}
              <FieldError messages={state.fieldErrors?.scheduledFor} />
            </div>
          </CardContent>
        </Card>
      </div>

      {/* On a phone this wrapper is not a box at all, so the Send bar sticks to
          the bottom of the screen for the whole form rather than only for this
          column. On a wide screen the column sticks and scrolls its middle if
          the window is short, with Send always in view. */}
      <div className="contents lg:sticky lg:top-6 lg:flex lg:max-h-[calc(100dvh-3rem)] lg:flex-col lg:gap-4">
        <div className="flex min-w-0 flex-col gap-4 lg:min-h-0 lg:overflow-y-auto">
          <MessagePreview
            title={title}
            body={body}
            gymName={gymName}
            branchName={
              branches.find((item) => item.id === branchId)?.name ?? branches[0]?.name ?? gymName
            }
          />

          {/* The number, in the unit the gym pays in. Shown before the button
              rather than after the send, because this is the only moment it can
              still be changed. */}
          <div className="min-h-20 rounded-md border bg-muted/40 p-3 text-sm" role="status">
            {!filters ? (
              <span className="text-muted-foreground">
                {audience === ''
                  ? 'Choose who to send to, to see how many people get it.'
                  : branchId === ''
                    ? 'The link named a branch you do not have. Choose one to see how many people get it.'
                    : 'Fill in the days under “Plan ended” to see how many people get it.'}
              </span>
            ) : !answer ? (
              <span className="text-muted-foreground">Counting…</span>
            ) : count ? (
              <div className="flex flex-col gap-1">
                <span className="font-medium tabular-nums">
                  {count.reachable} {count.reachable === 1 ? 'person' : 'people'} will be
                  texted
                  {body.length > 0 ? ` · about ${messageCount} SMS credits` : ''}
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {count.members} member{count.members === 1 ? '' : 's'} · {count.visitors}{' '}
                  visitor{count.visitors === 1 ? '' : 's'}
                  {count.unusable > 0
                    ? ` · ${count.unusable} with no usable number, logged as not sent`
                    : ''}
                </span>
                {simLeftToday !== null ? (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    Sends via SIM first (about {simLeftToday} left today), the rest via the
                    gateway.
                  </span>
                ) : null}
              </div>
            ) : (
              <div className="flex flex-col items-start gap-2">
                <span className="text-destructive">
                  {answer.error ?? 'Could not count who gets it.'}
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => {
                    setCounted(null)
                    setAttempt((value) => value + 1)
                  }}
                >
                  Count again
                </Button>
              </div>
            )}
          </div>

          {/* Send one to yourself before four hundred. The things that go wrong
              with a broadcast -- a variable that renders empty, a Nepali sentence
              that arrives as three messages, a sender ID the operator never
              registered -- are all obvious on a handset and invisible here. Not a
              nested form: a button that calls the action directly, because the
              composer is already a form. */}
          <div className="flex flex-col gap-2 rounded-md border border-dashed p-3">
            <Label htmlFor="announcement-test">Try it on one number first</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                id="announcement-test"
                type="tel"
                inputMode="tel"
                className="min-w-0 flex-1"
                value={testPhone}
                onChange={(item) => setTestPhone(item.target.value)}
                placeholder="98XXXXXXXX"
                aria-label="Number to send the test to"
              />
              <Button
                type="button"
                variant="outline"
                disabled={
                  testing || unfilled || body.trim().length === 0 || testPhone.trim().length === 0
                }
                onClick={() =>
                  startTesting(async () => {
                    let result: AnnouncementState
                    try {
                      result = await testAnnouncement({
                        body,
                        to: testPhone,
                        title: title.trim() || undefined,
                      })
                    } catch (error) {
                      unstable_rethrow(error)
                      toast.error('No answer came back. Check that phone before you try again.')
                      return
                    }
                    if (result.error) toast.error(result.error)
                    if (result.success) toast.success(result.success)
                  })
                }
              >
                {testing ? 'Sending…' : 'Send test'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              One SMS, worded exactly as it will go out, with your own name standing in
              for the recipient’s. It costs a credit and is not part of the announcement.
            </p>
          </div>
        </div>

        <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex shrink-0 flex-col gap-2 border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:static lg:m-0 lg:border-0 lg:p-0">
          <AuthFormMessage
            error={
              state.error ?? (state.fieldErrors ? 'Check the parts marked in red.' : undefined)
            }
          />
          {unanswered.length > 0 ? (
            <div
              role="alert"
              className="flex flex-col gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm"
            >
              <p>
                We did not hear back from the last send. It may already have gone out.{' '}
                {/* A new tab, so the message stays on screen here. */}
                <Link
                  href="/announcements"
                  target="_blank"
                  rel="noopener"
                  className="font-medium underline underline-offset-2"
                >
                  Check Announcements
                </Link>
                {isRetry ? '. Sending this same message again will not text anybody twice.' : '.'}
              </p>
              {needsConfirm ? (
                <label className="flex items-start gap-2" htmlFor="announcement-send-anyway">
                  <Checkbox
                    id="announcement-send-anyway"
                    className="mt-0.5"
                    checked={confirmed}
                    onCheckedChange={(checked) =>
                      setConfirmedContent(checked ? content : null)
                    }
                  />
                  This is a different message. Send it even if people already got the last one.
                </label>
              ) : null}
            </div>
          ) : null}
          <Button type="submit" size="lg" className="w-full" disabled={blocked}>
            {pending || sent
              ? 'Queueing…'
              : filters && !answer
                ? 'Counting…'
                : later
                  ? 'Schedule it'
                  : count
                    ? `Send to ${count.reachable}`
                    : 'Send'}
          </Button>
        </div>
      </div>
    </form>
  )
}

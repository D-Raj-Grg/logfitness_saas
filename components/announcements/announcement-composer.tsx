'use client'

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
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
import { useSuccessToast } from '@/hooks/use-success-toast'
import { smsSegments } from '@/lib/notifications/messages'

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

export function NewAnnouncementButton({
  branches,
  simLeftToday = null,
}: {
  branches: ComposerBranch[]
  /** SMS parts the gym's SIM can still send today; null when no modem is online. */
  simLeftToday?: number | null
}) {
  const [open, setOpen] = useState(false)
  // Keyed so a second announcement starts blank rather than carrying the
  // first one's wording and filters.
  const [instance, setInstance] = useState(0)

  return (
    <>
      <Button
        onClick={() => {
          setInstance((value) => value + 1)
          setOpen(true)
        }}
      >
        New announcement
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        {/* A flex column that scrolls its middle: the header and the Send
            button stay on screen however long the form gets. */}
        <DialogContent
          className="max-h-[calc(100dvh-1rem)] max-w-[calc(100%-1rem)] sm:max-h-[calc(100dvh-2rem)] sm:max-w-2xl"
          bodyClassName="flex flex-col gap-0 overflow-hidden p-0"
        >
          <DialogHeader className="px-4 pt-5 pr-14 pb-4 sm:px-6 sm:pt-6">
            <DialogTitle>Announce something</DialogTitle>
            <DialogDescription>
              One SMS to everybody you pick. Sent now, or held until a date you set.
            </DialogDescription>
          </DialogHeader>
          {open ? (
            <AnnouncementForm
              key={instance}
              branches={branches}
              simLeftToday={simLeftToday}
              onSent={() => setOpen(false)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}

function AnnouncementForm({
  branches,
  simLeftToday,
  onSent,
}: {
  branches: ComposerBranch[]
  simLeftToday: number | null
  onSent: () => void
}) {
  const [state, formAction, pending] = useActionState<AnnouncementState, FormData>(
    createAnnouncement,
    {}
  )

  const [audience, setAudience] = useState<Audience>('both')
  const [branchId, setBranchId] = useState<string>('all')
  const [statuses, setStatuses] = useState<string[]>([])
  const [visitorWindow, setVisitorWindow] = useState<string>('all')
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  // A template picked while a message is already written waits here until
  // the desk says to replace it -- their wording is never lost silently.
  const [pendingTemplate, setPendingTemplate] = useState<AnnouncementTemplate | null>(
    null
  )
  // Every template picked in this form, so a placeholder from any of them
  // left in the message still blocks the send.
  const [pickedTemplates, setPickedTemplates] = useState<AnnouncementTemplate[]>([])
  // The audience as it was before a template chose one, so picking a template
  // that does not (a holiday notice after "Welcome back") puts it back rather
  // than quietly texting only expired members.
  const [audienceBeforeTemplate, setAudienceBeforeTemplate] = useState<{
    audience: Audience
    statuses: string[]
    /** What the template set it to, to tell whether the desk changed it since. */
    setTo: { audience: Audience; statuses: string[] }
  } | null>(null)
  const [later, setLater] = useState(false)
  const [scheduledLocal, setScheduledLocal] = useState('')
  const [testPhone, setTestPhone] = useState('')
  const [testing, startTesting] = useTransition()

  const [count, setCount] = useState<{
    total: number
    reachable: number
    unusable: number
    members: number
    visitors: number
  } | null>(null)
  const [countError, setCountError] = useState<string | null>(null)
  const [counting, startCounting] = useTransition()

  // Before the effect that closes the dialog and unmounts this form.
  useSuccessToast(state)

  useEffect(() => {
    if (state.success) onSent()
  }, [state.success, onSent])

  // The recipient count, refetched whenever a filter moves. It is the same
  // function the send uses to build the audience, so the number above the
  // button is the number of messages that will be written.
  useEffect(() => {
    let current = true

    startCounting(async () => {
      const result = await previewAnnouncementAudience({
        audience,
        branchId: branchId === 'all' ? null : branchId,
        memberStatuses: audience === 'visitors' ? [] : statuses,
        visitorDays:
          audience === 'members' || visitorWindow === 'all' ? null : Number(visitorWindow),
      })
      if (!current) return

      if (result.error) {
        setCountError(result.error)
        setCount(null)
        return
      }
      setCountError(null)
      setCount(result.count ?? null)
    })

    return () => {
      current = false
    }
  }, [audience, branchId, statuses, visitorWindow])

  const segments = smsSegments(body)

  // What the send will cost, in the unit gyms actually buy: a Devanagari
  // message is three segments where an English one is one.
  const messageCount = useMemo(
    () => (count ? count.reachable * segments.count : 0),
    [count, segments.count]
  )

  // A `datetime-local` value has no zone. Sent as-is it would be read as UTC,
  // which in Kathmandu is 5h45m wrong -- so it is turned into a real instant
  // in the browser's zone, which is the one the desk is standing in.
  const scheduledIso = useMemo(() => {
    if (!later || !scheduledLocal) return ''
    const when = new Date(scheduledLocal)
    return Number.isNaN(when.getTime()) ? '' : when.toISOString()
  }, [later, scheduledLocal])

  const nothingToSend = count !== null && count.reachable === 0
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

  function applyTemplate(template: AnnouncementTemplate) {
    setTitle(template.title)
    setBody(template.body)
    setPendingTemplate(null)
    setPickedTemplates((picked) =>
      picked.some((item) => item.id === template.id) ? picked : [...picked, template]
    )

    if (template.audience) {
      // Remember only the desk's own choice, not one a template already set.
      const before = audienceBeforeTemplate ?? { audience, statuses }
      setAudienceBeforeTemplate({
        audience: before.audience,
        statuses: before.statuses,
        setTo: template.audience,
      })
      setAudience(template.audience.audience)
      setStatuses(template.audience.statuses)
      toast.info('Set to expired members only. You can change it below.')
      return
    }

    if (audienceBeforeTemplate) {
      setAudienceBeforeTemplate(null)
      // Changed by hand since? Then it is the desk's choice -- leave it.
      const { setTo } = audienceBeforeTemplate
      const untouched =
        audience === setTo.audience &&
        statuses.length === setTo.statuses.length &&
        statuses.every((status) => setTo.statuses.includes(status))
      if (untouched) {
        const label =
          AUDIENCES.find((item) => item.value === audienceBeforeTemplate.audience)?.label ??
          'what it was'
        setAudience(audienceBeforeTemplate.audience)
        setStatuses(audienceBeforeTemplate.statuses)
        toast.info(`Send to is back to ${label.toLowerCase()}. You can change it below.`)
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

  return (
    <form action={formAction} className="flex min-h-0 flex-1 flex-col">
      <input type="hidden" name="audience" value={audience} />
      <input type="hidden" name="branchId" value={branchId} />
      <input
        type="hidden"
        name="visitorDays"
        value={audience === 'members' ? 'all' : visitorWindow}
      />
      {audience !== 'visitors'
        ? statuses.map((status) => (
            <input key={status} type="hidden" name="memberStatuses" value={status} />
          ))
        : null}
      <input type="hidden" name="scheduledFor" value={scheduledIso} />

      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-6">
        <div className="flex flex-col gap-2">
          <span className="text-sm font-medium">Start from a template</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Message templates">
            {ANNOUNCEMENT_TEMPLATES.map((template) => (
              <Button
                key={template.id}
                type="button"
                size="xs"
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

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="announcement-audience">Send to</Label>
            <Select
              value={audience}
              onValueChange={(value) => setAudience(String(value) as Audience)}
            >
              <SelectTrigger id="announcement-audience">
                <SelectValue>
                  {AUDIENCES.find((item) => item.value === audience)?.label}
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

          {branches.length > 1 ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="announcement-branch">Branch</Label>
              <Select value={branchId} onValueChange={(value) => setBranchId(String(value))}>
                <SelectTrigger id="announcement-branch">
                  <SelectValue>
                    {branchId === 'all'
                      ? 'Every branch'
                      : (branches.find((item) => item.id === branchId)?.name ?? 'Every branch')}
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
            <Label>Members</Label>
            <div className="flex flex-wrap gap-4">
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
                      setStatuses((current) =>
                        checked
                          ? [...current, status.value]
                          : current.filter((item) => item !== status.value)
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
          <p className="text-xs text-muted-foreground">
            Sent as written. <code>{'{{name}}'}</code>, <code>{'{{gym_name}}'}</code> and{' '}
            <code>{'{{branch_name}}'}</code> are filled in per person.
          </p>
        </div>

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

        {/* The number, in the unit the gym pays in. Shown before the button
            rather than after the send, because this is the only moment it can
            still be changed. */}
        <div className="rounded-md border bg-muted/40 p-3 text-sm">
          {counting && !count ? (
            <span className="text-muted-foreground">Counting…</span>
          ) : countError ? (
            <span className="text-destructive">{countError}</span>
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
          ) : null}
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
                  const result = await testAnnouncement({
                    body,
                    to: testPhone,
                    title: undefined,
                  })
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

      <div className="flex flex-col gap-3 border-t px-4 py-4 sm:px-6">
        <AuthFormMessage error={state.error ?? undefined} />

        <DialogFooter>
          <Button
            type="submit"
            disabled={
              pending ||
              nothingToSend ||
              unfilled ||
              body.trim().length === 0 ||
              (later && scheduledIso === '')
            }
          >
            {pending
              ? 'Queueing…'
              : later
                ? 'Schedule it'
                : `Send to ${count?.reachable ?? 0}`}
          </Button>
        </DialogFooter>
      </div>
    </form>
  )
}

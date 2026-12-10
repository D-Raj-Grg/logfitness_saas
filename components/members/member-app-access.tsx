'use client'

import { useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { Smartphone, TriangleAlert, Users } from 'lucide-react'
import { toast } from 'sonner'

import {
  appInviteBulkCount,
  inviteMemberToApp,
  inviteMembersToAppBulk,
  previewAppInvite,
  previewAppReminder,
} from '@/app/(app)/members/app-invite-actions'
import { AuthFormMessage } from '@/components/auth/auth-form-message'
import { AccessRow, type AccessTone } from '@/components/members/access-row'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { qrMatrix, qrRuns } from '@/lib/cards/card-qr'
import type { AppInviteBulkCount, AppInvitePreview } from '@/lib/db/app-invite'
import { formatDate } from '@/lib/format'
import { smsSegments } from '@/lib/notifications/messages'
import { insertPlaceholder as placeToken } from '@/lib/notifications/placeholders'
import {
  APP_INVITE_PIN_HINT,
  APP_INVITE_PIN_MESSAGE,
  appInvitePinOk,
} from '@/lib/validation/notifications'
import {
  APP_INVITE_CUSTOM_MAX,
  type AppInviteAudience,
  type AppInviteFormat,
} from '@/lib/validation/members'

type Channel = 'sms' | 'email'

const FORMATS: { value: AppInviteFormat; label: string }[] = [
  { value: 'page', label: 'Download page' },
  { value: 'ios', label: 'iPhone link' },
  { value: 'android', label: 'Android link' },
  { value: 'custom', label: 'Custom' },
]

const PLACEHOLDERS = [
  'first_name',
  'member_name',
  'gym_name',
  'login_id',
  'pin',
  'app_link',
  'ios_link',
  'android_link',
]

const MASKED_PIN = '••••••'

const PRESSED =
  'aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90'

/** A small QR of the download link, drawn as SVG from the card designer's encoder. */
function LinkQr({ link }: { link: string }) {
  const matrix = useMemo(() => {
    try {
      return qrMatrix(link)
    } catch {
      return null
    }
  }, [link])
  if (!matrix) return null
  const size = matrix.size + 4
  return (
    <svg
      viewBox={`-2 -2 ${size} ${size}`}
      className="size-28 shrink-0 rounded-md bg-white"
      shapeRendering="crispEdges"
      role="img"
      aria-label={`QR code for ${link}`}
    >
      <rect x={-2} y={-2} width={size} height={size} fill="#fff" />
      {qrRuns(matrix).map(([row, col, len]) => (
        <rect key={`${row}-${col}`} x={col} y={row} width={len} height={1} fill="#000" />
      ))}
    </svg>
  )
}

/**
 * The member's "Mobile app" row and its invite dialog. Inviting makes a new
 * PIN in the database and queues a message with the download link, the
 * member's card no / phone and that PIN; nothing here ever sees the PIN.
 *
 * accepted_at + auth_user_id is the old email sign-up, kept as "active" for
 * members who linked an account that way.
 */
export function MemberAppAccess({
  memberId,
  appInvitedAt,
  appInvitedVia,
  appFirstLoginAt,
  acceptedAt,
  hasAuthUser,
}: {
  memberId: string
  appInvitedAt: string | null
  appInvitedVia: string | null
  appFirstLoginAt: string | null
  acceptedAt: string | null
  hasAuthUser: boolean
}) {
  const [open, setOpen] = useState(false)

  const legacyActive = hasAuthUser && Boolean(acceptedAt)
  const active = Boolean(appFirstLoginAt) || legacyActive
  const invited = Boolean(appInvitedAt)

  let tone: AccessTone = 'idle'
  let status = 'Not invited yet'
  if (appFirstLoginAt) {
    tone = 'ok'
    status = `Signed in to the app ${formatDate(appFirstLoginAt)}`
  } else if (legacyActive && acceptedAt) {
    tone = 'ok'
    status = `Active since ${formatDate(acceptedAt)}`
  } else if (appInvitedAt) {
    tone = 'warn'
    status = `Invited ${formatDate(appInvitedAt)}${
      appInvitedVia === 'sms' ? ' by SMS' : appInvitedVia === 'email' ? ' by email' : ''
    }`
  }

  return (
    <AccessRow icon={Smartphone} title="Mobile app" tone={tone} status={status}>
      <Button
        type="button"
        variant={active ? 'ghost' : 'outline'}
        size="sm"
        onClick={() => setOpen(true)}
      >
        {active || invited ? 'Send new invite' : 'Invite to the app'}
      </Button>
      {open ? <InviteDialog memberId={memberId} onClose={() => setOpen(false)} /> : null}
    </AccessRow>
  )
}

const AUDIENCES: { value: AppInviteAudience; label: string }[] = [
  { value: 'not_on_app', label: 'Not on the app yet' },
  { value: 'never_invited', label: 'Never invited' },
  { value: 'invited_waiting', label: 'Invited, not signed in' },
  { value: 'quiet', label: 'Not opened in 30 days' },
  { value: 'all_active', label: 'All active' },
]

type Kind = 'reminder' | 'invite'

const KINDS: { value: Kind; label: string }[] = [
  { value: 'reminder', label: 'Reminder, keeps PIN' },
  { value: 'invite', label: 'Invite with new PIN' },
]

const GAPS = [
  { value: '0', label: 'No gap' },
  { value: '1', label: '1 day' },
  { value: '3', label: '3 days' },
  { value: '7', label: '7 days' },
  { value: '30', label: '30 days' },
]

const BATCHES = [
  { value: 'all', label: 'All' },
  { value: '25', label: '25' },
  { value: '50', label: '50' },
  { value: '100', label: '100' },
]

/** Same words the database uses when no text is given. */
const REMINDER_TEXT =
  'Hi {{first_name}}, have you tried the {{gym_name}} app? {{app_link}} Sign in with {{login_id}} and your PIN. Forgot it? Tap Forgot PIN.'

/** One row of single-choice buttons. */
function Pick<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { value: T; label: string }[]
  value: T
  onChange: (next: T) => void
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label>{label}</Label>
      <ToggleGroup
        variant="outline"
        spacing={1}
        value={[value]}
        aria-label={label}
        className="flex-wrap"
        onValueChange={(values) => {
          const next = values[0] as T | undefined
          if (next && next !== value) onChange(next)
        }}
      >
        {options.map((item) => (
          <ToggleGroupItem key={item.value} value={item.value} className={PRESSED}>
            {item.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  )
}

type BulkProps = {
  audience: AppInviteAudience
  onAudienceChange: (next: AppInviteAudience) => void
  count: AppInviteBulkCount | null
  countError: string | null
  kind: Kind
  onKindChange: (next: Kind) => void
  gap: string
  onGapChange: (next: string) => void
  batch: string
  onBatchChange: (next: string) => void
  onChannelChange: (next: Channel) => void
}

/** Members page: invite many active members at once (owners and managers). */
export function BulkAppInvite() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <Users />
        Invite to app
      </Button>
      {open ? <BulkInviteDialog onClose={() => setOpen(false)} /> : null}
    </>
  )
}

function BulkInviteDialog({ onClose }: { onClose: () => void }) {
  const [audience, setAudience] = useState<AppInviteAudience>('not_on_app')
  const [channel, setChannel] = useState<Channel>('sms')
  const [kind, setKind] = useState<Kind>('invite')
  const [gap, setGap] = useState('7')
  const [batch, setBatch] = useState('all')
  const [counted, setCounted] = useState<{
    key: string
    count: AppInviteBulkCount | null
    error: string | null
  } | null>(null)
  const key = JSON.stringify([audience, channel, gap, kind])
  const current = counted?.key === key ? counted : null
  const seq = useRef(0)

  useEffect(() => {
    const id = ++seq.current
    void appInviteBulkCount({
      audience,
      channel,
      gapDays: Number(gap),
      reminder: kind === 'reminder',
    }).then((result) => {
      if (id !== seq.current) return
      setCounted({
        key: JSON.stringify([audience, channel, gap, kind]),
        count: result.ok ? result.count : null,
        error: result.ok ? null : result.error,
      })
    })
  }, [audience, channel, gap, kind])

  return (
    <InviteDialog
      memberId={current?.count?.sample_member_id ?? null}
      onClose={onClose}
      bulk={{
        audience,
        onAudienceChange: (next) => {
          setAudience(next)
          // People already invited or using the app keep their PIN unless asked.
          setKind(next === 'not_on_app' || next === 'never_invited' ? 'invite' : 'reminder')
        },
        kind,
        onKindChange: setKind,
        gap,
        onGapChange: setGap,
        batch,
        onBatchChange: setBatch,
        count: current?.count ?? null,
        countError: current?.error ?? null,
        onChannelChange: setChannel,
      }}
    />
  )
}

function InviteDialog({
  memberId,
  onClose,
  bulk,
}: {
  memberId: string | null
  onClose: () => void
  bulk?: BulkProps
}) {
  const [format, setFormat] = useState<AppInviteFormat>('page')
  const [channel, setChannel] = useState<Channel>('sms')
  const [customBody, setCustomBody] = useState('')
  const [preview, setPreview] = useState<AppInvitePreview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  // Which inputs the shown preview was rendered for; anything else is stale.
  const [previewKey, setPreviewKey] = useState<string | null>(null)
  const [sendError, setSendError] = useState<string | null>(null)
  const [sending, startSending] = useTransition()

  const seq = useRef(0)
  const firstLoad = useRef(true)
  const pageTemplate = useRef<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const isBulk = Boolean(bulk)
  const reminder = bulk?.kind === 'reminder'

  // The preview is the database's own rendering, so what the desk reads is what
  // goes out. Typed custom text waits a moment; a stale answer is dropped.
  useEffect(() => {
    const id = ++seq.current
    const timer = setTimeout(
      async () => {
        if (!memberId) {
          setPreview(null)
          setPreviewError(isBulk ? null : 'Member not found.')
          setLoading(!isBulk)
          return
        }
        if (format === 'custom' && !customBody.trim() && !reminder) {
          setPreview(null)
          setPreviewError('Write the invite text.')
          setLoading(false)
          return
        }
        setLoading(true)
        const result = reminder
          ? await previewAppReminder({
              memberId,
              customBody: format === 'custom' ? customBody : undefined,
            }).then((answer) =>
              answer.ok
                ? {
                    ok: true as const,
                    preview: {
                      body: answer.body,
                      subject: answer.subject,
                      problem: answer.problem,
                      link: null,
                      to: null,
                      can_sms: true,
                      can_email: true,
                      sms_problem: null,
                      email_problem: null,
                      template: null,
                    },
                  }
                : answer
            )
          : await previewAppInvite({
              memberId,
              channel,
              format,
              customBody: format === 'custom' ? customBody : undefined,
            })
        if (id !== seq.current) return
        setLoading(false)
        if (!result.ok) {
          setPreview(null)
          setPreviewError(result.error)
          return
        }
        setPreviewError(null)
        setPreview(result.preview)
        setPreviewKey(JSON.stringify([memberId, reminder, format, channel, format === 'custom' ? customBody : '']))
        if (result.preview.template) pageTemplate.current = result.preview.template
        if (firstLoad.current) {
          firstLoad.current = false
          // SMS is the default; a member with only an email starts there.
          if (!isBulk && !result.preview.can_sms && result.preview.can_email) setChannel('email')
        }
      },
      format === 'custom' ? 400 : 0
    )
    return () => clearTimeout(timer)
  }, [memberId, format, channel, customBody, isBulk, reminder])

  function pickFormat(next: AppInviteFormat) {
    setSendError(null)
    // A reminder's text and an invite's differ: one has no PIN, the other must.
    if (next === 'custom' && (!customBody || (isBulk && appInvitePinOk(customBody) === reminder))) {
      setCustomBody(
        reminder
          ? REMINDER_TEXT
          : (pageTemplate.current ??
              'Hi {{first_name}}, get the {{gym_name}} app: {{app_link}} Sign in with {{login_id}} and PIN {{pin}}. Keep the PIN private.')
      )
    }
    setFormat(next)
  }

  function insertPlaceholder(name: string) {
    const el = textareaRef.current
    const start = el?.selectionStart ?? customBody.length
    const end = el?.selectionEnd ?? customBody.length
    const { text, cursor } = placeToken(customBody, `{{${name}}}`, start, end)
    if (text.length > APP_INVITE_CUSTOM_MAX) return
    setCustomBody(text)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(cursor, cursor)
    })
  }

  // In bulk the preview member is only a sample; who can be reached is in the count.
  const channelProblem = bulk
    ? null
    : channel === 'sms'
      ? preview?.sms_problem ?? null
      : preview?.email_problem ?? null
  const bulkEligible = bulk?.count?.eligible ?? 0
  const sendingNow =
    bulk && bulk.batch !== 'all' ? Math.min(Number(bulk.batch), bulkEligible) : bulkEligible
  const customMissingPin = !reminder && format === 'custom' && !appInvitePinOk(customBody)

  // The masked PIN is not GSM text; count the six digits that will really go.
  const seg = preview ? smsSegments(preview.body.replaceAll(MASKED_PIN, '000000')) : null

  const currentKey = JSON.stringify([memberId, reminder, format, channel, format === 'custom' ? customBody : ''])
  const canSend =
    !sending &&
    previewKey === currentKey &&
    !loading &&
    preview !== null &&
    !previewError &&
    !preview.problem &&
    !channelProblem &&
    !customMissingPin &&
    (!bulk || (bulk.count !== null && bulkEligible > 0))

  function send() {
    setSendError(null)
    startSending(async () => {
      if (bulk) {
        const result = await inviteMembersToAppBulk({
          audience: bulk.audience,
          channel,
          format: reminder ? 'reminder' : format,
          customBody: format === 'custom' ? customBody : undefined,
          gapDays: Number(bulk.gap),
          limit: bulk.batch === 'all' ? null : Number(bulk.batch),
        })
        if (!result.ok) {
          setSendError(result.error)
          return
        }
        const { sent, skipped, failed } = result.summary
        toast.success(
          `${reminder ? 'Reminders' : 'Invites'} queued for ${sent} member${sent === 1 ? '' : 's'}` +
            (skipped ? `, ${skipped} left out` : '') +
            (failed ? `, ${failed} failed` : '')
        )
        onClose()
        return
      }
      if (!memberId) return
      const result = await inviteMemberToApp({
        memberId,
        channel,
        format,
        customBody: format === 'custom' ? customBody : undefined,
      })
      if (!result.ok) {
        setSendError(result.error)
        return
      }
      toast.success(`Invite queued to ${result.to}`)
      onClose()
    })
  }

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !sending) onClose()
      }}
    >
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{bulk ? 'Invite members to the app' : 'Invite to the app'}</DialogTitle>
          <DialogDescription>
            {bulk
              ? 'Send the app again as often as you like. A reminder leaves PINs alone.'
              : 'Sends the download link, their card number or phone, and a new PIN.'}
          </DialogDescription>
        </DialogHeader>

        {bulk ? (
          <div className="flex flex-col gap-4">
            <Pick
              label="Who"
              options={AUDIENCES}
              value={bulk.audience}
              onChange={(next) => {
                setSendError(null)
                // The other kind's wording would be refused.
                setFormat('page')
                bulk.onAudienceChange(next)
              }}
            />
            <Pick
              label="Message"
              options={KINDS}
              value={bulk.kind}
              onChange={(next) => {
                setSendError(null)
                setFormat('page')
                bulk.onKindChange(next)
              }}
            />
            <details className="text-sm">
              <summary className="cursor-pointer text-muted-foreground select-none">
                More options: skip{' '}
                {bulk.gap === '0' ? 'nobody' : `last ${bulk.gap} day${bulk.gap === '1' ? '' : 's'}`},
                send {bulk.batch === 'all' ? 'all' : bulk.batch}
              </summary>
              <div className="mt-3 flex flex-col gap-4">
                <Pick
                  label="Skip anyone sent the app in the last"
                  options={GAPS}
                  value={bulk.gap}
                  onChange={bulk.onGapChange}
                />
                <Pick
                  label="How many now"
                  options={BATCHES}
                  value={bulk.batch}
                  onChange={bulk.onBatchChange}
                />
              </div>
            </details>
            {bulk.countError ? (
              <p className="text-sm text-destructive">{bulk.countError}</p>
            ) : bulk.count ? (
              <div className="rounded-md bg-muted/50 px-3 py-2 text-sm" aria-live="polite">
                <span className="font-medium tabular-nums">{sendingNow}</span> will get it now
                {sendingNow < bulkEligible
                  ? ` of ${bulkEligible}, those waiting longest first.`
                  : '.'}
                <span className="text-muted-foreground">
                  {bulk.count.recently_invited
                    ? ` ${bulk.count.recently_invited} sent it too recently.`
                    : ''}
                  {bulk.count.no_contact
                    ? ` ${bulk.count.no_contact} have no ${channel === 'sms' ? 'mobile' : 'email'}.`
                    : ''}
                  {bulk.count.opted_out ? ` ${bulk.count.opted_out} opted out.` : ''}
                  {bulk.count.no_pin ? ` ${bulk.count.no_pin} have no PIN yet: invite them.` : ''}
                  {!reminder && bulk.count.on_app
                    ? ` ${bulk.count.on_app} of the ${bulkEligible} already use the app: their PIN changes.`
                    : ''}
                </span>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Counting...</p>
            )}
          </div>
        ) : null}

        <div className="flex flex-col gap-2">
          <Label>{reminder ? 'Text' : 'Link to send'}</Label>
          <ToggleGroup
            variant="outline"
            spacing={0}
            value={[format]}
            aria-label="Link to send"
            className="flex-wrap"
            onValueChange={(values) => {
              const next = values[0] as AppInviteFormat | undefined
              if (next && next !== format) pickFormat(next)
            }}
          >
            {(reminder
              ? [
                  { value: 'page' as const, label: 'Standard' },
                  { value: 'custom' as const, label: 'Write my own' },
                ]
              : FORMATS
            ).map((item) => (
              <ToggleGroupItem key={item.value} value={item.value} className={PRESSED}>
                {item.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>

        <div className="grid gap-6 md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label>Send by</Label>
              <ToggleGroup
                variant="outline"
                spacing={0}
                value={[channel]}
                aria-label="Send by"
                onValueChange={(values) => {
                  const next = values[0] as Channel | undefined
                  if (next && next !== channel) {
                    setSendError(null)
                    setChannel(next)
                    bulk?.onChannelChange(next)
                  }
                }}
              >
                <ToggleGroupItem
                  value="sms"
                  className={`min-w-20 ${PRESSED}`}
                  disabled={!bulk && preview ? !preview.can_sms && channel !== 'sms' : false}
                  title={preview?.sms_problem ?? undefined}
                >
                  SMS
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="email"
                  className={`min-w-20 ${PRESSED}`}
                  disabled={!bulk && preview ? !preview.can_email && channel !== 'email' : false}
                  title={preview?.email_problem ?? undefined}
                >
                  Email
                </ToggleGroupItem>
              </ToggleGroup>
              {!bulk && preview && !preview.can_sms && channel !== 'sms' && preview.sms_problem ? (
                <p className="text-xs text-muted-foreground">SMS: {preview.sms_problem}</p>
              ) : null}
              {!bulk && preview && !preview.can_email && channel !== 'email' && preview.email_problem ? (
                <p className="text-xs text-muted-foreground">Email: {preview.email_problem}</p>
              ) : null}
              {channelProblem ? (
                <p className="text-sm text-destructive">{channelProblem}</p>
              ) : null}
            </div>

            {format === 'custom' ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-2">
                  <Label htmlFor="invite-custom">{reminder ? 'Reminder text' : 'Invite text'}</Label>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {customBody.length}/{APP_INVITE_CUSTOM_MAX}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {PLACEHOLDERS.filter((name) => !reminder || name !== 'pin').map((name) => (
                    <button
                      key={name}
                      type="button"
                      className="rounded-3xl border px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted"
                      onClick={() => insertPlaceholder(name)}
                    >
                      {`{{${name}}}`}
                    </button>
                  ))}
                </div>
                <Textarea
                  ref={textareaRef}
                  id="invite-custom"
                  rows={5}
                  maxLength={APP_INVITE_CUSTOM_MAX}
                  value={customBody}
                  onChange={(event) => setCustomBody(event.target.value)}
                />
                <p
                  className={
                    customMissingPin ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'
                  }
                >
                  {reminder
                    ? 'No PIN in a reminder. Links go in with the link buttons.'
                    : customMissingPin
                    ? `${APP_INVITE_PIN_MESSAGE} ${APP_INVITE_PIN_HINT}`
                    : `Keep {{pin}} in the text. ${APP_INVITE_PIN_HINT} Only this invite uses this text; the saved wording stays as it is.`}
                </p>
              </div>
            ) : null}

            <p className="text-sm text-muted-foreground">
              {reminder
                ? 'PINs stay as they are.'
                : bulk
                ? 'Each member gets a new PIN. Their old PIN stops working.'
                : 'Sending makes a new PIN. Their old PIN stops working.'}
            </p>
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <div className="rounded-md bg-muted/50 p-3 text-sm">
              <div className="flex items-baseline justify-between gap-2 text-xs font-medium text-muted-foreground">
                <span>{bulk ? 'Each member reads (shown for one of them)' : 'The member would read'}</span>
                {!bulk && preview?.to ? <span className="tabular-nums">To: {preview.to}</span> : null}
              </div>
              {channel === 'email' && preview?.subject ? (
                <div className="mt-1 font-medium">{preview.subject}</div>
              ) : null}
              <div
                className={`mt-1 break-words whitespace-pre-wrap ${loading ? 'opacity-60' : ''}`}
                aria-live="polite"
              >
                {preview ? preview.body : loading ? 'Loading...' : bulk && bulk.count?.eligible === 0 ? 'Nobody to send to. Try a shorter gap.' : '—'}
              </div>
              {preview && channel === 'sms' && seg ? (
                <div className="mt-2 text-xs text-muted-foreground">
                  {seg.count} SMS
                  {seg.unicode
                    ? ` (Nepali text sends as Unicode, ${seg.perSegment} characters a message)`
                    : ''}
                </div>
              ) : null}
            </div>

            {previewError ? (
              <p className="flex items-start gap-2 text-sm text-destructive">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                {previewError}
              </p>
            ) : null}
            {preview?.problem ? (
              <p className="flex items-start gap-2 text-sm text-amber-700 dark:text-amber-400">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" />
                {preview.problem}
              </p>
            ) : null}

            {!bulk && preview?.link ? (
              <div className="flex items-center gap-3">
                <LinkQr link={preview.link} />
                <div className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">
                    Member at the desk? Let them scan this
                  </span>
                  <span className="break-all">{preview.link}</span>
                </div>
              </div>
            ) : null}
          </div>
        </div>

        <AuthFormMessage error={sendError ?? undefined} />

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={sending}>
            Cancel
          </Button>
          <Button type="button" onClick={send} disabled={!canSend}>
            {sending
              ? 'Sending...'
              : bulk
                ? `Send to ${sendingNow} by ${channel === 'sms' ? 'SMS' : 'email'}`
                : channel === 'sms'
                  ? 'Send invite by SMS'
                  : 'Send invite by email'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

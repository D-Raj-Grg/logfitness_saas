'use client'

import { useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { Smartphone, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'

import {
  inviteMemberToApp,
  previewAppInvite,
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
import type { AppInvitePreview } from '@/lib/db/app-invite'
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

/**
 * The rendered "Download page" invite turned back into editable text: the
 * masked PIN and the link go back to their placeholders, so a custom invite
 * starts from the gym's own wording and still carries {{pin}}.
 */
function toTemplate(preview: AppInvitePreview) {
  let text = preview.body.replaceAll(MASKED_PIN, '{{pin}}')
  if (preview.link) text = text.replaceAll(preview.link, '{{app_link}}')
  return text
}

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

function InviteDialog({ memberId, onClose }: { memberId: string; onClose: () => void }) {
  const [format, setFormat] = useState<AppInviteFormat>('page')
  const [channel, setChannel] = useState<Channel>('sms')
  const [customBody, setCustomBody] = useState('')
  const [preview, setPreview] = useState<AppInvitePreview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [sendError, setSendError] = useState<string | null>(null)
  const [sending, startSending] = useTransition()

  const seq = useRef(0)
  const firstLoad = useRef(true)
  const pageTemplate = useRef<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // The preview is the database's own rendering, so what the desk reads is what
  // goes out. Typed custom text waits a moment; a stale answer is dropped.
  useEffect(() => {
    const id = ++seq.current
    const timer = setTimeout(
      async () => {
        if (format === 'custom' && !customBody.trim()) {
          setPreview(null)
          setPreviewError('Write the invite text.')
          setLoading(false)
          return
        }
        setLoading(true)
        const result = await previewAppInvite({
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
        if (format === 'page') pageTemplate.current = toTemplate(result.preview)
        if (firstLoad.current) {
          firstLoad.current = false
          // SMS is the default; a member with only an email starts there.
          if (!result.preview.can_sms && result.preview.can_email) setChannel('email')
        }
      },
      format === 'custom' ? 400 : 0
    )
    return () => clearTimeout(timer)
  }, [memberId, format, channel, customBody])

  function pickFormat(next: AppInviteFormat) {
    setSendError(null)
    if (next === 'custom' && !customBody) {
      setCustomBody(
        pageTemplate.current ??
          'Hi {{first_name}}, get the {{gym_name}} app: {{app_link}} Sign in with {{login_id}} and PIN {{pin}}. Keep the PIN private.'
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

  const channelProblem =
    channel === 'sms' ? preview?.sms_problem ?? null : preview?.email_problem ?? null
  const customMissingPin = format === 'custom' && !appInvitePinOk(customBody)

  // The masked PIN is not GSM text; count the six digits that will really go.
  const seg = preview ? smsSegments(preview.body.replaceAll(MASKED_PIN, '000000')) : null

  const canSend =
    !sending &&
    !loading &&
    preview !== null &&
    !previewError &&
    !preview.problem &&
    !channelProblem &&
    !customMissingPin

  function send() {
    setSendError(null)
    startSending(async () => {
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
      <DialogContent className="max-h-[calc(100vh-2rem)] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Invite to the app</DialogTitle>
          <DialogDescription>
            Sends the download link, their card number or phone, and a new PIN.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-2">
          <Label>Link to send</Label>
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
            {FORMATS.map((item) => (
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
                  }
                }}
              >
                <ToggleGroupItem
                  value="sms"
                  className={`min-w-20 ${PRESSED}`}
                  disabled={preview ? !preview.can_sms && channel !== 'sms' : false}
                  title={preview?.sms_problem ?? undefined}
                >
                  SMS
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="email"
                  className={`min-w-20 ${PRESSED}`}
                  disabled={preview ? !preview.can_email && channel !== 'email' : false}
                  title={preview?.email_problem ?? undefined}
                >
                  Email
                </ToggleGroupItem>
              </ToggleGroup>
              {preview && !preview.can_sms && channel !== 'sms' && preview.sms_problem ? (
                <p className="text-xs text-muted-foreground">SMS: {preview.sms_problem}</p>
              ) : null}
              {preview && !preview.can_email && channel !== 'email' && preview.email_problem ? (
                <p className="text-xs text-muted-foreground">Email: {preview.email_problem}</p>
              ) : null}
              {channelProblem ? (
                <p className="text-sm text-destructive">{channelProblem}</p>
              ) : null}
            </div>

            {format === 'custom' ? (
              <div className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between gap-2">
                  <Label htmlFor="invite-custom">Invite text</Label>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {customBody.length}/{APP_INVITE_CUSTOM_MAX}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {PLACEHOLDERS.map((name) => (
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
                  {customMissingPin
                    ? `${APP_INVITE_PIN_MESSAGE} ${APP_INVITE_PIN_HINT}`
                    : `Keep {{pin}} in the text. ${APP_INVITE_PIN_HINT} Only this invite uses this text; the saved wording stays as it is.`}
                </p>
              </div>
            ) : null}

            <p className="text-sm text-muted-foreground">
              Sending makes a new PIN. Their old PIN stops working.
            </p>
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            <div className="rounded-md bg-muted/50 p-3 text-sm">
              <div className="flex items-baseline justify-between gap-2 text-xs font-medium text-muted-foreground">
                <span>The member would read</span>
                {preview?.to ? <span className="tabular-nums">To: {preview.to}</span> : null}
              </div>
              {channel === 'email' && preview?.subject ? (
                <div className="mt-1 font-medium">{preview.subject}</div>
              ) : null}
              <div
                className={`mt-1 break-words whitespace-pre-wrap ${loading ? 'opacity-60' : ''}`}
                aria-live="polite"
              >
                {preview ? preview.body : loading ? 'Loading...' : '—'}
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

            {preview?.link ? (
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
            {sending ? 'Sending...' : channel === 'sms' ? 'Send invite by SMS' : 'Send invite by email'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

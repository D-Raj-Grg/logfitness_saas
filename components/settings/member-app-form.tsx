'use client'

import { useActionState, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ExternalLink, Upload } from 'lucide-react'

import {
  saveUploadedApk,
  updateMemberAppLinks,
  type SettingsFormState,
} from '@/app/(app)/settings/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  APK_CONTENT_TYPE,
  APP_BUILDS_BUCKET,
  MAX_APK_BYTES,
  apkPath,
  formatBytes,
  versionFromFileName,
} from '@/lib/app-builds'
import type { AppBuildFile } from '@/lib/db/app-builds'
import { createClient } from '@/lib/supabase/client'

export type MemberAppLinks = {
  iosUrl: string
  androidUrl: string
  downloadUrl: string
}

type UploadState =
  | { phase: 'idle' }
  | { phase: 'uploading'; percent: number }
  | { phase: 'saving' }
  | { phase: 'error'; message: string }
  | { phase: 'done'; message: string }

/**
 * A plain XHR rather than supabase.storage.upload(): an APK is tens of MB on a
 * gym's connection, and only XHR reports upload progress. Same endpoint and
 * headers supabase-js uses; the owner's own session is the credential, so the
 * bucket's "owners upload" policy is what lets it in.
 */
function uploadWithProgress(
  path: string,
  file: File,
  accessToken: string,
  onProgress: (percent: number) => void
): Promise<void> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL!
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
  const url = `${base}/storage/v1/object/${APP_BUILDS_BUCKET}/${path
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url)
    xhr.setRequestHeader('authorization', `Bearer ${accessToken}`)
    xhr.setRequestHeader('apikey', key)
    xhr.setRequestHeader('x-upsert', 'false')
    xhr.setRequestHeader('content-type', APK_CONTENT_TYPE)
    xhr.setRequestHeader('cache-control', 'max-age=3600')

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100))
    }
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve()
      // Storage answers most refusals as HTTP 400 with the real code in the body.
      let message = ''
      let status = String(xhr.status)
      try {
        const body = JSON.parse(xhr.responseText) as {
          message?: string
          error?: string
          statusCode?: string | number
        }
        message = body.message ?? body.error ?? ''
        if (body.statusCode) status = String(body.statusCode)
      } catch {
        // Not JSON; fall through to the status-based sentence.
      }
      if (status === '409' || /already exists/i.test(message)) {
        reject(new Error('A file with that version is already uploaded. Change the version.'))
      } else if (status === '413' || /too large|exceeded the maximum/i.test(message)) {
        reject(new Error('That file is larger than storage accepts.'))
      } else if (status === '401' || status === '403' || /row-level security/i.test(message)) {
        reject(new Error('Only the owner can upload the app. Sign in again and retry.'))
      } else {
        reject(new Error(message || `Upload failed (${xhr.status}). Please try again.`))
      }
    }
    xhr.onerror = () => reject(new Error('The upload was cut off. Check the connection and retry.'))
    xhr.send(file)
  })
}

export function MemberAppForm({
  orgId,
  links,
  consolePageUrl,
  currentApk,
}: {
  orgId: string
  links: MemberAppLinks
  /** This console's public download page for the gym: <origin>/get-app/<slug>. */
  consolePageUrl: string
  /** The uploaded build app_android_url points at, if it points at one. */
  currentApk: AppBuildFile | null
}) {
  const router = useRouter()
  const [state, formAction, pending] = useActionState<SettingsFormState, FormData>(
    updateMemberAppLinks,
    {}
  )

  const [androidUrl, setAndroidUrl] = useState(links.androidUrl)
  const [downloadUrl, setDownloadUrl] = useState(links.downloadUrl)

  const fileInput = useRef<HTMLInputElement>(null)
  const [picked, setPicked] = useState<File | null>(null)
  const [version, setVersion] = useState('')
  const [upload, setUpload] = useState<UploadState>({ phase: 'idle' })
  const busy = upload.phase === 'uploading' || upload.phase === 'saving'

  function onPick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null
    if (!file) return
    if (!file.name.toLowerCase().endsWith('.apk')) {
      setPicked(null)
      setUpload({ phase: 'error', message: 'Choose the app’s .apk file.' })
      return
    }
    if (file.size > MAX_APK_BYTES) {
      setPicked(null)
      setUpload({
        phase: 'error',
        message: `That file is ${formatBytes(file.size)}. The limit is 100 MB.`,
      })
      return
    }
    setPicked(file)
    setVersion(versionFromFileName(file.name))
    setUpload({ phase: 'idle' })
  }

  function cancelPick() {
    setPicked(null)
    setVersion('')
    setUpload({ phase: 'idle' })
    if (fileInput.current) fileInput.current.value = ''
  }

  async function startUpload() {
    if (!picked) return
    setUpload({ phase: 'uploading', percent: 0 })
    try {
      const {
        data: { session },
      } = await createClient().auth.getSession()
      if (!session) throw new Error('Your session has ended. Sign in again and retry.')

      const path = apkPath(orgId, version)
      await uploadWithProgress(path, picked, session.access_token, (percent) =>
        setUpload({ phase: 'uploading', percent })
      )

      setUpload({ phase: 'saving' })
      const result = await saveUploadedApk({ path })
      if (result.error || !result.url) {
        throw new Error(result.error ?? 'The upload could not be saved.')
      }

      setAndroidUrl(result.url)
      setPicked(null)
      setVersion('')
      if (fileInput.current) fileInput.current.value = ''
      setUpload({ phase: 'done', message: result.success ?? 'Android app uploaded.' })
      router.refresh()
    } catch (error) {
      setUpload({
        phase: 'error',
        message: error instanceof Error ? error.message : 'Upload failed. Please try again.',
      })
    }
  }

  const previewHref = downloadUrl.trim() || consolePageUrl

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <AuthFormMessage error={state.error} notice={state.success} />

      <Card>
        <CardHeader>
          <CardTitle>Member app</CardTitle>
          <CardDescription>
            Where members get the LOG Fitness app. App invites send these links with the
            member&apos;s sign-in details.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-6">
          <div className="flex flex-col gap-2">
            <Label htmlFor="iosUrl">iPhone (App Store) link</Label>
            <Input
              id="iosUrl"
              name="iosUrl"
              type="url"
              inputMode="url"
              autoComplete="off"
              maxLength={300}
              placeholder="https://apps.apple.com/app/id…"
              defaultValue={links.iosUrl}
            />
            <FieldError messages={state.fieldErrors?.iosUrl} />
          </div>

          <fieldset className="flex flex-col gap-3">
            <legend className="mb-2 text-sm font-medium">Android app</legend>

            {currentApk ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-muted/40 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="truncate font-medium">{currentApk.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {currentApk.size !== null ? formatBytes(currentApk.size) : 'Size unknown'}
                    {currentApk.createdAt
                      ? ` · uploaded ${new Date(currentApk.createdAt).toLocaleDateString()}`
                      : ''}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={() => fileInput.current?.click()}
                >
                  <Upload aria-hidden />
                  Replace
                </Button>
              </div>
            ) : (
              <div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => fileInput.current?.click()}
                >
                  <Upload aria-hidden />
                  Upload APK
                </Button>
              </div>
            )}

            <input
              ref={fileInput}
              type="file"
              accept=".apk,application/vnd.android.package-archive"
              className="sr-only"
              tabIndex={-1}
              aria-label="Android app file (.apk)"
              onChange={onPick}
            />

            {picked && (
              <div className="flex flex-col gap-3 rounded-md border px-3 py-3">
                <p className="text-sm">
                  <span className="font-medium break-all">{picked.name}</span>{' '}
                  <span className="text-muted-foreground">({formatBytes(picked.size)})</span>
                </p>
                <div className="flex flex-col gap-2 sm:max-w-xs">
                  <Label htmlFor="apkVersion">Version</Label>
                  <Input
                    id="apkVersion"
                    value={version}
                    onChange={(event) => setVersion(event.target.value)}
                    placeholder="1.3.0+7"
                    maxLength={40}
                    autoComplete="off"
                    disabled={busy}
                  />
                  <p className="text-xs text-muted-foreground">
                    Names the file. Leave empty to use the upload time.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={startUpload} disabled={busy}>
                    {upload.phase === 'uploading'
                      ? `Uploading ${upload.percent}%`
                      : upload.phase === 'saving'
                        ? 'Saving...'
                        : 'Upload'}
                  </Button>
                  <Button type="button" variant="ghost" onClick={cancelPick} disabled={busy}>
                    Cancel
                  </Button>
                </div>
              </div>
            )}

            {upload.phase === 'uploading' && (
              <progress
                value={upload.percent}
                max={100}
                aria-label="Upload progress"
                className="h-2 w-full overflow-hidden rounded-full [&::-moz-progress-bar]:bg-primary [&::-webkit-progress-bar]:bg-muted [&::-webkit-progress-value]:bg-primary"
              />
            )}
            {upload.phase === 'error' && (
              <p role="alert" className="text-sm text-destructive">
                {upload.message}
              </p>
            )}
            {upload.phase === 'done' && (
              <p role="status" className="text-sm text-muted-foreground">
                {upload.message}
              </p>
            )}

            <div className="flex flex-col gap-2">
              <Label htmlFor="androidUrl">Or paste a link</Label>
              <Input
                id="androidUrl"
                name="androidUrl"
                type="url"
                inputMode="url"
                autoComplete="off"
                maxLength={300}
                placeholder="https://…/app.apk or a Play Store link"
                value={androidUrl}
                onChange={(event) => setAndroidUrl(event.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Uploading an APK fills this in and saves it. Use an APK signed with the same key
                every time, or members can&apos;t install the update over the old app. Older
                uploads are kept, so links already sent keep working.
              </p>
              <FieldError messages={state.fieldErrors?.androidUrl} />
            </div>
          </fieldset>

          <div className="flex flex-col gap-2">
            <Label htmlFor="downloadUrl">Download page link</Label>
            <Input
              id="downloadUrl"
              name="downloadUrl"
              type="url"
              inputMode="url"
              autoComplete="off"
              maxLength={300}
              placeholder={consolePageUrl}
              value={downloadUrl}
              onChange={(event) => setDownloadUrl(event.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDownloadUrl(consolePageUrl)}
              >
                Use the console page
              </Button>
              <a
                href={previewHref}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonVariants({ variant: 'ghost', size: 'sm' })}
              >
                <ExternalLink aria-hidden />
                Preview page
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </div>
            <p className="text-xs text-muted-foreground">
              The &ldquo;Download page&rdquo; invite format sends this link. The page picks the
              App Store on an iPhone and the APK on Android. The console&apos;s own page is{' '}
              <code className="break-all">{consolePageUrl}</code>
            </p>
            <FieldError messages={state.fieldErrors?.downloadUrl} />
          </div>
        </CardContent>
      </Card>

      <div>
        <Button type="submit" disabled={pending || busy}>
          {pending ? 'Saving...' : 'Save app links'}
        </Button>
      </div>
    </form>
  )
}

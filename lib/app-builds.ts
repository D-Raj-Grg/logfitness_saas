/**
 * The members' Android app, uploaded as an APK in Settings → Member app.
 * Client-safe (no Supabase client here), like lib/org-logo.ts: the settings
 * form uploads from the browser and the server action checks the same path.
 *
 * Objects are keyed <org_id>/log-fitness-<version>.apk. The storage policies
 * read the first segment (owner writes, staff lists, the bucket is public
 * read), so the path is the tenant boundary. Old builds are kept: an invite
 * sent earlier may carry the direct APK link.
 */

export const APP_BUILDS_BUCKET = 'app-builds'

/** Matches the bucket's own file_size_limit (100 MB). */
export const MAX_APK_BYTES = 100 * 1024 * 1024

export const APK_CONTENT_TYPE = 'application/vnd.android.package-archive'

/** "1.3.0+7" -> "1.3.0-7"; anything odd becomes "-". Empty when nothing is left. */
export function apkVersionSlug(version: string): string {
  return version
    .trim()
    .replace(/[^0-9A-Za-z._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 40)
}

/** "log-fitness-1.3.0+7-release.apk" -> "1.3.0+7"; "" when the name carries no version. */
export function versionFromFileName(name: string): string {
  return name.match(/\d+\.\d+\.\d+(?:[+-]\d+)?/)?.[0] ?? ''
}

/** <org_id>/log-fitness-<version>.apk, or a timestamp when no version was given. */
export function apkPath(orgId: string, version: string): string {
  const slug = apkVersionSlug(version) || String(Date.now())
  return `${orgId}/log-fitness-${slug}.apk`
}

/** The shape apkPath produces; the server action refuses anything else. */
export const APK_PATH_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/log-fitness-[0-9A-Za-z._-]{1,40}\.apk$/

function publicBase(): string | null {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL
  return base ? `${base}/storage/v1/object/public/${APP_BUILDS_BUCKET}/` : null
}

/** The bucket is public, so the link is a pure function of the path. */
export function apkPublicUrl(path: string): string | null {
  const base = publicBase()
  if (!base) return null
  return base + path.split('/').map(encodeURIComponent).join('/')
}

/**
 * When app_android_url points at one of this org's uploaded builds, the
 * object's file name ("log-fitness-1.3.0-7.apk"); otherwise null (a pasted
 * link, or nothing set).
 */
export function uploadedApkName(androidUrl: string | null, orgId: string): string | null {
  const base = publicBase()
  if (!androidUrl || !base) return null
  const prefix = `${base}${orgId}/`
  if (!androidUrl.startsWith(prefix)) return null
  const name = decodeURIComponent(androidUrl.slice(prefix.length))
  return name && !name.includes('/') ? name : null
}

/** 48_234_567 -> "46.0 MB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} bytes`
}

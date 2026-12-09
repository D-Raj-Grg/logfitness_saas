import { APP_BUILDS_BUCKET } from '@/lib/app-builds'
import { createClient } from '@/lib/supabase/server'

export type AppBuildFile = {
  name: string
  size: number | null
  createdAt: string | null
}

/**
 * The APKs this org has uploaded, newest first. The "staff list their gym's
 * app builds" policy scopes the listing to the caller's org folder; naming the
 * folder keeps this honest anyway.
 */
export async function listAppBuilds(orgId: string): Promise<AppBuildFile[]> {
  const supabase = await createClient()

  const { data, error } = await supabase.storage.from(APP_BUILDS_BUCKET).list(orgId, {
    limit: 100,
    sortBy: { column: 'created_at', order: 'desc' },
  })
  if (error) throw error

  return (data ?? [])
    .filter((file) => file.name.toLowerCase().endsWith('.apk'))
    .map((file) => {
      const size = (file.metadata as { size?: unknown } | null)?.size
      return {
        name: file.name,
        size: typeof size === 'number' ? size : null,
        createdAt: file.created_at ?? null,
      }
    })
}

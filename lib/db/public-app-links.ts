import { cache } from 'react'

import { createClient } from '@/lib/supabase/server'
import { orgSlugSchema } from '@/lib/validation/balance'

/**
 * The public download page's data boundary. public_app_links is
 * anon-callable and answers only the gym's name and its three app links (or
 * null for an unknown or inactive gym), so the ordinary anon-key client is
 * enough -- nothing here needs the service role.
 */

export type PublicAppLinks = {
  gymName: string
  iosUrl: string | null
  androidUrl: string | null
  downloadUrl: string | null
}

function link(value: unknown): string | null {
  return typeof value === 'string' && /^https:\/\/\S+$/.test(value) ? value : null
}

/** Cached per request: generateMetadata and the page both ask. */
export const getPublicAppLinks = cache(
  async (orgSlug: string): Promise<PublicAppLinks | null> => {
    const parsed = orgSlugSchema.safeParse(orgSlug)
    if (!parsed.success) return null

    const supabase = await createClient()
    const { data, error } = await supabase.rpc('public_app_links', {
      p_org_slug: parsed.data,
    })
    if (error) throw error

    if (!data || typeof data !== 'object' || Array.isArray(data)) return null
    const row = data as Record<string, unknown>
    if (typeof row.gym_name !== 'string') return null

    return {
      gymName: row.gym_name,
      iosUrl: link(row.ios_url),
      androidUrl: link(row.android_url),
      downloadUrl: link(row.download_url),
    }
  }
)

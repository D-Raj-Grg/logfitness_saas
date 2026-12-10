import type { SupabaseClient } from '@supabase/supabase-js'

import type { Database } from '@/lib/types/database'

export type AccountRefusal = 'lookup' | 'email_mismatch' | 'other_staff' | 'member'

/**
 * Whether an auth account is demonstrably this staff member's alone, checked
 * with the service role before a password is written to it: its Auth email is
 * the staff row's email (case and surrounding spaces ignored), and no OTHER
 * staff row and no member references the same auth user.
 *
 * Defence in depth behind `staff.auth_user_id` no longer being writable by
 * signed-in users (migration 20261210060000). It is what stops "reset that
 * staff member's password" from changing someone else's login even if a row is
 * ever pointed at the wrong account. It fails closed: any lookup error refuses.
 *
 * It is necessary, not sufficient. "Exclusive" is also what an account looks like
 * right after a manager ADOPTED an unreferenced login by pointing an unlinked
 * row's email at it, so callers must also require `staff.account_link` to be
 * 'self' or 'created' (migration 20261210070000) before writing a password.
 *
 * Mirrored in supabase/functions/staff-password-reset/handler.ts.
 */
export async function staffAccountIsExclusive(
  admin: SupabaseClient<Database>,
  authUserId: string,
  staff: { id: string; email: string }
): Promise<{ ok: true } | { ok: false; reason: AccountRefusal }> {
  const user = await admin.auth.admin.getUserById(authUserId)
  if (user.error) return { ok: false, reason: 'lookup' }

  const [others, members] = await Promise.all([
    admin
      .from('staff')
      .select('id', { count: 'exact', head: true })
      .eq('auth_user_id', authUserId)
      .neq('id', staff.id),
    admin
      .from('members')
      .select('id', { count: 'exact', head: true })
      .eq('auth_user_id', authUserId),
  ])
  // A failed or missing count must never read as "nobody else".
  if (others.error || members.error || others.count === null || members.count === null) {
    return { ok: false, reason: 'lookup' }
  }

  const accountEmail = user.data.user?.email
  if (!accountEmail || accountEmail.trim().toLowerCase() !== staff.email.trim().toLowerCase()) {
    return { ok: false, reason: 'email_mismatch' }
  }
  if (others.count > 0) return { ok: false, reason: 'other_staff' }
  if (members.count > 0) return { ok: false, reason: 'member' }
  return { ok: true }
}

'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { requirePermission } from '@/lib/auth'
import {
  checkInMember as checkInMemberRow,
  checkOutMember as checkOutMemberRow,
  type CheckInResult,
  undoCheckIn,
} from '@/lib/db/attendance'
import { searchMembersForCheckIn } from '@/lib/db/members'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { getTrackCheckOut } from '@/lib/db/orgs'
import { checkInSchema, checkOutSchema } from '@/lib/validation/attendance'

export type CheckInActionState = {
  error?: string
  fieldErrors?: Record<string, string[]>
  result?: CheckInResult
}

export type CheckOutActionState = {
  error?: string
  success?: string
}


function revalidateDesk(memberId?: string) {
  revalidatePath('/check-in')
  revalidatePath('/reports/absent')
  if (memberId) {
    revalidatePath(`/members/${memberId}`)
    revalidatePath('/members/[id]', 'page')
  }
}

function optional(formData: FormData, key: string) {
  const value = formData.get(key)
  return value === null ? undefined : String(value)
}

/**
 * Type-ahead for the check-in box. A read, but exposed as an action so the
 * console needs no route of its own — and so the search runs under the caller's
 * RLS rather than in the browser.
 */
export async function searchMembers(term: string) {
  await requirePermission('checkin.use')

  const parsed = z.string().trim().max(120).safeParse(term)
  if (!parsed.success || parsed.data.length < 2) return { members: [] }

  const rows = await searchMembersForCheckIn(parsed.data)

  return {
    members: rows.map((row) => ({
      id: row.id,
      member_code: row.member_code,
      full_name: row.full_name,
      phone: row.phone,
      status: row.status,
      home_branch_id: row.home_branch_id,
      home_branch_name: row.home_branch_name,
      days_to_expiry: row.days_to_expiry,
      due_paisa: row.due_paisa,
      membership_status: row.membership_status,
      current_plan_name: row.current_plan_name,
    })),
  }
}

export async function checkIn(
  _prevState: CheckInActionState,
  formData: FormData
): Promise<CheckInActionState> {
  const staff = await requirePermission('checkin.use')

  const parsed = checkInSchema.safeParse({
    memberId: formData.get('memberId'),
    branchId: formData.get('branchId'),
    method: formData.get('method') ?? undefined,
    override: optional(formData, 'override'),
    overrideReason: optional(formData, 'overrideReason'),
    notes: optional(formData, 'notes'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  // RLS would refuse this anyway, but an opaque policy error at the desk is
  // worse than a sentence naming the actual problem.
  if (staff.role !== 'owner' && !staff.branchIds.includes(parsed.data.branchId)) {
    return { fieldErrors: { branchId: ['You do not work at that branch'] } }
  }

  let result: CheckInResult
  try {
    result = await checkInMemberRow({
      memberId: parsed.data.memberId,
      branchId: parsed.data.branchId,
      method: parsed.data.method,
      override: parsed.data.override,
      overrideReason: parsed.data.overrideReason,
      notes: parsed.data.notes,
    })
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The check-in could not be recorded.') }
  }

  if (result.ok) revalidateDesk(parsed.data.memberId)

  return { result }
}

export async function checkOut(
  _prevState: CheckOutActionState,
  formData: FormData
): Promise<CheckOutActionState> {
  const staff = await requirePermission('checkin.use')

  // A gym that does not record check-out has no Check out button; refuse a
  // stale tab or a hand-made request rather than writing a half-tracked visit.
  if (!(await getTrackCheckOut(staff.orgId))) {
    return { error: 'Check-out is turned off for this gym.' }
  }

  const parsed = checkOutSchema.safeParse({
    attendanceId: formData.get('attendanceId'),
  })

  if (!parsed.success) {
    return { error: 'That check-in could not be found.' }
  }

  try {
    const result = await checkOutMemberRow(parsed.data.attendanceId)
    if (!result.ok) {
      return { error: 'They were already checked out.' }
    }
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The check-out could not be recorded.') }
  }

  revalidateDesk()
  return { success: 'Checked out.' }
}

const UNDO_REFUSED = {
  not_found: 'That check-in was already removed.',
  not_desk: 'They came in by card or QR, so the visit stays.',
  not_today: 'Only today’s check-in can be undone.',
  checked_out: 'They have already checked out, so the visit stays.',
  later_visit: 'There is a later visit today. Undo that one first.',
  not_yours: 'Someone else checked them in. Ask a manager to undo it.',
} as const

/** Takes back a desk check-in clicked by mistake; the database holds the rules. */
export async function undoCheckInAction(
  attendanceId: string,
  memberId: string
): Promise<{ error?: string }> {
  await requirePermission('checkin.use')

  const ids = z.object({ attendanceId: z.uuid(), memberId: z.uuid() })
  const parsed = ids.safeParse({ attendanceId, memberId })
  if (!parsed.success) return { error: 'That check-in could not be found.' }

  try {
    const result = await undoCheckIn(parsed.data.attendanceId)
    if (!result.ok) {
      return { error: UNDO_REFUSED[result.reason ?? 'not_found'] }
    }
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The check-in could not be undone.') }
  }

  revalidateDesk(parsed.data.memberId)
  revalidatePath('/')
  return {}
}

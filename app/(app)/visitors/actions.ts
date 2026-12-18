'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { addDays, formatDate, todayInTimezone } from '@/lib/format'
import { requirePermission } from '@/lib/auth'
import {
  deleteVisitor as deleteVisitorRow,
  getVisitor,
  findVisitorByPhone,
  insertVisitor,
  markVisitorArrived as markVisitorArrivedRow,
  updateVisitor,
  convertVisitor,
  listVisitorMemberMatches,
  dismissVisitorMemberMatch as dismissVisitorMemberMatchRow,
  MATCH_WINDOW_DAYS,
} from '@/lib/db/visitors'
import type { CurrentStaff } from '@/lib/roles'
import {
  visitorIdSchema,
  visitorMemberPairSchema,
  visitorSchema,
  visitorEditSchema,
  visitorCallSchema,
  visitorStatusSchema,
} from '@/lib/validation/visitors'

export type VisitorFormState = {
  error?: string
  success?: string
  fieldErrors?: Record<string, string[]>
  /** Typed text echoed back on a refusal; React resets the form after every action. */
  values?: Record<string, string>
  /**
   * The number is a current member's (the database refused the visitor with
   * hint `visitor_is_member`): `message` is "Already a member: <name> (<code>)",
   * `memberId` the profile to open.
   */
  alreadyMember?: { memberId: string; message: string }
}

function readVisitorFields(formData: FormData) {
  const text = (key: string) => {
    const value = formData.get(key)
    return typeof value === 'string' ? value : undefined
  }

  return {
    fullName: text('fullName'),
    phone: text('phone'),
    branchId: text('branchId'),
    kind: text('kind') ?? 'enquiry',
    visitedOn: text('visitedOn'),
    note: text('note'),
    interestedPlanId: text('interestedPlanId'),
  }
}

/**
 * Owners log a visitor anywhere; everyone else logs one at a branch they
 * actually work at. RLS says the same thing -- this is here so the form can
 * explain the refusal instead of showing a zero-row write.
 */
function branchAllowed(staff: CurrentStaff, branchId: string) {
  return staff.role === 'owner' || staff.branchIds.includes(branchId)
}

/**
 * refuse_visitor_member_phone (20261218140000_visitor_is_member.sql) refuses a
 * desk visitor on a current member's number with hint `visitor_is_member`, the
 * member's id in `details` and a ready sentence as the message. The Flutter
 * staff app reads the same three fields.
 */
function alreadyMemberFrom(error: unknown): VisitorFormState['alreadyMember'] {
  const { hint, details, message } = (error ?? {}) as {
    hint?: string
    details?: string
    message?: string
  }
  if (hint !== 'visitor_is_member' || !details || !message) return undefined
  const memberId = z.uuid().safeParse(details)
  return memberId.success ? { memberId: memberId.data, message } : undefined
}

function dbErrorMessage(error: unknown) {
  // Supabase raises a plain PostgrestError, not an Error, so an instanceof
  // check alone throws the database's own account of the refusal away and
  // leaves the dialog saying nothing.
  const { message } = (error ?? {}) as { message?: string }
  return message ?? 'The visitor could not be saved.'
}

export async function createVisitor(
  prevState: VisitorFormState,
  formData: FormData
): Promise<VisitorFormState> {
  const state = await createVisitorImpl(prevState, formData)
  if (state.success) return state

  const values: Record<string, string> = {}
  for (const key of ['fullName', 'phone', 'visitedOn', 'note']) {
    const value = formData.get(key)
    if (typeof value === 'string') values[key] = value
  }
  return { ...state, values }
}

async function createVisitorImpl(
  _prevState: VisitorFormState,
  formData: FormData
): Promise<VisitorFormState> {
  // Every role, trainers included: a walk-in asks whoever is standing there.
  const staff = await requirePermission('visitors.view')

  const parsed = visitorSchema.safeParse(readVisitorFields(formData))

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  if (!branchAllowed(staff, parsed.data.branchId)) {
    return {
      fieldErrors: { branchId: ['You can only log a visitor at your own branch.'] },
    }
  }

  // One log entry per number. The same person walking in twice is one lead,
  // not two rows to call back.
  try {
    const existing = await findVisitorByPhone(parsed.data.phone)
    if (existing) {
      return {
        fieldErrors: {
          phone: [
            `${existing.full_name} is already in the visitor log with this number.`,
          ],
        },
      }
    }
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  try {
    // org_id comes from the caller's staff record, never the form. `visited_on`
    // left absent falls to the trigger, which reads the org's own today.
    await insertVisitor({
      org_id: staff.orgId,
      branch_id: parsed.data.branchId,
      kind: parsed.data.kind,
      full_name: parsed.data.fullName,
      phone: parsed.data.phone,
      visited_on: parsed.data.visitedOn ?? undefined,
      note: parsed.data.note,
      interested_plan_id: parsed.data.interestedPlanId,
    })
  } catch (error) {
    // A member's number is not a visitor: the form shows a toast that opens
    // the member instead, and stays open.
    const alreadyMember = alreadyMemberFrom(error)
    if (alreadyMember) return { alreadyMember }
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/visitors')
  return { success: `${parsed.data.fullName} was added to the visitor log.` }
}

export async function setVisitorStatus(
  _prevState: VisitorFormState,
  formData: FormData
): Promise<VisitorFormState> {
  await requirePermission('visitors.view')

  const parsed = visitorStatusSchema.safeParse({
    visitorId: formData.get('visitorId'),
    status: formData.get('status'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  const visitor = await getVisitor(parsed.data.visitorId)
  if (!visitor) {
    return { error: 'That visitor could not be found.' }
  }

  // Converted is a fact about a member existing, not a status someone picks.
  // Only convert_visitor sets it, and nothing takes it back.
  if (visitor.status === 'converted') {
    return { error: 'That visitor is already registered as a member.' }
  }

  try {
    await updateVisitor(parsed.data.visitorId, {
      status: parsed.data.status,
      // A fresh date for someone now being followed up; none otherwise, so an
      // old date cannot come back as "overdue".
      follow_up_on:
        parsed.data.status === 'contacted' ? addDays(todayInTimezone(), 3) : null,
    })
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/visitors')
  return { success: 'Updated.' }
}

/**
 * Someone who booked a visit in the app has walked in. One tap: the RPC dates
 * the visit today, moves new to contacted and sends the welcome SMS if the
 * gym's rule is on. Owner, manager and front desk, as the RPC requires -- a
 * trainer logs walk-ins but does not work the callback list.
 */
export async function markVisitorArrived(
  _prevState: VisitorFormState,
  formData: FormData
): Promise<VisitorFormState> {
  await requirePermission('visitors.manage')

  const parsed = visitorIdSchema.safeParse({ visitorId: formData.get('visitorId') })

  if (!parsed.success) {
    return { error: 'That visitor could not be found.' }
  }

  try {
    await markVisitorArrivedRow(parsed.data.visitorId)
  } catch (error) {
    // The RPC raises sentences ("That visitor has already been marked
    // arrived"), so a double tap from two desks reads as a fact, not a fault.
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/visitors')
  return { success: 'Marked arrived.' }
}

export async function deleteVisitor(
  _prevState: VisitorFormState,
  formData: FormData
): Promise<VisitorFormState> {
  // Owner or manager in RLS too (managers at their own branches); the refusal
  // is restated here so it reads as a rule, not a write that touched nothing.
  const staff = await requirePermission('visitors.manage')

  if (staff.role !== 'owner' && staff.role !== 'manager') {
    return { error: 'Only an owner or manager can delete a visitor record.' }
  }

  const parsed = visitorIdSchema.safeParse({ visitorId: formData.get('visitorId') })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  try {
    await deleteVisitorRow(parsed.data.visitorId)
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/visitors')
  return { success: 'The visitor record was deleted.' }
}

const CALL_OUTCOMES = {
  no_answer: 'No answer',
  coming: 'Will visit',
  call_later: 'Asked to call later',
  not_interested: 'Not interested',
} as const

/** What happened on a call-back: moves the visitor on and keeps a line of it. */
export async function logVisitorCall(
  _prevState: VisitorFormState,
  formData: FormData
): Promise<VisitorFormState> {
  await requirePermission('visitors.manage')

  const parsed = visitorCallSchema.safeParse({
    visitorId: formData.get('visitorId'),
    outcome: formData.get('outcome'),
    note: formData.get('note') ?? undefined,
    followUpOn: formData.get('followUpOn') ?? undefined,
  })
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }
  const { visitorId, outcome, note, followUpOn } = parsed.data

  try {
    const visitor = await getVisitor(visitorId)
    if (!visitor) return { error: 'That visitor could not be found.' }
    if (visitor.status === 'converted') {
      return { error: 'That visitor is already registered as a member.' }
    }

    const today = todayInTimezone()
    const line = `${formatDate(today)}: ${CALL_OUTCOMES[outcome]}${note ? `, ${note}` : ''}`
    const lost = outcome === 'not_interested'

    await updateVisitor(visitorId, {
      status: lost ? 'lost' : 'contacted',
      last_contacted_at: new Date().toISOString(),
      // With no day picked: tomorrow if unanswered, else in three days, so
      // nobody drops out of the list for want of a date.
      follow_up_on: lost
        ? null
        : (followUpOn ?? addDays(today, outcome === 'no_answer' ? 1 : 3)),
      // Newest first, so the 1000-character ceiling drops the oldest words.
      note: [line, visitor.note].filter(Boolean).join('\n').slice(0, 1000),
    })
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/visitors')
  revalidatePath('/')
  return { success: 'Call saved.' }
}

/** Fixes a mistyped name or number, and what they asked about. */
export async function editVisitor(
  _prevState: VisitorFormState,
  formData: FormData
): Promise<VisitorFormState> {
  await requirePermission('visitors.manage')

  const parsed = visitorEditSchema.safeParse({
    ...readVisitorFields(formData),
    visitorId: formData.get('visitorId'),
  })
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  try {
    // One log entry per number, as when the visitor was first added. Only a
    // changed number is checked: older duplicates must stay editable.
    const before = await getVisitor(parsed.data.visitorId)
    if (before && before.phone !== parsed.data.phone) {
      const other = await findVisitorByPhone(parsed.data.phone)
      if (other && other.id !== parsed.data.visitorId) {
        return {
          fieldErrors: {
            phone: [`${other.full_name} is already in the visitor log with this number.`],
          },
        }
      }
    }
    await updateVisitor(parsed.data.visitorId, {
      full_name: parsed.data.fullName,
      phone: parsed.data.phone,
      kind: parsed.data.kind,
      note: parsed.data.note,
      interested_plan_id: parsed.data.interestedPlanId,
    })
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/visitors')
  return { success: 'Visitor saved.' }
}

/**
 * Marks visitors who are already members as joined. Each `pair` is
 * "visitorId:memberId", and must still be a current phone match.
 */
export async function linkVisitorMembers(
  _prevState: VisitorFormState,
  formData: FormData
): Promise<VisitorFormState> {
  await requirePermission('visitors.manage')

  const asked = new Set(formData.getAll('pair').map(String))
  if (asked.size === 0) return { error: 'Pick at least one person.' }

  let linked = 0
  try {
    // The tab lists the windowed pick (recent joiners only), which can differ
    // from the unwindowed one on a shared number; a pair from either is current.
    const [recent, all] = await Promise.all([
      listVisitorMemberMatches(null, addDays(todayInTimezone(), -MATCH_WINDOW_DAYS)),
      listVisitorMemberMatches(null),
    ])
    const done = new Set<string>()
    for (const match of [...recent, ...all]) {
      if (done.has(match.visitor_id)) continue
      if (!asked.has(`${match.visitor_id}:${match.member_id}`)) continue
      await convertVisitor(match.visitor_id, match.member_id)
      done.add(match.visitor_id)
      linked += 1
    }
  } catch (error) {
    revalidatePath('/visitors')
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/visitors')
  revalidatePath('/')
  if (linked === 0) return { error: 'Those matches have changed. Check the list again.' }
  return { success: `${linked} marked as joined.` }
}

/**
 * "Not the same person": hides one visitor <-> member suggestion for good, on
 * the "Already members" tab and in the list's "Already a member" badge. The
 * RPC checks visitors.manage too (for the Flutter app) and is idempotent, so a
 * double click is harmless.
 */
export async function dismissVisitorMemberMatch(input: {
  visitorId: string
  memberId: string
}): Promise<VisitorFormState> {
  await requirePermission('visitors.manage')

  const parsed = visitorMemberPairSchema.safeParse(input)
  if (!parsed.success) return { error: 'That match could not be read. Refresh and try again.' }

  try {
    await dismissVisitorMemberMatchRow(parsed.data.visitorId, parsed.data.memberId)
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidatePath('/visitors')
  return { success: 'Marked as not the same person.' }
}

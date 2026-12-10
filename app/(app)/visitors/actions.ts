'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { requirePermission } from '@/lib/auth'
import {
  deleteVisitor as deleteVisitorRow,
  getVisitor,
  findVisitorByPhone,
  insertVisitor,
  markVisitorArrived as markVisitorArrivedRow,
  updateVisitor,
} from '@/lib/db/visitors'
import type { CurrentStaff } from '@/lib/roles'
import {
  visitorIdSchema,
  visitorSchema,
  visitorStatusSchema,
} from '@/lib/validation/visitors'

export type VisitorFormState = {
  error?: string
  success?: string
  fieldErrors?: Record<string, string[]>
  /** Typed text echoed back on a refusal; React resets the form after every action. */
  values?: Record<string, string>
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
    await updateVisitor(parsed.data.visitorId, { status: parsed.data.status })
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

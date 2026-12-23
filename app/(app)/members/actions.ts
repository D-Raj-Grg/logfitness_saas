'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { z } from 'zod'

import { requirePermission } from '@/lib/auth'
import { getMyPermissions } from '@/lib/permissions'
import {
  archiveMember as archiveMemberRpc,
  deleteMember as deleteMemberRow,
  getMember,
  registerMember,
  restoreMember as restoreMemberRpc,
  updateMember as updateMemberRow,
  type MemberInsert,
  type RegisterMemberResult,
} from '@/lib/db/members'
import {
  couponRefusal,
  couponSaleProblem,
  reactivateMember as reactivateMemberRpc,
  setMemberLeft,
} from '@/lib/db/memberships'
import {
  ALLOWED_PHOTO_TYPES,
  MAX_PHOTO_BYTES,
  memberPhotoPath,
  removeMemberPhoto,
  uploadMemberPhoto,
} from '@/lib/db/photos'
import { convertVisitor } from '@/lib/db/visitors'
import {
  assignMemberCard as assignMemberCardRpc,
  revokeMemberCard as revokeMemberCardRpc,
} from '@/lib/db/member-cards'
import { rpcErrorMessage } from '@/lib/rpc-error'
import type { CurrentStaff } from '@/lib/roles'
import {
  memberArchiveSchema,
  memberDeleteSchema,
  memberIdSchema,
  memberLeaveSchema,
  memberQuickEditSchema,
  memberSaleSchema,
  memberSchema,
  updateMemberSchema,
  type MemberInput,
} from '@/lib/validation/members'
import { revokeMemberCardSchema } from '@/lib/validation/member-cards'
import { readSplitPayments, splitPaymentErrors } from '@/lib/validation/payments'
import { assignByCardNoSchema } from '@/lib/validation/cards'
import { assignCardStockToMember } from '@/lib/db/card-stock'
import { handleRenewalRequest as handleRenewalRequestRpc } from '@/lib/db/renewal-requests'
import { handleRenewalRequestSchema } from '@/lib/validation/renewal-requests'

export type MemberFormState = {
  error?: string
  success?: string
  fieldErrors?: Record<string, string[]>
  /**
   * The text the user typed, echoed back on a refusal. React 19 resets an
   * uncontrolled form after every action -- failed ones included -- so without
   * this a rejected submit wipes the whole form.
   */
  values?: Record<string, string>
}

const ECHOED_MEMBER_FIELDS = [
  'fullName',
  'phone',
  'email',
  'dateOfBirth',
  'address',
  'emergencyContactName',
  'emergencyContactPhone',
  'notes',
  'profession',
  'bloodGroup',
] as const

/** Hands the typed text back with a refusal so the form can refill itself. */
function withValues(state: MemberFormState, formData: FormData): MemberFormState {
  if (state.success) return state
  const values: Record<string, string> = {}
  for (const key of ECHOED_MEMBER_FIELDS) {
    const value = formData.get(key)
    if (typeof value === 'string') values[key] = value
  }
  return { ...state, values }
}

type DbError = { code?: string; message?: string; hint?: string }

function readMemberFields(formData: FormData) {
  const text = (key: string) => {
    const value = formData.get(key)
    return typeof value === 'string' ? value : undefined
  }
  const gender = text('gender')

  return {
    fullName: text('fullName'),
    phone: text('phone'),
    email: text('email'),
    homeBranchId: text('homeBranchId'),
    dateOfBirth: text('dateOfBirth'),
    gender: gender ? gender : null,
    address: text('address'),
    emergencyContactName: text('emergencyContactName'),
    emergencyContactPhone: text('emergencyContactPhone'),
    notes: text('notes'),
    profession: text('profession'),
    bloodGroup: text('bloodGroup'),
    notificationsOptOut: formData.get('notificationsOptOut') === 'on',
  }
}

/**
 * Owners can register into any branch. Everyone else is limited to the
 * branches on their own staff record. RLS rejects the write regardless; this
 * turns that rejection into a field error on the branch picker.
 */
function branchAllowed(staff: CurrentStaff, branchId: string) {
  return staff.role === 'owner' || staff.branchIds.includes(branchId)
}

// `status` is deliberately absent: the database derives it from memberships.
function toMemberColumns(input: MemberInput): Omit<MemberInsert, 'org_id'> {
  return {
    full_name: input.fullName,
    phone: input.phone,
    email: input.email,
    home_branch_id: input.homeBranchId,
    date_of_birth: input.dateOfBirth,
    gender: input.gender ?? null,
    address: input.address,
    emergency_contact_name: input.emergencyContactName,
    emergency_contact_phone: input.emergencyContactPhone,
    notes: input.notes,
    profession: input.profession,
    blood_group: input.bloodGroup,
    notifications_opt_out: input.notificationsOptOut,
  }
}

/**
 * Photos are optional, so an empty file input is not an error. Anything that is
 * present has to pass the same limits the bucket enforces, checked here so the
 * failure is a field message rather than a storage exception.
 */
type PhotoPick = { ok: true; file: File } | { ok: false; error: string }

function readPhoto(formData: FormData): PhotoPick | null {
  const file = formData.get('photo')
  if (!(file instanceof File) || file.size === 0) return null

  if (!ALLOWED_PHOTO_TYPES.includes(file.type)) {
    return { ok: false, error: 'Photos must be a JPEG, PNG, or WebP image.' }
  }
  if (file.size > MAX_PHOTO_BYTES) {
    return { ok: false, error: 'Photos must be 5 MB or smaller.' }
  }

  return { ok: true, file }
}

function mapDbError(error: unknown): MemberFormState {
  const { code, message } = (error ?? {}) as DbError
  if (code === '23505') {
    return { error: 'A member with that phone number already exists.' }
  }
  return { error: message ?? 'Something went wrong. Please try again.' }
}

/** The optional sale half of the registration form. */
function readSaleFields(formData: FormData) {
  const text = (key: string) => {
    const value = formData.get(key)
    return typeof value === 'string' ? value : undefined
  }

  return {
    sell: text('sellPlan') === 'true' ? 'true' : 'false',
    planId: text('salePlanId'),
    discountPaisa: text('saleDiscountPaisa'),
    discountReason: text('saleDiscountReason'),
    discountNote: text('saleDiscountNote'),
    couponCode: text('saleCouponCode'),
    couponDiscountPaisa: text('saleCouponDiscountPaisa'),
    amountPaidPaisa: text('saleAmountPaidPaisa'),
    method: text('saleMethod') ?? undefined,
    referenceNo: text('saleReferenceNo'),
    startDate: text('saleStartDate'),
  }
}

/**
 * register_member() tags every refusal with a hint naming the half that raised
 * it, so a plan that is not sold here does not read as a problem with the
 * member's phone number. Within the sale half the sentence picks the field --
 * those messages live in the RPC and are the only copy of the rule.
 */
function mapRegisterError(error: unknown, split = false): MemberFormState {
  const { code, message, hint } = (error ?? {}) as DbError
  const text = (message ?? 'Something went wrong. Please try again.').replace(
    /^[A-Z0-9]{5}:\s*/,
    ''
  )

  // First: the sentence may well name the plan, a payment or the discount.
  const coupon = couponRefusal(text)
  if (coupon) return { fieldErrors: { couponCode: [coupon] } }

  if (hint === 'member') {
    if (code === '23505') {
      return {
        fieldErrors: { phone: ['A member with that phone number already exists.'] },
      }
    }
    if (code === '42501') return { fieldErrors: { homeBranchId: [text] } }
    if (/blood group/i.test(text)) return { fieldErrors: { bloodGroup: [text] } }
    if (/profession/i.test(text)) return { fieldErrors: { profession: [text] } }
    return { error: text }
  }

  if (hint === 'sale') {
    if (/start date/i.test(text)) return { fieldErrors: { startDate: [text] } }
    if (/discount/i.test(text)) return { fieldErrors: { discountPaisa: [text] } }
    // A split sale has no single amount box to hang the message on.
    if (split && /payment|method|reference/i.test(text)) {
      return { fieldErrors: { splitPayments: [text] } }
    }
    if (/payment/i.test(text)) return { fieldErrors: { amountPaidPaisa: [text] } }
    if (/plan/i.test(text)) return { fieldErrors: { planId: [text] } }
    return { error: text }
  }

  return mapDbError(error)
}

export async function createMember(
  prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  return withValues(await createMemberImpl(prevState, formData), formData)
}

async function createMemberImpl(
  _prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  const staff = await requirePermission('members.edit')

  const parsed = memberSchema.safeParse(readMemberFields(formData))
  const sale = memberSaleSchema.safeParse(readSaleFields(formData))
  // Money taken by two methods. Only read when a plan is being sold.
  const split = sale.success && sale.data.sell ? readSplitPayments(formData) : null

  // Both halves report at once. Fixing one field per round trip is exactly the
  // back-and-forth this form exists to remove.
  if (!parsed.success || !sale.success || (split && !split.success)) {
    return {
      fieldErrors: {
        ...(parsed.success ? {} : z.flattenError(parsed.error).fieldErrors),
        ...(sale.success ? {} : z.flattenError(sale.error).fieldErrors),
        ...(split && !split.success ? { splitPayments: splitPaymentErrors(split.error) } : {}),
      },
    }
  }
  const splitPayments = split?.success ? split.data : null

  if (!branchAllowed(staff, parsed.data.homeBranchId)) {
    return {
      fieldErrors: {
        homeBranchId: ['You can only register members at your own branch.'],
      },
    }
  }

  const photo = readPhoto(formData)
  if (photo && !photo.ok) {
    return { fieldErrors: { photo: [photo.error] } }
  }

  const selling = sale.data.sell

  // register_member() hands a sale to renew_membership(), which needs
  // payments.collect. Refuse here so the desk gets a plain answer instead of a
  // database error, and nobody is half-registered.
  if (selling && !(await getMyPermissions()).includes('payments.collect')) {
    return {
      error:
        'You do not have permission to take payments. Register the member without a plan, and ask someone who can to sell it from their profile.',
    }
  }

  if (selling && sale.data.couponCode && sale.data.planId) {
    const problem = await couponSaleProblem({
      code: sale.data.couponCode,
      shownPaisa: sale.data.couponDiscountPaisa,
      planId: sale.data.planId,
      branchId: parsed.data.homeBranchId,
      memberId: null,
    })
    if (problem) return { fieldErrors: { couponCode: [problem] } }
  }

  let result: RegisterMemberResult
  try {
    // One transaction: org_id and created_by are read from the caller's own
    // claims inside the RPC, and a sale that is refused registers nobody -- so
    // the desk can correct one field and submit the same form again.
    result = await registerMember({
      fullName: parsed.data.fullName,
      phone: parsed.data.phone,
      homeBranchId: parsed.data.homeBranchId,
      email: parsed.data.email,
      dateOfBirth: parsed.data.dateOfBirth,
      gender: parsed.data.gender ?? null,
      address: parsed.data.address,
      emergencyContactName: parsed.data.emergencyContactName,
      emergencyContactPhone: parsed.data.emergencyContactPhone,
      notes: parsed.data.notes,
      profession: parsed.data.profession,
      bloodGroup: parsed.data.bloodGroup,
      planId: selling ? sale.data.planId : null,
      discountPaisa: selling ? sale.data.discountPaisa : 0,
      discountReason: selling ? sale.data.discountReason : null,
      discountNote: selling ? sale.data.discountNote : null,
      couponCode: selling ? sale.data.couponCode : null,
      // A split replaces the single amount: its lines are the whole payment.
      amountPaidPaisa: selling && !splitPayments ? sale.data.amountPaidPaisa : 0,
      method: selling && !splitPayments ? sale.data.method : 'cash',
      referenceNo: selling && !splitPayments ? sale.data.referenceNo : null,
      startDate: selling ? sale.data.startDate : null,
      payments: selling ? splitPayments : null,
    })
  } catch (error) {
    return mapRegisterError(error, Boolean(splitPayments))
  }

  // The member exists either way: a photo that fails to upload is reported on
  // the profile, not by throwing away a completed registration.
  if (photo) {
    try {
      const path = memberPhotoPath(staff.orgId, result.member_id, photo.file.type)
      await uploadMemberPhoto(path, photo.file)
      await updateMemberRow(result.member_id, { photo_path: path })
    } catch {
      // Swallowed on purpose -- see above. The edit screen can retry.
    }
  }

  // Registration may have started from the visitor log. The link is written
  // after the fact, and a failure to write it does not undo a member who now
  // exists: the desk can set the status by hand, and refusing the registration
  // because the bookkeeping failed would be the worse trade.
  const visitorId = formData.get('visitorId')
  if (typeof visitorId === 'string' && visitorId) {
    try {
      await convertVisitor(visitorId, result.member_id)
    } catch {
      // Swallowed on purpose -- see above.
    }
    revalidatePath('/visitors')
  }

  revalidatePath('/members')
  if (result.sold) {
    revalidatePath('/payments')
    revalidatePath('/')
  }

  // The invoice id, not a sentence: the profile renders the receipt from the
  // row itself, so a hand-edited URL cannot put words on the page.
  redirect(
    result.invoice_id
      ? `/members/${result.member_id}?invoice=${result.invoice_id}&done=registered`
      : `/members/${result.member_id}?done=registered`
  )
}

export async function updateMember(
  prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  return withValues(await updateMemberImpl(prevState, formData), formData)
}

async function updateMemberImpl(
  _prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  const staff = await requirePermission('members.edit')

  const parsed = updateMemberSchema.safeParse({
    ...readMemberFields(formData),
    memberId: formData.get('memberId'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  // Members are visible org-wide, so staff may edit a member from another
  // branch; only *moving* them is limited to the editor's own branches.
  const existing = await getMember(parsed.data.memberId)
  if (!existing) {
    return { error: 'That member could not be found.' }
  }
  if (
    existing.home_branch_id !== parsed.data.homeBranchId &&
    !branchAllowed(staff, parsed.data.homeBranchId)
  ) {
    return {
      fieldErrors: {
        homeBranchId: ['You can only move members to your own branch.'],
      },
    }
  }

  const photo = readPhoto(formData)
  if (photo && !photo.ok) {
    return { fieldErrors: { photo: [photo.error] } }
  }

  const removePhoto = formData.get('removePhoto') === 'true'

  try {
    let photoPath = existing.photo_path

    if (photo) {
      photoPath = memberPhotoPath(staff.orgId, parsed.data.memberId, photo.file.type)
      await uploadMemberPhoto(photoPath, photo.file)
    } else if (removePhoto) {
      photoPath = null
    }

    await updateMemberRow(parsed.data.memberId, {
      ...toMemberColumns(parsed.data),
      photo_path: photoPath,
    })

    // Only after the row points somewhere else is the old object safe to drop.
    if (existing.photo_path && existing.photo_path !== photoPath) {
      await removeMemberPhoto(existing.photo_path).catch(() => {})
    }
  } catch (error) {
    return mapDbError(error)
  }

  revalidatePath('/members')
  revalidatePath(`/members/${parsed.data.memberId}`)
  revalidatePath(`/members/${parsed.data.memberId}/edit`)

  return { success: 'Member details saved.' }
}

/**
 * The list's quick edit. Deliberately not updateMember(): the row on the list
 * comes from member_overview, which does not carry the address, notes, date of
 * birth, or emergency contact, so a full-record update from here would blank
 * every field the dialog cannot show. This writes the four it does show and
 * leaves the rest of the record alone.
 */
export async function quickUpdateMember(
  _prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  const staff = await requirePermission('members.edit')

  const parsed = memberQuickEditSchema.safeParse({
    memberId: formData.get('memberId'),
    fullName: formData.get('fullName'),
    phone: formData.get('phone'),
    email: formData.get('email'),
    homeBranchId: formData.get('homeBranchId'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  const existing = await getMember(parsed.data.memberId)
  if (!existing) {
    return { error: 'That member could not be found.' }
  }

  // Same rule as the full edit: anyone may correct a member from another
  // branch, but moving one into a branch needs that branch.
  if (
    existing.home_branch_id !== parsed.data.homeBranchId &&
    !branchAllowed(staff, parsed.data.homeBranchId)
  ) {
    return {
      fieldErrors: {
        homeBranchId: ['You can only move members to your own branch.'],
      },
    }
  }

  try {
    await updateMemberRow(parsed.data.memberId, {
      full_name: parsed.data.fullName,
      phone: parsed.data.phone,
      email: parsed.data.email,
      home_branch_id: parsed.data.homeBranchId,
    })
  } catch (error) {
    return mapDbError(error)
  }

  revalidatePath('/members')
  revalidatePath(`/members/${parsed.data.memberId}`)
  revalidatePath(`/members/${parsed.data.memberId}/edit`)

  return { success: 'Member details saved.' }
}

export async function markMemberLeft(
  _prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  await requirePermission('members.edit')

  const parsed = memberLeaveSchema.safeParse({
    memberId: formData.get('memberId'),
    reason: formData.get('reason') ?? undefined,
  })

  if (!parsed.success) {
    return { error: 'That member could not be updated.' }
  }

  try {
    await setMemberLeft(parsed.data.memberId, parsed.data.reason)
  } catch (error) {
    return mapDbError(error)
  }

  revalidatePath('/members')
  revalidatePath(`/members/${parsed.data.memberId}`)

  return { success: 'Marked as left.' }
}

export async function reactivateMember(
  _prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  await requirePermission('members.edit')

  const parsed = memberIdSchema.safeParse({ memberId: formData.get('memberId') })

  if (!parsed.success) {
    return { error: 'That member could not be updated.' }
  }

  try {
    await reactivateMemberRpc(parsed.data.memberId)
  } catch (error) {
    return mapDbError(error)
  }

  revalidatePath('/members')
  revalidatePath(`/members/${parsed.data.memberId}`)

  return { success: 'Member reactivated.' }
}


/**
 * Archive, restore, and -- for the owner alone -- delete.
 *
 * The three are deliberately separate actions rather than one with a mode: the
 * confirmation each needs is different, and so is who may run it.
 */
export async function archiveMember(
  _prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  await requirePermission('members.edit')

  const parsed = memberArchiveSchema.safeParse({
    memberId: formData.get('memberId'),
    reason: formData.get('reason') ?? undefined,
  })

  if (!parsed.success) {
    return { error: 'That member could not be archived.' }
  }

  try {
    await archiveMemberRpc(parsed.data.memberId, parsed.data.reason)
  } catch (error) {
    return mapDbError(error)
  }

  revalidatePath('/members')
  revalidatePath(`/members/${parsed.data.memberId}`)

  return { success: 'Member archived.' }
}

export async function restoreMember(
  _prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  await requirePermission('members.edit')

  const parsed = memberIdSchema.safeParse({ memberId: formData.get('memberId') })

  if (!parsed.success) {
    return { error: 'That member could not be restored.' }
  }

  try {
    await restoreMemberRpc(parsed.data.memberId)
  } catch (error) {
    return mapDbError(error)
  }

  revalidatePath('/members')
  revalidatePath(`/members/${parsed.data.memberId}`)

  return { success: 'Member restored.' }
}

/**
 * The irreversible one. requirePermission('members.delete') keeps a non-owner out of the action, the
 * delete policy keeps them out of the row, and the typed name keeps the owner
 * from deleting the profile they merely had open. All three, because this
 * takes the member's payment history with it.
 */
export async function deleteMember(
  _prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  await requirePermission('members.delete')

  const parsed = memberDeleteSchema.safeParse({
    memberId: formData.get('memberId'),
    confirmName: formData.get('confirmName'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  const member = await getMember(parsed.data.memberId)
  if (!member) {
    return { error: 'That member could not be found.' }
  }

  if (
    member.full_name.trim().toLowerCase() !== parsed.data.confirmName.toLowerCase()
  ) {
    return {
      fieldErrors: { confirmName: ['That does not match the member\'s name.'] },
    }
  }

  let deleted: boolean
  try {
    deleted = await deleteMemberRow(parsed.data.memberId)
  } catch (error) {
    return mapDbError(error)
  }

  // RLS refuses the row rather than raising, so nothing deleted means the
  // caller is not the owner of this org -- not that the member had gone.
  if (!deleted) {
    return { error: 'Only the gym owner can delete a member.' }
  }

  // The photo outlives the row it belonged to: storage has no foreign key.
  if (member.photo_path) {
    await removeMemberPhoto(member.photo_path).catch(() => {})
  }

  revalidatePath('/members')
  revalidatePath('/')

  redirect('/members?done=member-deleted')
}

/**
 * Hand a member an RFID card. The desk names it by the number printed on it,
 * by a recent tap on a reader (the picker), by a typed UID, or by number and
 * UID together when the printed card's chip is not linked yet. A printed
 * number goes through assign_card_stock_to_member(), which links the chip if
 * needed and then delegates to assign_member_card(); a bare UID goes to
 * assign_member_card() directly. Both refuse a card that is live for someone
 * else, by member code.
 */
export async function assignMemberCard(
  _prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  await requirePermission('cards.view')

  const parsed = assignByCardNoSchema.safeParse({
    memberId: formData.get('memberId'),
    cardNo: formData.get('cardNo') ?? '',
    cardUid: formData.get('cardUid') ?? '',
    replace: formData.get('replace') ?? undefined,
  })
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  const { memberId, cardNo, cardUid, replace } = parsed.data

  try {
    if (cardNo !== undefined) {
      await assignCardStockToMember({ memberId, cardNo, cardUid, replace })
    } else {
      await assignMemberCardRpc({ memberId, cardUid: cardUid as string, replace })
    }
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The card could not be assigned.') }
  }

  revalidatePath(`/members/${memberId}`)
  revalidatePath('/members')
  revalidatePath('/cards')
  return { success: 'Card assigned. Door access follows membership status and dues.' }
}

/** Lost, stolen, handed back. The reason is kept on the card's history row. */
export async function revokeMemberCard(
  _prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  await requirePermission('cards.view')

  const parsed = revokeMemberCardSchema.safeParse({
    memberId: formData.get('memberId'),
    reason: formData.get('reason'),
  })
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  try {
    await revokeMemberCardRpc(parsed.data)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The card could not be revoked.') }
  }

  revalidatePath(`/members/${parsed.data.memberId}`)
  return { success: 'Card revoked. The reader refuses it from now on.' }
}

/**
 * Close a renewal request from the balance page without renewing. Renewing
 * the member closes it by itself (the memberships trigger), so this is for the
 * odd case -- a request already dealt with some other way -- and for a no. The
 * RPC refuses a request that is already closed or outside the caller's branches.
 */
export async function handleRenewalRequest(
  _prevState: MemberFormState,
  formData: FormData
): Promise<MemberFormState> {
  await requirePermission('members.edit')

  const parsed = handleRenewalRequestSchema.safeParse({
    id: formData.get('requestId'),
    status: formData.get('status'),
    note: formData.get('note') ?? undefined,
  })
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  try {
    await handleRenewalRequestRpc(parsed.data.id, parsed.data.status, parsed.data.note)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The request could not be updated.') }
  }

  revalidatePath('/members/requests')
  revalidatePath('/members')
  revalidatePath('/members/[id]', 'page')
  return {
    success: parsed.data.status === 'done' ? 'Marked done.' : 'Request rejected.',
  }
}

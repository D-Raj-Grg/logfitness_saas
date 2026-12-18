'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { requirePermission } from '@/lib/auth'
import {
  enqueueNotification,
  previewNotificationTemplate,
} from '@/lib/db/notifications'
import {
  assignStaffCard as assignStaffCardRpc,
  revokeStaffCard as revokeStaffCardRpc,
} from '@/lib/db/staff-cards'
import { rpcErrorMessage } from '@/lib/rpc-error'
import { assignableRoles, coversBranches, type CurrentStaff, type StaffRole } from '@/lib/roles'
import { createAdminClient } from '@/lib/supabase/admin'
import { siteOrigin } from '@/lib/site-origin'
import { staffAccountIsExclusive } from '@/lib/staff-account'
import { createClient } from '@/lib/supabase/server'
import {
  assignStaffCardSchema,
  revokeStaffCardSchema,
} from '@/lib/validation/staff-cards'
import {
  deleteRoleSchema,
  inviteStaffSchema,
  resetStaffPasswordSchema,
  saveRoleSchema,
  setStaffStatusSchema,
  staffIdSchema,
  updateStaffAssignmentSchema,
  type SaveRoleInput,
} from '@/lib/validation/staff'

export type StaffFormState = {
  error?: string
  success?: string
  /** `success` carries something to pass on or act on, so it stays on screen. */
  sticky?: boolean
  fieldErrors?: Record<string, string[]>
}

type SupabaseServer = Awaited<ReturnType<typeof createClient>>

/**
 * The role a form picked, read back from the database. The form also sends the
 * role's access level (the branch rules key on it); a mismatch means the page was
 * stale or the request forged, and either way it is refused rather than
 * trusted. Also applies the assignableRoles ceiling, so a manager cannot hand
 * out a custom role built on manager or owner.
 */
async function resolvePickedRole(
  supabase: SupabaseServer,
  actor: { orgId: string; role: StaffRole },
  roleId: string,
  claimedBase: StaffRole
): Promise<{ id: string; base_role: StaffRole } | { fieldError: string }> {
  const { data: picked } = await supabase
    .from('staff_roles')
    .select('id, base_role')
    .eq('id', roleId)
    .eq('org_id', actor.orgId)
    .maybeSingle()

  if (!picked) {
    return { fieldError: 'That role no longer exists. Reload the page and pick again.' }
  }
  if (picked.base_role !== claimedBase) {
    return { fieldError: 'That role has changed. Reload the page and pick again.' }
  }
  if (!assignableRoles(actor.role).includes(picked.base_role)) {
    return { fieldError: 'You cannot give someone that role.' }
  }
  return picked
}

export async function inviteStaff(
  _prevState: StaffFormState,
  formData: FormData
): Promise<StaffFormState> {
  const staff = await requirePermission('staff.edit')

  const parsed = inviteStaffSchema.safeParse({
    fullName: formData.get('fullName'),
    email: formData.get('email'),
    phone: formData.get('phone') ?? undefined,
    roleId: formData.get('roleId'),
    role: formData.get('role'),
    branchIds: formData.getAll('branchIds').map(String),
    mode: formData.get('mode') ?? undefined,
    password: formData.get('password') ?? undefined,
    confirm: formData.get('confirm') ?? undefined,
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  // RLS stops a manager from creating an owner, but it does permit a manager to
  // create another manager. That is wider than the product intends, so the
  // ceiling is applied here, from the same table the form renders its options
  // from. RLS remains the backstop; this states the rule.
  if (!assignableRoles(staff.role).includes(parsed.data.role)) {
    return {
      fieldErrors: {
        roleId: ['You cannot give someone that role.'],
      },
    }
  }

  const supabase = await createClient()

  const picked = await resolvePickedRole(supabase, staff, parsed.data.roleId, parsed.data.role)
  if ('fieldError' in picked) {
    return { fieldErrors: { roleId: [picked.fieldError] } }
  }

  // org_id is set from the caller's own staff record rather than the form, and
  // the RLS insert policy independently rejects any org but their own.
  const { data: invited, error } = await supabase
    .from('staff')
    .insert({
      org_id: staff.orgId,
      full_name: parsed.data.fullName,
      email: parsed.data.email,
      phone: parsed.data.phone,
      // Both, so every trigger sees the derived access level on the same write.
      role_id: picked.id,
      role: picked.base_role,
      branch_ids: picked.base_role === 'owner' ? [] : parsed.data.branchIds,
      status: 'invited',
      invited_by: staff.staffId,
    })
    .select('id')
    .single()

  if (error) {
    if (error.code === '23505') {
      const { data: trashed } = await supabase
        .from('staff')
        .select('id')
        .eq('org_id', staff.orgId)
        .eq('email', parsed.data.email)
        .not('deleted_at', 'is', null)
        .maybeSingle()
      if (trashed) {
        return {
          error: 'That email belongs to someone in the trash. Restore them from the trash instead.',
        }
      }
      return { error: 'Someone with that email address is already on your team.' }
    }
    return { error: error.message }
  }

  if (parsed.data.mode === 'activate') {
    const result = await setStaffPassword(staff, invited.id, parsed.data.password)
    revalidatePath('/staff')
    if (result.error) {
      // The row exists either way; saying only "failed" would invite a second
      // try that then hits "already on your team".
      return {
        success: `${parsed.data.fullName} was added as Invited, but could not be activated: ${result.error} Use Activate on their row to try again.`,
        sticky: true,
      }
    }
    return result
  }

  // Until Phase 5 an invited person was simply told, by whoever invited them,
  // to go and sign up. Now the invitation is queued as an email -- and if the
  // gym has no email gateway the message lands in the log as `skipped`, so the
  // flow behaves exactly as it did before rather than failing the invite. An
  // invitation that was created must never be rolled back because a message
  // could not be sent.
  let emailed = false
  try {
    const template = await previewNotificationTemplate(
      staff.orgId,
      'staff_invite',
      'email',
      'en'
    )

    const vars = {
      member_name: parsed.data.fullName,
      name: parsed.data.fullName,
      gym_name: staff.orgName,
      email: parsed.data.email,
    }
    const fill = (text: string | null) =>
      (text ?? '').replace(
        /\{\{([a-z_]+)\}\}/g,
        (_match, key: string) => (vars as Record<string, string>)[key] ?? ''
      )

    const messageId = await enqueueNotification({
      channel: 'email',
      event: 'staff_invite',
      to: parsed.data.email,
      subject: fill(template?.subject ?? null) || `You have been invited to ${staff.orgName}`,
      body: fill(template?.body ?? null),
      staffId: invited.id,
      dedupeKey: `staff_invite:${invited.id}`,
    })

    // A message is enqueued whether or not a gateway exists -- an org with no
    // email account gets a `skipped` row saying so. Read the status back rather
    // than assuming, because telling someone an email is on its way when none
    // is means they stop chasing.
    const { data: message } = await supabase
      .from('notification_messages')
      .select('status')
      .eq('id', messageId)
      .maybeSingle()

    emailed = message?.status === 'queued'
  } catch {
    // Same reasoning: the person is on the team either way.
  }

  revalidatePath('/staff')
  revalidatePath('/notifications')

  return emailed
    ? {
        success: `${parsed.data.fullName} was invited and an email is on its way to ${parsed.data.email}.`,
      }
    : {
        success: `${parsed.data.fullName} is on the list as Invited, but no email went out because this gym has no email set up. Use "Copy invite" on their row and send it yourself, or press Activate to set a password for them.`,
        sticky: true,
      }
}

export async function setStaffStatus(
  _prevState: StaffFormState,
  formData: FormData
): Promise<StaffFormState> {
  const actor = await requirePermission('staff.edit')

  const parsed = setStaffStatusSchema.safeParse({
    staffId: formData.get('staffId'),
    status: formData.get('status'),
  })

  if (!parsed.success) {
    return { error: 'That staff member could not be updated.' }
  }

  if (parsed.data.staffId === actor.staffId) {
    return { error: 'You cannot change your own status.' }
  }

  const supabase = await createClient()

  // Read the target first so the refusal is a message rather than an opaque
  // RLS rejection, and so a manager cannot deactivate an owner.
  const { data: target } = await supabase
    .from('staff')
    .select('id, role, auth_user_id')
    .eq('id', parsed.data.staffId)
    .maybeSingle()

  if (!target) {
    return { error: 'That staff member could not be found.' }
  }

  if (target.role === 'owner' && actor.role !== 'owner') {
    return { error: 'Only an owner can change another owner.' }
  }

  // Reactivating someone who never signed up puts them back to "awaiting
  // signup", not "active": an active row with no account behind it looks
  // fine in the table and then cannot be linked or given a password.
  const status =
    parsed.data.status === 'active' && !target.auth_user_id ? 'invited' : parsed.data.status

  const { error } = await supabase
    .from('staff')
    .update({ status })
    .eq('id', parsed.data.staffId)
    // Redundant next to RLS and the read above, but it keeps the blast radius
    // of any future policy change to a single org.
    .eq('org_id', actor.orgId)

  if (error) {
    return { error: error.message }
  }

  revalidatePath('/staff')
  revalidatePath(`/staff/${parsed.data.staffId}`)
  return { success: 'Updated.' }
}

export async function updateStaffAssignment(
  _prevState: StaffFormState,
  formData: FormData
): Promise<StaffFormState> {
  const actor = await requirePermission('staff.edit')

  const parsed = updateStaffAssignmentSchema.safeParse({
    staffId: formData.get('staffId'),
    roleId: formData.get('roleId'),
    role: formData.get('role'),
    branchIds: formData.getAll('branchIds').map(String),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  // The same ceiling inviteStaff applies: a manager staffs their own floor and
  // cannot create peers or superiors. RLS is the backstop; this states the rule.
  if (!assignableRoles(actor.role).includes(parsed.data.role)) {
    return { fieldErrors: { roleId: ['You cannot give someone that role.'] } }
  }

  if (parsed.data.staffId === actor.staffId) {
    return { error: 'You cannot change your own role or branches here.' }
  }

  // A manager may only assign branches they cover themselves.
  if (actor.role !== 'owner') {
    const outside = parsed.data.branchIds.filter((id) => !actor.branchIds.includes(id))
    if (outside.length > 0) {
      return { fieldErrors: { branchIds: ['You can only assign branches you work at.'] } }
    }
  }

  const supabase = await createClient()

  // Read the target first, same as setStaffStatus: none of the checks above
  // inspect the target's *current* role, so without this a manager aiming at
  // an owner or a peer manager would sail past every one of them, RLS would
  // then filter the update to zero rows, and -- with no .select() chained --
  // PostgREST reports that as success. Reading first turns that silent no-op
  // into a message.
  const { data: target } = await supabase
    .from('staff')
    .select('id, role')
    .eq('id', parsed.data.staffId)
    .maybeSingle()

  if (!target) {
    return { error: 'That staff member could not be found.' }
  }

  if (target.role === 'owner' && actor.role !== 'owner') {
    return { error: 'Only an owner can change another owner.' }
  }

  if (target.role === 'manager' && actor.role !== 'owner') {
    return { error: 'You cannot reassign another manager.' }
  }

  const picked = await resolvePickedRole(supabase, actor, parsed.data.roleId, parsed.data.role)
  if ('fieldError' in picked) {
    return { fieldErrors: { roleId: [picked.fieldError] } }
  }

  const { data: updated, error } = await supabase
    .from('staff')
    .update({
      // role_id and its access level together: a_staff_sync_role derives role
      // from role_id anyway, and the guard triggers judge the result.
      role_id: picked.id,
      role: picked.base_role,
      branch_ids: picked.base_role === 'owner' ? [] : parsed.data.branchIds,
    })
    .eq('id', parsed.data.staffId)
    // Without this, a zero-row RLS-filtered update returns no error and no
    // data, and the two checks above are the only things standing between
    // that and a false "Saved."
    .select('id')

  if (error) {
    // The guard triggers raise with a sentence worth showing (last owner,
    // your own role, a manager's reach).
    return { error: rpcErrorMessage(error, 'That staff member could not be updated.') }
  }

  if (!updated || updated.length === 0) {
    return { error: 'That staff member could not be updated.' }
  }

  revalidatePath('/staff')
  revalidatePath(`/staff/${parsed.data.staffId}`)
  // The access level lives in their session claims, so a change there waits for
  // a fresh sign-in. A different role on the same level only changes the
  // permission set, which get_my_permissions() reads on every request.
  if (picked.base_role === target.role) {
    return { success: 'Saved. Their new permissions apply on their next page load.' }
  }
  return { success: 'Saved. It takes effect the next time they sign in.' }
}

export async function resetStaffPassword(
  _prevState: StaffFormState,
  formData: FormData
): Promise<StaffFormState> {
  const actor = await requirePermission('staff.edit')

  const parsed = resetStaffPasswordSchema.safeParse({
    staffId: formData.get('staffId'),
    password: formData.get('password'),
    confirm: formData.get('confirm'),
  })

  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  return setStaffPassword(actor, parsed.data.staffId, parsed.data.password)
}

/**
 * Give a colleague a working login with this password: resets an account they
 * already have, or creates one for someone who never signed up. Shared by
 * "Reset password", "Activate" and "Activate now" in the Add staff panel. Callers
 * have checked staff.edit; everything about the target is checked here.
 */
async function setStaffPassword(
  actor: CurrentStaff,
  staffId: string,
  password: string
): Promise<StaffFormState> {
  if (staffId === actor.staffId) {
    return { error: 'Change your own password from the sign-in page instead.' }
  }

  const supabase = await createClient()

  // The RLS-bound read is the authorisation step: it only returns a row from
  // the actor's own org. Everything below trusts auth_user_id because it came
  // from here, not from the form.
  const { data: target } = await supabase
    .from('staff')
    .select('id, role, status, auth_user_id, account_link, email, full_name, branch_ids')
    .eq('id', staffId)
    .eq('org_id', actor.orgId)
    .maybeSingle()

  if (!target) {
    return { error: 'That staff member could not be found.' }
  }

  // Same ceiling as reassignment: a manager staffs their own floor.
  if (!assignableRoles(actor.role).includes(target.role)) {
    return { error: 'You cannot reset that person\'s password.' }
  }

  // ...and only on their own branches: every branch of the target must be one
  // the manager covers. Owners are unrestricted. (RLS lets a manager read every
  // colleague in the org, and this action then writes with the service role, so
  // the branch rule has to be stated here.)
  if (!coversBranches(actor, target.branch_ids)) {
    return { error: 'You cannot reset that person\'s password.' }
  }

  let admin
  try {
    admin = createAdminClient()
  } catch {
    return { error: 'Password resets are not configured on this server yet.' }
  }

  let authUserId = target.auth_user_id

  // A password is only ever written to an account that is demonstrably this
  // person's own, and that has two halves, both checked before any side effect.
  //
  // PROVENANCE (staff.account_link, set only by the database): the row's login
  // was linked by the account holder themselves ('self') or created by this very
  // flow ('created'). An 'adopted' link (a pre-existing auth user attached by
  // email on a manager's say-so), a missing label or an unknown one is NEVER a
  // password write, however clean the account looks afterwards: a manager can
  // edit the email of an unlinked row, so "adopt, then reset again" would
  // otherwise turn any unreferenced login into one they can set the password
  // of. Those rows get the reset email instead and the mailbox owner stays in
  // control. Migration 20261210083338.
  //
  // EXCLUSIVITY: same email as the staff row, no other staff row or member on
  // it. staff.auth_user_id is not client-writable (migration 20261210060000),
  // so this is the second wall: it keeps "reset that staff member" from ever
  // changing someone else's login. Generic copy on purpose; the reason stays in
  // the log.
  const passwordWritable = target.account_link === 'self' || target.account_link === 'created'
  let resetEmailOnly = false

  if (authUserId) {
    if (passwordWritable) {
      const exclusive = await staffAccountIsExclusive(admin, authUserId, target)
      if (!exclusive.ok) {
        console.error('resetStaffPassword account refused', exclusive.reason)
        return { error: 'You cannot reset that person\'s password.' }
      }
    } else {
      // The label is one of a fixed set (or null), so it is safe to log.
      console.error('resetStaffPassword reset email only', target.account_link ?? 'unlabelled')
      resetEmailOnly = true
    }
  }

  // An unlinked row means one of two things: they signed up but the link
  // never happened (a reactivated row used to block it), or they never signed
  // up at all. The RPC adopts an existing account by email and returns null
  // when there is none -- in which case the account is created here, with
  // this password, so "reset" doubles as "set up". Either way the row ends up
  // linked, and current_staff() can find them the next time they sign in.
  //
  // The password is only ever written to an account this flow created inside
  // this call (or one already labelled self/created, above). An account merely
  // adopted here by email was created by someone else for their own purposes
  // (the RPC refuses one that is already staff elsewhere, but a lone signup
  // still qualifies), and overwriting its password would take it from them.
  // They get a reset email instead, so the mailbox owner stays in control.
  let created = false
  if (!authUserId) {
    const { data: linked, error: linkError } = await supabase.rpc(
      'link_staff_account_by_email',
      { p_staff_id: target.id }
    )
    if (linkError) {
      return { error: linkError.message }
    }
    authUserId = linked
    resetEmailOnly = Boolean(linked)

    if (!authUserId) {
      const { data: account, error: createError } = await admin.auth.admin.createUser({
        email: target.email,
        password,
        // Deliberate: the owner or manager is creating a login with a password
        // they chose, for a staff email inside their own org, so there is no
        // mailbox verification to wait for. createUser fails if the email
        // already has an account, so this can never take over an existing login.
        email_confirm: true,
        user_metadata: { full_name: target.full_name },
      })
      if (createError) {
        return { error: createError.message }
      }
      created = true
      authUserId = account.user.id

      const { data: relinked, error: relinkError } = await supabase.rpc(
        'link_staff_account_by_email',
        { p_staff_id: target.id }
      )
      if (relinkError) {
        return { error: relinkError.message }
      }
      // The row's email can be edited between the create and the relink (it is
      // unlinked, so managers may). If the relink found a DIFFERENT account,
      // the row is now linked to that one as 'adopted' and the account made here
      // is not its login: do not say "Account created".
      if (relinked !== authUserId) {
        console.error('resetStaffPassword relink mismatch')
        return { error: 'Something went wrong' }
      }

      // The database labelled that link 'adopted' (it found an existing user by
      // email); this flow made the account, so promote it. A compare-and-set:
      // this row, still linked to that account, still 'adopted'. A failure
      // leaves the label 'adopted' -- the safe side: the next reset sends an
      // email instead of writing a password -- and is logged by code.
      const { data: marked, error: markError } = await admin
        .from('staff')
        .update({ account_link: 'created' })
        .eq('id', target.id)
        .eq('auth_user_id', authUserId)
        .eq('account_link', 'adopted')
        .select('id')
      if (markError || marked?.length !== 1) {
        console.error('resetStaffPassword mark created failed', markError?.code ?? 'no_row')
      }
    }
  }

  // A row still marked "awaiting signup" is now signed up.
  if (target.status === 'invited') {
    const { error: activateError } = await supabase
      .from('staff')
      .update({ status: 'active' })
      .eq('id', target.id)
      .eq('org_id', actor.orgId)
    if (activateError) {
      return { error: rpcErrorMessage(activateError, 'They could not be marked active.') }
    }
  }

  if (resetEmailOnly) {
    await supabase.auth.resetPasswordForEmail(target.email, {
      // /forgot-password, not /auth/callback: this email is sent from the
      // actor's session, so its PKCE code can never be exchanged in the
      // target's browser. The link lands on the page where they ask for their
      // own, which does work.
      redirectTo: `${siteOrigin()}/forgot-password`,
    })
    revalidatePath('/staff')
    revalidatePath(`/staff/${target.id}`)
    return {
      success: `${target.full_name} already had an account with ${target.email}, so it was linked and a password reset email was sent to them instead. They can also use "Forgot your password?" on the sign-in page.`,
      sticky: true,
    }
  }

  if (!created) {
    const { error } = await admin.auth.admin.updateUserById(authUserId, { password })
    if (error) {
      return { error: error.message }
    }
  }

  revalidatePath('/staff')
  revalidatePath(`/staff/${target.id}`)

  return {
    success: created
      ? `Account created. ${target.full_name} can sign in with ${target.email} and this password.`
      : 'Password changed. They can sign in with it straight away.',
  }
}

/**
 * Hand a staff member an RFID card. The UID comes from a recent tap on a reader
 * (the picker) or is typed in; it is normalised and checked here and again in
 * assign_staff_card(), which also enforces who may card whom (a manager only
 * their own front desk and trainers) and refuses a card that is live for
 * someone else. Its sentences are written for the person at the screen.
 */
export async function assignStaffCard(
  _prevState: StaffFormState,
  formData: FormData
): Promise<StaffFormState> {
  await requirePermission('staff.edit')

  const parsed = assignStaffCardSchema.safeParse({
    staffId: formData.get('staffId'),
    cardUid: formData.get('cardUid') ?? '',
    replace: formData.get('replace') ?? undefined,
  })
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  try {
    await assignStaffCardRpc(parsed.data)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The card could not be assigned.') }
  }

  revalidatePath(`/staff/${parsed.data.staffId}`)
  return { success: 'Card assigned. Tapping it at the door now clocks them in or out.' }
}

/** Lost, stolen, handed back. The reason is kept on the card's history row. */
export async function revokeStaffCard(
  _prevState: StaffFormState,
  formData: FormData
): Promise<StaffFormState> {
  await requirePermission('staff.edit')

  const parsed = revokeStaffCardSchema.safeParse({
    staffId: formData.get('staffId'),
    reason: formData.get('reason'),
  })
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors }
  }

  try {
    await revokeStaffCardRpc(parsed.data)
  } catch (error) {
    return { error: rpcErrorMessage(error, 'The card could not be revoked.') }
  }

  revalidatePath(`/staff/${parsed.data.staffId}`)
  return { success: 'Card revoked. The reader refuses it from now on.' }
}

// --- Roles -------------------------------------------------------------------

export type RoleActionResult = { error: string } | { ok: true; id?: string }

/**
 * Create (input.id null) or update a role and replace its permission set, in
 * one RPC. save_staff_role checks roles.manage and that the role sits below the
 * caller's own, works out a custom role's access level from its keys, and
 * refuses keys the caller may not give; its sentences go to the screen.
 */
async function saveRole(input: SaveRoleInput): Promise<RoleActionResult> {
  await requirePermission('roles.manage')

  const parsed = saveRoleSchema.safeParse(input)
  if (!parsed.success) {
    const first = parsed.error.issues[0]
    return { error: first?.message ?? 'That role could not be saved.' }
  }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('save_staff_role', {
    // The generated types read _id as non-null, but null is how the RPC is
    // told to create.
    _id: parsed.data.id as string,
    _name: parsed.data.name,
    _description: parsed.data.description,
    _color: parsed.data.color,
    _permission_keys: [...new Set(parsed.data.permissionKeys)],
  })

  if (error) {
    if (error.code === '23505') {
      return { error: 'A role with that name already exists.' }
    }
    return { error: rpcErrorMessage(error, 'That role could not be saved.') }
  }

  revalidatePath('/staff')
  return { ok: true, id: data }
}

export async function createRole(input: Omit<SaveRoleInput, 'id'>): Promise<RoleActionResult> {
  return saveRole({ ...input, id: null })
}

export async function updateRole(id: string, input: Omit<SaveRoleInput, 'id'>): Promise<RoleActionResult> {
  return saveRole({ ...input, id })
}

/**
 * Delete a custom role. RLS and guard_staff_role_row refuse a built-in one.
 * Anyone on it keeps their account: staff.role_id goes null and
 * get_my_permissions() falls back to the built-in role for their access level.
 */
export async function deleteRole(id: string): Promise<RoleActionResult> {
  const actor = await requirePermission('roles.manage')

  const parsed = deleteRoleSchema.safeParse({ id })
  if (!parsed.success) return { error: 'That role could not be found.' }

  const supabase = await createClient()
  const { data: role } = await supabase
    .from('staff_roles')
    .select('id, is_system')
    .eq('id', parsed.data.id)
    .eq('org_id', actor.orgId)
    .maybeSingle()

  if (!role) return { error: 'That role could not be found.' }
  if (role.is_system) return { error: 'Built-in roles cannot be deleted.' }

  const { data: deleted, error } = await supabase
    .from('staff_roles')
    .delete()
    .eq('id', parsed.data.id)
    .eq('org_id', actor.orgId)
    .select('id')

  if (error) return { error: rpcErrorMessage(error, 'That role could not be deleted.') }
  if (!deleted || deleted.length === 0) return { error: 'That role could not be deleted.' }

  revalidatePath('/staff')
  return { ok: true }
}

/**
 * Trash: the person leaves the team list and cannot sign in, and everything
 * that names them (payments, check-ins, sessions) stays as it was. The
 * a_staff_trash trigger forces them inactive and repeats the checks here.
 */
async function loadTrashTarget(actor: CurrentStaff, staffId: string) {
  const supabase = await createClient()
  const { data: target } = await supabase
    .from('staff')
    .select('id, full_name, role, branch_ids, deleted_at')
    .eq('id', staffId)
    .eq('org_id', actor.orgId)
    .maybeSingle()
  return { supabase, target }
}

export async function trashStaff(staffId: string): Promise<RoleActionResult> {
  const actor = await requirePermission('staff.edit')
  const parsed = staffIdSchema.safeParse({ staffId })
  if (!parsed.success) return { error: 'That staff member could not be found.' }
  if (parsed.data.staffId === actor.staffId) {
    return { error: 'You cannot move yourself to the trash.' }
  }

  const { supabase, target } = await loadTrashTarget(actor, parsed.data.staffId)
  if (!target) return { error: 'That staff member could not be found.' }
  if (target.deleted_at) return { ok: true }
  if (!assignableRoles(actor.role).includes(target.role)) {
    return { error: 'You cannot remove someone at or above your own level.' }
  }
  if (actor.role !== 'owner' && !coversBranches(actor, target.branch_ids)) {
    return { error: 'They work at a branch you do not run.' }
  }

  const { data: updated, error } = await supabase
    .from('staff')
    .update({ deleted_at: new Date().toISOString(), status: 'inactive' })
    .eq('id', target.id)
    .eq('org_id', actor.orgId)
    .select('id')

  if (error) return { error: rpcErrorMessage(error, 'They could not be moved to the trash.') }
  if (!updated || updated.length === 0) {
    return { error: 'They could not be moved to the trash.' }
  }

  revalidatePath('/staff')
  revalidatePath(`/staff/${target.id}`)
  return { ok: true }
}

/** Back from the trash as Deactivated; Reactivate is a separate, deliberate step. */
export async function restoreStaff(staffId: string): Promise<RoleActionResult> {
  const actor = await requirePermission('staff.edit')
  const parsed = staffIdSchema.safeParse({ staffId })
  if (!parsed.success) return { error: 'That staff member could not be found.' }

  const { supabase, target } = await loadTrashTarget(actor, parsed.data.staffId)
  if (!target) return { error: 'That staff member could not be found.' }
  if (!target.deleted_at) return { ok: true }
  if (!assignableRoles(actor.role).includes(target.role)) {
    return { error: 'You cannot restore someone at or above your own level.' }
  }
  if (actor.role !== 'owner' && !coversBranches(actor, target.branch_ids)) {
    return { error: 'They work at a branch you do not run.' }
  }

  const { data: updated, error } = await supabase
    .from('staff')
    .update({ deleted_at: null })
    .eq('id', target.id)
    .eq('org_id', actor.orgId)
    .select('id')

  if (error) return { error: rpcErrorMessage(error, 'They could not be restored.') }
  if (!updated || updated.length === 0) return { error: 'They could not be restored.' }

  revalidatePath('/staff')
  revalidatePath(`/staff/${target.id}`)
  return { ok: true }
}

/**
 * Owners only (RLS), and only from the trash (guard_staff_hard_delete). Anyone
 * with history -- payments taken, members checked in, sessions -- is still
 * named by it, so the database refuses and they stay in the trash.
 */
export async function deleteStaffForever(staffId: string): Promise<RoleActionResult> {
  const actor = await requirePermission('staff.edit')
  if (actor.role !== 'owner') return { error: 'Only an owner can delete someone for good.' }
  const parsed = staffIdSchema.safeParse({ staffId })
  if (!parsed.success) return { error: 'That staff member could not be found.' }
  if (parsed.data.staffId === actor.staffId) return { error: 'You cannot delete yourself.' }

  const { supabase, target } = await loadTrashTarget(actor, parsed.data.staffId)
  if (!target) return { error: 'That staff member could not be found.' }
  if (!target.deleted_at) return { error: 'Move them to the trash first.' }

  const { data: deleted, error } = await supabase
    .from('staff')
    .delete()
    .eq('id', target.id)
    .eq('org_id', actor.orgId)
    .select('id')

  if (error) {
    if (error.code === '23503') {
      return {
        error: `${target.full_name} has history here (payments, check-ins or sessions), so they stay in the trash. They cannot sign in and do not show in any list.`,
      }
    }
    return { error: rpcErrorMessage(error, 'They could not be deleted.') }
  }
  if (!deleted || deleted.length === 0) return { error: 'They could not be deleted.' }

  revalidatePath('/staff')
  return { ok: true }
}

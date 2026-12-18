import { z } from 'zod'

import { emailSchema, passwordSchema } from '@/lib/validation/auth'

export const staffRoleSchema = z.enum([
  'owner',
  'manager',
  'front_desk',
  'trainer',
])

export const inviteStaffSchema = z
  .object({
    fullName: z
      .string()
      .trim()
      .min(1, 'Name is required')
      .max(120, 'Name is too long'),
    email: emailSchema,
    phone: z
      .string()
      .trim()
      .max(32, 'Phone number is too long')
      .optional()
      .transform((value) => (value ? value : null)),
    // The role picked (built-in or custom). `role` is its access level, sent
    // alongside so the branch rules below can key on it; the action re-reads
    // the role row and refuses a mismatch, so the client cannot lie about it.
    roleId: z.uuid('Pick a role'),
    role: staffRoleSchema,
    branchIds: z.array(z.uuid()).default([]),
    // 'activate' creates the login now with a password the inviter picks;
    // 'invite' leaves them to sign up with the email.
    mode: z.enum(['invite', 'activate']).default('invite'),
    password: z.string().default(''),
    confirm: z.string().default(''),
  })
  .superRefine((value, ctx) => {
    if (value.mode !== 'activate') return
    const password = passwordSchema.safeParse(value.password)
    if (!password.success) {
      ctx.addIssue({
        code: 'custom',
        message: password.error.issues[0].message,
        path: ['password'],
      })
    } else if (value.password !== value.confirm) {
      ctx.addIssue({ code: 'custom', message: 'Passwords do not match', path: ['confirm'] })
    }
  })
  // Mirrors the validate_staff_branches trigger. Checking here too turns a
  // database exception into a message next to the right field.
  .refine(
    (value) => value.role !== 'manager' || value.branchIds.length >= 1,
    { message: 'Assign at least one branch', path: ['branchIds'] }
  )
  .refine(
    (value) =>
      !['front_desk', 'trainer'].includes(value.role) ||
      value.branchIds.length === 1,
    { message: 'Assign exactly one branch', path: ['branchIds'] }
  )

export const staffStatusSchema = z.enum(['invited', 'active', 'inactive'])

export const setStaffStatusSchema = z.object({
  staffId: z.uuid(),
  status: staffStatusSchema,
})

export const staffIdSchema = z.object({ staffId: z.uuid() })

export const updateStaffAssignmentSchema = z
  .object({
    staffId: z.uuid(),
    roleId: z.uuid('Pick a role'),
    role: staffRoleSchema,
    branchIds: z.array(z.uuid()),
  })
  .refine(
    (value) => value.role !== 'manager' || value.branchIds.length >= 1,
    { message: 'Assign at least one branch', path: ['branchIds'] }
  )
  .refine(
    (value) =>
      !['front_desk', 'trainer'].includes(value.role) ||
      value.branchIds.length === 1,
    { message: 'Assign exactly one branch', path: ['branchIds'] }
  )

/** Colours a role can wear; mirrors ROLE_COLORS in components/staff/role-colors.ts. */
export const ROLE_COLOR_NAMES = [
  'red',
  'orange',
  'amber',
  'green',
  'teal',
  'blue',
  'violet',
  'pink',
  'slate',
] as const

export const roleColorSchema = z.enum(ROLE_COLOR_NAMES)

/** Create (id absent) or update a role. Mirrors save_staff_role's arguments. */
export const saveRoleSchema = z.object({
  id: z.uuid().nullable().default(null),
  name: z
    .string()
    .trim()
    .min(1, 'Give the role a name')
    .max(60, 'Keep the name under 60 characters'),
  description: z
    .string()
    .trim()
    .max(200, 'Keep the description under 200 characters')
    .default(''),
  color: roleColorSchema,
  permissionKeys: z.array(z.string().min(1).max(64)).max(200),
})

export const deleteRoleSchema = z.object({ id: z.uuid() })

export type SaveRoleInput = z.input<typeof saveRoleSchema>

export const resetStaffPasswordSchema = z
  .object({
    staffId: z.uuid(),
    password: passwordSchema,
    confirm: z.string(),
  })
  .refine((value) => value.password === value.confirm, {
    message: 'Passwords do not match',
    path: ['confirm'],
  })

export type InviteStaffInput = z.infer<typeof inviteStaffSchema>

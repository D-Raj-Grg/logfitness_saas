'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { requirePermission } from '@/lib/auth'
import { getMember, updateMember } from '@/lib/db/members'
import {
  ALLOWED_PHOTO_TYPES,
  MAX_PHOTO_BYTES,
  memberPhotoPath,
  removeMemberPhoto,
  uploadMemberPhoto,
} from '@/lib/db/photos'

export type MemberPhotoState = { error?: string; success?: string }

const photoSchema = z.object({
  memberId: z.uuid('That member could not be found.'),
  photo: z
    .instanceof(File, { message: 'Choose a photo first.' })
    .refine((file) => file.size > 0, 'Choose a photo first.')
    .refine(
      (file) => ALLOWED_PHOTO_TYPES.includes(file.type),
      'Photos must be a JPEG, PNG, or WebP image.'
    )
    .refine((file) => file.size <= MAX_PHOTO_BYTES, 'Photos must be 5 MB or smaller.'),
})

/** Adds or replaces the photo alone, from the avatar on the profile. */
export async function setMemberPhoto(formData: FormData): Promise<MemberPhotoState> {
  const staff = await requirePermission('members.edit')

  const parsed = photoSchema.safeParse({
    memberId: formData.get('memberId'),
    photo: formData.get('photo'),
  })
  if (!parsed.success) return { error: parsed.error.issues[0].message }

  const { memberId, photo } = parsed.data

  try {
    const existing = await getMember(memberId)
    if (!existing) return { error: 'That member could not be found.' }

    const path = memberPhotoPath(staff.orgId, memberId, photo.type)
    await uploadMemberPhoto(path, photo)

    try {
      await updateMember(memberId, { photo_path: path })
    } catch (error) {
      // The row still points at the old photo, so the new object is an orphan.
      await removeMemberPhoto(path).catch(() => {})
      throw error
    }

    // Only after the row points somewhere else is the old object safe to drop.
    if (existing.photo_path) {
      await removeMemberPhoto(existing.photo_path).catch(() => {})
    }
  } catch {
    return { error: 'The photo could not be saved. Please try again.' }
  }

  revalidatePath('/members')
  revalidatePath(`/members/${memberId}`)
  revalidatePath(`/members/${memberId}/edit`)

  return { success: 'Photo saved.' }
}

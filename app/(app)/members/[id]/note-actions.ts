'use server'

import { revalidatePath } from 'next/cache'
import { z } from 'zod'

import { requirePermission } from '@/lib/auth'
import { addMemberNote, completeMemberNote } from '@/lib/db/member-activity'
import { isRealIsoDate, todayInTimezone } from '@/lib/format'

export type NoteState = {
  error?: string
  success?: boolean
  fieldErrors?: Record<string, string[]>
}

const addNoteSchema = z.object({
  memberId: z.uuid(),
  body: z
    .string()
    .trim()
    .min(1, 'Write a note first.')
    .max(500, 'Keep the note under 500 characters.'),
  followUpOn: z
    .string()
    .refine((value) => value === '' || isRealIsoDate(value), 'Pick a real date.')
    .refine(
      (value) => value === '' || value >= todayInTimezone(),
      'The follow-up date cannot be in the past.'
    ),
})

const doneSchema = z.object({ memberId: z.uuid(), noteId: z.uuid() })

function dbErrorMessage(error: unknown) {
  const { code } = (error ?? {}) as { code?: string }
  if (code === '42501') return 'You are not allowed to change notes for this member.'
  return 'The note was not saved. Try again.'
}

function revalidate(memberId: string) {
  revalidatePath(`/members/${memberId}`)
  revalidatePath('/')
}

export async function addNote(_prevState: NoteState, formData: FormData): Promise<NoteState> {
  await requirePermission('members.edit')

  const parsed = addNoteSchema.safeParse({
    memberId: formData.get('memberId'),
    body: formData.get('body'),
    followUpOn: formData.get('followUpOn') ?? '',
  })
  if (!parsed.success) return { fieldErrors: z.flattenError(parsed.error).fieldErrors }

  try {
    await addMemberNote(parsed.data.memberId, parsed.data.body, parsed.data.followUpOn || null)
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidate(parsed.data.memberId)
  return { success: true }
}

export async function markNoteDone(_prevState: NoteState, formData: FormData): Promise<NoteState> {
  await requirePermission('members.edit')

  const parsed = doneSchema.safeParse({
    memberId: formData.get('memberId'),
    noteId: formData.get('noteId'),
  })
  if (!parsed.success) return { error: 'That follow-up could not be found.' }

  try {
    await completeMemberNote(parsed.data.noteId)
  } catch (error) {
    return { error: dbErrorMessage(error) }
  }

  revalidate(parsed.data.memberId)
  return { success: true }
}

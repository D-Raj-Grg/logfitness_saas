'use client'

import { useRef, useTransition } from 'react'
import { Camera } from 'lucide-react'
import { toast } from 'sonner'

import { setMemberPhoto } from '@/app/(app)/members/[id]/photo-actions'
import { MemberPhoto } from '@/components/members/member-photo'
import { shrinkPhoto } from '@/lib/images/shrink-photo'

/** The profile avatar as its own "Add photo" / "Change photo" control. */
export function MemberPhotoButton({
  memberId,
  name,
  url,
}: {
  memberId: string
  name: string
  url: string | null
}) {
  const input = useRef<HTMLInputElement>(null)
  const [pending, startTransition] = useTransition()
  const label = url ? 'Change photo' : 'Add photo'

  function upload(file: File) {
    startTransition(async () => {
      const small = await shrinkPhoto(file)
      if (!small) {
        toast.error('That image could not be read. Try a JPEG or PNG.')
        return
      }
      const formData = new FormData()
      formData.set('memberId', memberId)
      formData.set('photo', small)
      try {
        const result = await setMemberPhoto(formData)
        if (result.error) toast.error(result.error)
        else toast.success(result.success)
      } catch {
        toast.error('The photo could not be uploaded. Check the connection.')
      }
    })
  }

  return (
    <div className="shrink-0">
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={pending}
        aria-busy={pending}
        className="group flex w-20 flex-col items-center gap-1 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring/40 disabled:opacity-60"
      >
        <span className="relative">
          <MemberPhoto url={url} name={name} className="size-16 text-base" />
          <span
            aria-hidden
            className="absolute -right-0.5 -bottom-0.5 flex size-6 items-center justify-center rounded-full border bg-background text-muted-foreground group-hover:text-foreground print:hidden"
          >
            <Camera className="size-3.5" />
          </span>
        </span>
        <span
          aria-live="polite"
          className="text-xs text-muted-foreground group-hover:text-foreground print:hidden"
        >
          {pending ? 'Uploading...' : label}
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0]
          // Cleared so picking the same file again after a failure still fires.
          event.target.value = ''
          if (file) upload(file)
        }}
      />
    </div>
  )
}

'use client'

import Link from 'next/link'
import { useActionState, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'

import {
  createMember,
  updateMember,
  type MemberFormState,
} from '@/app/(app)/members/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { MemberSaleFields } from '@/components/members/member-sale-fields'
import type { PlanFormContext } from '@/components/plans/plan-dialog'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useSuccessToast } from '@/hooks/use-success-toast'
import { shrinkPhoto } from '@/lib/images/shrink-photo'
import type { MemberRow } from '@/lib/db/members'
import { GENDER_LABELS, type MemberGender } from '@/lib/members'

type Branch = { id: string; name: string }

const NO_GENDER = 'unspecified'

export type MemberPrefill = {
  visitorId: string
  fullName: string
  phone: string
  branchId: string | null
}

export function MemberForm({
  member,
  branches,
  photoUrl,
  planContext,
  canSell = true,
  prefill,
}: {
  /** When present the form edits this member instead of registering one. */
  member?: MemberRow
  /** Branches the caller may register into -- already narrowed by role. */
  branches: Branch[]
  /** Signed URL for the member's existing photo, if they have one. */
  photoUrl?: string | null
  /**
   * Present only on the registration screen. Carries what the inline "add a
   * plan" dialog needs, and its absence is what keeps the sale section off the
   * edit screen -- where the profile's own sell dialog is the right tool.
   */
  planContext?: PlanFormContext
  /**
   * False when the caller lacks payments.collect: registration still works,
   * but the plan sale is left for someone who can take the money.
   */
  canSell?: boolean
  /**
   * Registering someone who is already in the visitor log. Their name and
   * mobile fill the form, and the hidden visitor id is what marks them
   * converted once the member exists.
   */
  prefill?: MemberPrefill
}) {
  const editing = Boolean(member)
  const [state, formAction, pending] = useActionState<MemberFormState, FormData>(
    editing ? updateMember : createMember,
    {}
  )
  // A saved edit has nothing left to do here: back to the profile, where the
  // toast (it lives in the root layout) still shows.
  useSuccessToast(state)
  const router = useRouter()
  const memberId = member?.id
  useEffect(() => {
    if (state.success && memberId) router.push(`/members/${memberId}`)
  }, [state, memberId, router])

  const [branchId, setBranchId] = useState<string>(
    member?.home_branch_id ??
      prefill?.branchId ??
      (branches.length === 1 ? branches[0].id : '')
  )
  const [gender, setGender] = useState<string>(member?.gender ?? NO_GENDER)
  const [pickedUrl, setPickedUrl] = useState<string | null>(null)
  const [removePhoto, setRemovePhoto] = useState(false)
  const [shrinking, setShrinking] = useState(false)

  // A freshly picked file wins; otherwise show what is already stored, unless
  // the user has asked for it to go.
  const preview = pickedUrl ?? (removePhoto ? null : (photoUrl ?? null))

  const branchName = branches.find((branch) => branch.id === branchId)?.name

  return (
    <Card>
      <CardHeader>
        <CardTitle>{editing ? 'Edit details' : 'New member'}</CardTitle>
        <CardDescription>
          {editing
            ? 'Changes apply straight away. Membership and payment history stay as they are.'
            : 'Name, phone, and branch are enough to get started. Everything else can wait.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={formAction} className="flex flex-col gap-6">
          <AuthFormMessage error={state.error} />
          {member ? <input type="hidden" name="memberId" value={member.id} /> : null}
          {prefill ? (
            <input type="hidden" name="visitorId" value={prefill.visitorId} />
          ) : null}
          <input type="hidden" name="homeBranchId" value={branchId} />
          <input type="hidden" name="gender" value={gender === NO_GENDER ? '' : gender} />

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="fullName">Full name</Label>
              <Input
                id="fullName"
                name="fullName"
                required
                autoFocus
                autoComplete="off"
                defaultValue={state.values?.fullName ?? member?.full_name ?? prefill?.fullName ?? ''}
              />
              <FieldError messages={state.fieldErrors?.fullName} />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="phone">Phone</Label>
              <Input
                id="phone"
                name="phone"
                inputMode="tel"
                required
                autoComplete="off"
                defaultValue={state.values?.phone ?? member?.phone ?? prefill?.phone ?? ''}
              />
              <FieldError messages={state.fieldErrors?.phone} />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="homeBranchId">Home branch</Label>
              <Select value={branchId} onValueChange={(value) => setBranchId(String(value))}>
                <SelectTrigger id="homeBranchId" className="w-full">
                  <SelectValue>{branchName ?? 'Pick a branch'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {branches.map((branch) => (
                    <SelectItem key={branch.id} value={branch.id}>
                      {branch.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError messages={state.fieldErrors?.homeBranchId} />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="email">Email (optional)</Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="off"
                defaultValue={state.values?.email ?? member?.email ?? ''}
              />
              <FieldError messages={state.fieldErrors?.email} />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="dateOfBirth">Date of birth (optional)</Label>
              <Input
                id="dateOfBirth"
                name="dateOfBirth"
                type="date"
                defaultValue={state.values?.dateOfBirth ?? member?.date_of_birth ?? ''}
              />
              <FieldError messages={state.fieldErrors?.dateOfBirth} />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="gender">Gender (optional)</Label>
              <Select value={gender} onValueChange={(value) => setGender(String(value))}>
                <SelectTrigger id="gender" className="w-full">
                  <SelectValue>
                    {gender === NO_GENDER
                      ? 'Not specified'
                      : GENDER_LABELS[gender as MemberGender]}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_GENDER}>Not specified</SelectItem>
                  {(Object.keys(GENDER_LABELS) as MemberGender[]).map((value) => (
                    <SelectItem key={value} value={value}>
                      {GENDER_LABELS[value]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError messages={state.fieldErrors?.gender} />
            </div>

            <div className="flex flex-col gap-2 sm:col-span-2">
              <Label htmlFor="address">Address (optional)</Label>
              <Input
                id="address"
                name="address"
                autoComplete="off"
                defaultValue={state.values?.address ?? member?.address ?? ''}
              />
              <FieldError messages={state.fieldErrors?.address} />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="emergencyContactName">Emergency contact (optional)</Label>
              <Input
                id="emergencyContactName"
                name="emergencyContactName"
                placeholder="Name"
                autoComplete="off"
                defaultValue={state.values?.emergencyContactName ?? member?.emergency_contact_name ?? ''}
              />
              <FieldError messages={state.fieldErrors?.emergencyContactName} />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="emergencyContactPhone">Emergency contact phone</Label>
              <Input
                id="emergencyContactPhone"
                name="emergencyContactPhone"
                inputMode="tel"
                autoComplete="off"
                defaultValue={state.values?.emergencyContactPhone ?? member?.emergency_contact_phone ?? ''}
              />
              <FieldError messages={state.fieldErrors?.emergencyContactPhone} />
            </div>

            <div className="flex flex-col gap-2 sm:col-span-2">
              <Label htmlFor="notes">Notes (optional)</Label>
              <Textarea id="notes" name="notes" defaultValue={state.values?.notes ?? member?.notes ?? ''} />
              <FieldError messages={state.fieldErrors?.notes} />
            </div>

            {/* Only on an existing member: registration has no way to set it,
                and a checkbox that silently does nothing is worse than none. */}
            {member ? (
              <div className="flex items-start gap-2 sm:col-span-2">
                <Checkbox
                  id="notificationsOptOut"
                  name="notificationsOptOut"
                  defaultChecked={member.notifications_opt_out}
                />
                <div>
                  <Label htmlFor="notificationsOptOut" className="font-normal">
                    Do not send automated reminders
                  </Label>
                  <p className="text-xs text-muted-foreground">
                    Renewal, dues and birthday messages stop. Anything the desk
                    sends by hand is unaffected.
                  </p>
                </div>
              </div>
            ) : null}

            <div className="flex flex-col gap-2 sm:col-span-2">
              <Label htmlFor="photo">Photo (optional)</Label>
              <div className="flex items-center gap-4">
                {preview ? (
                  /* A blob preview and a signed storage URL are both outside the
                     configured image domains, so next/image cannot serve either. */
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={preview}
                    alt=""
                    className="size-16 shrink-0 rounded-full border object-cover"
                  />
                ) : (
                  <span className="flex size-16 shrink-0 items-center justify-center rounded-full border border-dashed text-xs text-muted-foreground">
                    None
                  </span>
                )}
                <div className="flex flex-col gap-2">
                  <Input
                    id="photo"
                    name="photo"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={async (event) => {
                      const input = event.currentTarget
                      let file = input.files?.[0]
                      // A camera photo is bigger than a Server Action accepts,
                      // so a small copy takes its place in the input.
                      setShrinking(true)
                      const small = file ? await shrinkPhoto(file) : null
                      setShrinking(false)
                      if (small) {
                        const swap = new DataTransfer()
                        swap.items.add(small)
                        input.files = swap.files
                        file = small
                      }
                      setPickedUrl(file ? URL.createObjectURL(file) : null)
                      setRemovePhoto(false)
                    }}
                  />
                  <p className="text-xs text-muted-foreground">
                    JPEG, PNG, or WebP. Large photos are made smaller automatically.
                  </p>
                </div>
                {editing && preview ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setPickedUrl(null)
                      setRemovePhoto(true)
                    }}
                  >
                    Remove
                  </Button>
                ) : null}
              </div>
              <input
                type="hidden"
                name="removePhoto"
                value={removePhoto ? 'true' : 'false'}
              />
              <FieldError messages={state.fieldErrors?.photo} />
            </div>
          </div>

          {!editing && planContext && canSell ? (
            <MemberSaleFields
              branchId={branchId}
              branchName={branchName}
              planContext={planContext}
              fieldErrors={state.fieldErrors}
            />
          ) : null}

          <div className="flex items-center gap-2">
            <Button type="submit" disabled={pending || shrinking}>
              {pending
                ? editing
                  ? 'Saving...'
                  : 'Registering...'
                : editing
                  ? 'Save changes'
                  : 'Register member'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              render={<Link href={member ? `/members/${member.id}` : '/members'} />}
            >
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  )
}

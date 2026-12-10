'use client'

import { useActionState, useState } from 'react'
import { toast } from 'sonner'

import { editVisitor, type VisitorFormState } from '@/app/(app)/visitors/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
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
import type { VisitorKind, VisitorRow } from '@/lib/db/visitors'

const KIND_LABELS: Record<VisitorKind, string> = { enquiry: 'Enquiry', guest: 'Guest' }

/** The value the plan select uses for "they did not say". */
const NO_PLAN = 'none'

type Plan = { id: string; name: string }

export function VisitorEditDialog({
  visitor,
  plans,
  open,
  onOpenChange,
}: {
  visitor: VisitorRow
  plans: Plan[]
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit visitor</DialogTitle>
        </DialogHeader>
        {/* Mounted only while open, so it always starts from the saved record. */}
        {open ? (
          <EditForm visitor={visitor} plans={plans} onSaved={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function EditForm({
  visitor,
  plans,
  onSaved,
}: {
  visitor: VisitorRow
  plans: Plan[]
  onSaved: () => void
}) {
  const [state, formAction, pending] = useActionState<VisitorFormState, FormData>(
    async (prev, formData) => {
      // Toasted here: a new name or number can drop this row from a search.
      const result = await editVisitor(prev, formData)
      if (result.success) {
        toast.success(result.success)
        onSaved()
      }
      return result
    },
    {}
  )
  // Controlled, so what was typed survives a refusal.
  const [fullName, setFullName] = useState(visitor.full_name)
  const [phone, setPhone] = useState(visitor.phone)
  const [kind, setKind] = useState<VisitorKind>(visitor.kind)
  const [planId, setPlanId] = useState(visitor.interested_plan_id ?? NO_PLAN)
  const [note, setNote] = useState(visitor.note ?? '')

  // A plan no longer on offer is not in the list, but saving must not drop it.
  const planName =
    planId === NO_PLAN
      ? 'Not said'
      : (plans.find((plan) => plan.id === planId)?.name ?? 'A plan no longer offered')

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="visitorId" value={visitor.id} />
      <input type="hidden" name="kind" value={kind} />
      <input
        type="hidden"
        name="interestedPlanId"
        value={planId === NO_PLAN ? '' : planId}
      />

      <div className="flex flex-col gap-2">
        <Label htmlFor="edit-visitor-name">Name</Label>
        <Input
          id="edit-visitor-name"
          name="fullName"
          required
          maxLength={120}
          value={fullName}
          onChange={(event) => setFullName(event.target.value)}
        />
        <FieldError messages={state.fieldErrors?.fullName} />
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="edit-visitor-phone">Mobile</Label>
        <Input
          id="edit-visitor-phone"
          name="phone"
          type="tel"
          inputMode="tel"
          required
          maxLength={32}
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />
        <FieldError messages={state.fieldErrors?.phone} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="edit-visitor-kind">Why they came</Label>
          <Select value={kind} onValueChange={(value) => setKind(value as VisitorKind)}>
            <SelectTrigger id="edit-visitor-kind" className="w-full">
              <SelectValue>{KIND_LABELS[kind]}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(KIND_LABELS) as VisitorKind[]).map((value) => (
                <SelectItem key={value} value={value}>
                  {KIND_LABELS[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError messages={state.fieldErrors?.kind} />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="edit-visitor-plan">Interested in</Label>
          <Select
            value={planId}
            onValueChange={(value) => setPlanId(String(value ?? NO_PLAN))}
          >
            <SelectTrigger id="edit-visitor-plan" className="w-full">
              <SelectValue>{planName}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_PLAN}>Not said</SelectItem>
              {plans.map((plan) => (
                <SelectItem key={plan.id} value={plan.id}>
                  {plan.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError messages={state.fieldErrors?.interestedPlanId} />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="edit-visitor-note">Note (optional)</Label>
        <Textarea
          id="edit-visitor-note"
          name="note"
          rows={4}
          maxLength={1000}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
        <FieldError messages={state.fieldErrors?.note} />
      </div>

      <AuthFormMessage error={state.error} />

      <DialogFooter>
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </Button>
      </DialogFooter>
    </form>
  )
}

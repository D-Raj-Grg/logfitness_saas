'use client'

import Link from 'next/link'
import { startTransition, useActionState, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'

import {
  deleteCoupon,
  setCouponActive,
  type CouponFormState,
} from '@/app/(app)/coupons/actions'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button, buttonVariants } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

export type CouponActionTarget = {
  id: string
  code: string
  isActive: boolean
  everUsed: boolean
  /** False for a manager looking at a coupon that also covers other branches. */
  editable: boolean
}

function useCouponSwitch(coupon: CouponActionTarget) {
  // Toasted here, not from an effect: the row can change place as it answers.
  const [, action, pending] = useActionState<CouponFormState, FormData>(
    async (previous, formData) => {
      const result = await setCouponActive(previous, formData)
      if (result.success) toast.success(result.success)
      if (result.error) toast.error(result.error)
      return result
    },
    {}
  )

  function flip() {
    const formData = new FormData()
    formData.set('couponId', coupon.id)
    formData.set('isActive', coupon.isActive ? 'false' : 'true')
    startTransition(() => action(formData))
  }

  return { flip, pending, label: coupon.isActive ? 'Switch off' : 'Switch on' }
}

/** Only for a coupon nobody has used; the rest are switched off. */
function DeleteCouponDialog({
  coupon,
  open,
  onOpenChange,
}: {
  coupon: CouponActionTarget
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [state, action, pending] = useActionState<CouponFormState, FormData>(deleteCoupon, {})

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <form action={action} className="flex flex-col gap-4">
          <input type="hidden" name="couponId" value={coupon.id} />
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {coupon.code}?</AlertDialogTitle>
            <AlertDialogDescription>
              Nobody has used it. If members have already been told about it, the desk will
              have to refuse the code.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {state.error ? (
            <p role="alert" className="text-sm text-destructive">
              {state.error}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Keep it</AlertDialogCancel>
            <AlertDialogAction type="submit" variant="destructive" disabled={pending}>
              {pending ? 'Deleting…' : 'Delete'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function CouponRowMenu({ coupon }: { coupon: CouponActionTarget }) {
  const [deleting, setDeleting] = useState(false)
  const { flip, pending, label } = useCouponSwitch(coupon)

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={pending}
              aria-label={`Actions for ${coupon.code}`}
            />
          }
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {coupon.editable ? (
            <DropdownMenuItem render={<Link href={`/coupons/${coupon.id}/edit`} />}>
              Edit
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem render={<Link href={`/coupons/new?from=${coupon.id}`} />}>
            Duplicate
          </DropdownMenuItem>
          {coupon.editable ? <DropdownMenuItem onClick={flip}>{label}</DropdownMenuItem> : null}
          {coupon.editable && !coupon.everUsed ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => setDeleting(true)}>
                Delete
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <DeleteCouponDialog coupon={coupon} open={deleting} onOpenChange={setDeleting} />
    </>
  )
}

/** The same four actions as buttons, on the coupon's own page. */
export function CouponActions({ coupon }: { coupon: CouponActionTarget }) {
  const [deleting, setDeleting] = useState(false)
  const { flip, pending, label } = useCouponSwitch(coupon)

  return (
    <div className="flex flex-wrap gap-2">
      {coupon.editable ? (
        <Link href={`/coupons/${coupon.id}/edit`} className={buttonVariants()}>
          Edit
        </Link>
      ) : null}
      <Link
        href={`/coupons/new?from=${coupon.id}`}
        className={cn(buttonVariants({ variant: 'outline' }))}
      >
        Duplicate
      </Link>
      {coupon.editable ? (
        <Button variant="outline" onClick={flip} disabled={pending}>
          {label}
        </Button>
      ) : null}
      {coupon.editable && !coupon.everUsed ? (
        <Button variant="destructive" onClick={() => setDeleting(true)}>
          Delete
        </Button>
      ) : null}
      <DeleteCouponDialog coupon={coupon} open={deleting} onOpenChange={setDeleting} />
    </div>
  )
}

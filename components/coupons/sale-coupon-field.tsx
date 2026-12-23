'use client'

import { Check, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { loadSaleCoupons, type SaleCoupons } from '@/app/(app)/coupons/sale-actions'
import { FieldError } from '@/components/auth/auth-form-message'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { EligibleCoupon } from '@/lib/coupons'
import { formatMoney } from '@/lib/format'
import {
  DISCOUNT_REASON_CHOICES,
  DISCOUNT_REASON_LABELS,
  type DiscountReason,
} from '@/lib/members'
import { paisaOrZero } from '@/lib/plan-pricing'

type Mode = 'none' | 'coupon' | 'other'

/** `saleKey` is the plan and branch the amount was worked out for. */
type Coupon = {
  code: string
  name: string
  discountPaisa: number
  saleKey: string | null
}

type CouponState = {
  loaded: { saleKey: string; coupons: EligibleCoupon[] | null } | null
  coupon: Coupon | null
  /** Why there is no coupon on the sale, in words for the desk. */
  notice: string | null
  refusedCode: string | null
  /** The plan and branch `notice` is about. Another plan may well fit. */
  noticeKey: string | null
}

const NO_COUPON = { coupon: null, notice: null, refusedCode: null, noticeKey: null }
const LOOKUP_FAILED: SaleCoupons = { coupons: null, check: null }
const LOOKUP_LIMIT_MS = 10_000

const PRESSED =
  'aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90'

const normalise = (code: string) => code.trim().toUpperCase()

/** Applies one lookup. `code` is the coupon it asked about, if it did. */
function settle(
  state: CouponState,
  saleKey: string,
  code: string | null,
  result: SaleCoupons
): CouponState {
  const next = { ...state, loaded: { saleKey, coupons: result.coupons } }
  const { coupon } = state
  // Taken off, or already settled, while the answer was on its way.
  if (!coupon || coupon.code !== code || coupon.saleKey === saleKey) return next

  const fits = result.check
    ? result.check.ok
      ? result.check
      : null
    : result.coupons?.find((item) => item.code === code)
  if (fits) {
    return {
      ...next,
      ...NO_COUPON,
      coupon: {
        code: fits.code,
        name: fits.name,
        discountPaisa: fits.discount_paisa,
        saleKey,
      },
    }
  }

  const reason =
    result.check && !result.check.ok
      ? result.check.reason
      : `${code} could not be checked. Try again, or sell without it.`
  return {
    ...next,
    coupon: null,
    notice: coupon.saleKey ? `${code} was taken off. ${reason}` : reason,
    refusedCode: code,
    noticeKey: saleKey,
  }
}

/**
 * The one discount of a sale: none, a coupon, or an amount typed by the desk.
 * `discountPaisa` is what the totals use. A coupon counts only once it has been
 * checked against the plan and branch on screen; until then the sale shows its
 * full price and the form cannot be sent.
 */
export function useSaleDiscount({
  subtotalPaisa,
  planId,
  branchId,
  memberId,
  refusal,
}: {
  subtotalPaisa: number
  /** Empty until a plan is picked. */
  planId: string
  branchId: string
  memberId: string | null
  /** The server's refusal of the coupon, fresh from the last submit. */
  refusal?: string[]
}) {
  const [mode, setMode] = useState<Mode>('none')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState<DiscountReason | ''>('')
  const [note, setNote] = useState('')
  const [state, setState] = useState<CouponState>({ loaded: null, ...NO_COUPON })
  const [lookup, setLookup] = useState(0)

  const saleKey = `${planId}|${branchId}`

  // A coupon the sale refused comes off, so the total on screen is again what
  // the next submit would charge.
  const [seenRefusal, setSeenRefusal] = useState(refusal)
  if (refusal !== seenRefusal) {
    setSeenRefusal(refusal)
    if (refusal?.length) {
      setState({
        loaded: null,
        coupon: null,
        notice: refusal[0],
        refusedCode: state.coupon?.code ?? null,
        noticeKey: saleKey,
      })
      setLookup((count) => count + 1)
    }
  }

  useEffect(() => {
    if (!planId || !branchId) return

    const code = state.coupon?.code ?? null
    let live = true
    const finish = (result: SaleCoupons) => {
      if (!live) return
      live = false
      clearTimeout(timer)
      setState((current) => settle(current, saleKey, code, result))
    }
    const timer = setTimeout(() => finish(LOOKUP_FAILED), LOOKUP_LIMIT_MS)
    loadSaleCoupons({ planId, branchId, memberId }, code).then(finish, () =>
      finish(LOOKUP_FAILED)
    )

    return () => {
      live = false
      clearTimeout(timer)
    }
    // The coupon is read, not watched: applying one that is already priced for
    // this sale needs no lookup, and typing one bumps `lookup`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planId, branchId, memberId, lookup])

  const loaded = state.loaded?.saleKey === saleKey ? state.loaded : null
  const applied = state.coupon?.saleKey === saleKey ? state.coupon : null
  const checking = Boolean(planId && state.coupon && !applied)

  const discountPaisa = Math.min(
    mode === 'other' ? paisaOrZero(amount) : mode === 'coupon' ? (applied?.discountPaisa ?? 0) : 0,
    subtotalPaisa
  )

  return {
    mode,
    amount,
    reason,
    note,
    setAmount,
    setReason,
    setNote,
    discountPaisa,
    /** What to call the money off beside the total. Null for a typed discount. */
    label: mode === 'coupon' && applied ? `Coupon ${applied.code}` : null,
    hasPlan: Boolean(planId),
    /** Null until this sale's coupons are known. */
    coupons: loaded?.coupons ?? null,
    listFailed: loaded !== null && loaded.coupons === null,
    applied,
    checkingCode: checking ? (state.coupon?.code ?? null) : null,
    notice: state.noticeKey === saleKey ? state.notice : null,
    refusedCode: state.noticeKey === saleKey ? state.refusedCode : null,
    chooseMode(next: Mode) {
      if (next === mode) return
      setMode(next)
      setState((current) => ({ ...current, ...NO_COUPON }))
    },
    applyEligible(item: EligibleCoupon) {
      setState((current) => ({
        ...current,
        ...NO_COUPON,
        coupon: {
          code: item.code,
          name: item.name,
          discountPaisa: item.discount_paisa,
          saleKey,
        },
      }))
    },
    applyCode(typed: string) {
      setState((current) => ({
        ...current,
        ...NO_COUPON,
        coupon: { code: normalise(typed), name: '', discountPaisa: 0, saleKey: null },
      }))
      setLookup((count) => count + 1)
    },
    removeCoupon() {
      setState((current) => ({ ...current, ...NO_COUPON }))
    },
  }
}

export type SaleDiscount = ReturnType<typeof useSaleDiscount>

export function SaleDiscountFields({
  discount,
  idPrefix,
  names,
  amountInput,
  fieldErrors,
}: {
  discount: SaleDiscount
  idPrefix: string
  /** FormData names; the fieldErrors keys are the schema's and do not follow. */
  names: {
    amount: string
    reason: string
    note: string
    coupon: string
    couponAmount: string
  }
  amountInput?: Pick<React.ComponentProps<'input'>, 'type' | 'min' | 'step'>
  fieldErrors?: Record<string, string[]>
}) {
  const { mode } = discount
  const count = discount.coupons?.length ?? 0

  return (
    <div className="flex flex-col gap-3 sm:col-span-2">
      <div className="flex flex-col gap-2">
        <Label id={`${idPrefix}-discount-label`}>Discount</Label>
        <div
          role="group"
          aria-labelledby={`${idPrefix}-discount-label`}
          className="flex flex-wrap gap-2"
        >
          <Button
            type="button"
            variant="outline"
            className={PRESSED}
            aria-pressed={mode === 'none'}
            onClick={() => discount.chooseMode('none')}
          >
            None
          </Button>
          <Button
            type="button"
            variant="outline"
            className={PRESSED}
            aria-pressed={mode === 'coupon'}
            aria-label={count > 0 ? `Coupon, ${count} for this sale` : undefined}
            onClick={() => discount.chooseMode('coupon')}
          >
            Coupon
            {count > 0 ? (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary/15 px-1.5 text-xs font-semibold tabular-nums group-aria-pressed/button:bg-primary-foreground/25">
                {count}
              </span>
            ) : null}
          </Button>
          <Button
            type="button"
            variant="outline"
            className={PRESSED}
            aria-pressed={mode === 'other'}
            onClick={() => discount.chooseMode('other')}
          >
            Other
          </Button>
        </div>
      </div>

      {mode === 'coupon' ? (
        <CouponPicker
          discount={discount}
          idPrefix={idPrefix}
          names={{ code: names.coupon, amount: names.couponAmount }}
        />
      ) : null}

      {mode === 'other' ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${idPrefix}-discount`}>Discount (NPR)</Label>
            <Input
              id={`${idPrefix}-discount`}
              name={names.amount}
              inputMode="decimal"
              placeholder="0"
              autoFocus
              value={discount.amount}
              onChange={(event) => discount.setAmount(event.target.value)}
              {...amountInput}
            />
            <FieldError messages={fieldErrors?.discountPaisa} />
          </div>

          {/* Only once money is actually coming off. An empty reason select
              sitting beside an empty amount is a question nobody asked. */}
          {discount.discountPaisa > 0 ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${idPrefix}-discount-reason`}>Reason for the discount</Label>
              <Select
                name={names.reason}
                value={discount.reason}
                onValueChange={(value) => discount.setReason(value as DiscountReason)}
              >
                <SelectTrigger id={`${idPrefix}-discount-reason`} className="w-full">
                  <SelectValue>
                    {discount.reason
                      ? DISCOUNT_REASON_LABELS[discount.reason]
                      : 'Pick a reason'}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {DISCOUNT_REASON_CHOICES.map((reason) => (
                    <SelectItem key={reason} value={reason}>
                      {DISCOUNT_REASON_LABELS[reason]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FieldError messages={fieldErrors?.discountReason} />
            </div>
          ) : null}

          {discount.discountPaisa > 0 && discount.reason === 'other' ? (
            <div className="flex flex-col gap-2 sm:col-span-2">
              <Label htmlFor={`${idPrefix}-discount-note`}>Describe the reason</Label>
              <Input
                id={`${idPrefix}-discount-note`}
                name={names.note}
                maxLength={120}
                placeholder="Prints on the invoice"
                value={discount.note}
                onChange={(event) => discount.setNote(event.target.value)}
              />
              <FieldError messages={fieldErrors?.discountNote} />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function CouponPicker({
  discount,
  idPrefix,
  names,
}: {
  discount: SaleDiscount
  idPrefix: string
  names: { code: string; amount: string }
}) {
  const { applied, checkingCode, coupons } = discount
  const [text, setText] = useState('')
  const typed = normalise(text)
  // An applied code leaves the box; it comes back for correcting if refused.
  const waiting = typed !== '' && typed !== applied?.code
  const hint = !discount.hasPlan
    ? 'Pick a plan to see the coupons for it.'
    : discount.listFailed
      ? 'The coupons for this sale could not be loaded. A code can still be typed.'
      : coupons?.length === 0
        ? 'No coupon fits this sale.'
        : null

  // The browser refuses the submit and says why, as the split payment rows do:
  // the register form's button is outside this component.
  const problem = checkingCode
    ? `Wait a moment, ${checkingCode} is being checked.`
    : waiting && typed !== discount.refusedCode
      ? `Tap Apply to use ${typed}, or clear the box.`
      : ''
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    box.current?.setCustomValidity(problem)
  }, [problem])

  function apply() {
    if (typed && discount.hasPlan) discount.applyCode(typed)
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border p-3">
      {applied ? (
        <>
          <input type="hidden" name={names.code} value={applied.code} />
          <input type="hidden" name={names.amount} value={applied.discountPaisa} />
        </>
      ) : null}

      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}

      {coupons?.length ? (
        <div role="group" aria-label="Coupons for this sale" className="grid gap-2 sm:grid-cols-2">
          {coupons.map((item) => (
            <Button
              key={item.code}
              type="button"
              variant="outline"
              className="h-auto justify-between gap-3 rounded-lg px-3 py-2 text-left whitespace-normal aria-pressed:border-primary aria-pressed:bg-primary/5"
              aria-pressed={applied?.code === item.code}
              onClick={() => {
                setText('')
                if (applied?.code === item.code) discount.removeCoupon()
                else discount.applyEligible(item)
              }}
            >
              <span className="flex min-w-0 flex-col">
                <span className="break-all">{item.code}</span>
                <span className="text-xs font-normal break-words text-muted-foreground">
                  {item.name}
                </span>
              </span>
              <span className="shrink-0 tabular-nums">-{formatMoney(item.discount_paisa)}</span>
            </Button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <Label htmlFor={`${idPrefix}-coupon-code`}>
          {coupons?.length ? 'Or type a code' : 'Code'}
        </Label>
        <div className="flex gap-2">
          <Input
            ref={box}
            id={`${idPrefix}-coupon-code`}
            className="uppercase placeholder:normal-case sm:max-w-60"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={30}
            placeholder="Member's code"
            value={waiting ? text : ''}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              apply()
            }}
          />
          <Button
            type="button"
            variant="secondary"
            disabled={!waiting || !discount.hasPlan || checkingCode !== null}
            onClick={apply}
          >
            Apply
          </Button>
        </div>
      </div>

      <div role="status" className="text-sm empty:hidden">
        {checkingCode ? (
          <p className="text-muted-foreground">Checking {checkingCode}...</p>
        ) : applied ? (
          <div className="flex items-center gap-2">
            <Check aria-hidden className="size-4 shrink-0 text-primary" />
            <p className="min-w-0 break-words">
              <span className="font-medium">{formatMoney(applied.discountPaisa)} off</span>{' '}
              <span className="text-muted-foreground">
                with {applied.code}, {applied.name}
              </span>
            </p>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="ml-auto"
              aria-label={`Remove ${applied.code}`}
              onClick={() => {
                setText('')
                discount.removeCoupon()
              }}
            >
              <X />
            </Button>
          </div>
        ) : discount.notice ? (
          <p className="text-destructive">{discount.notice}</p>
        ) : null}
      </div>
    </div>
  )
}

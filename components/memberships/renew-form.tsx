'use client'

import { useActionState, useEffect, useState, useTransition } from 'react'

import {
  loadPlansForBranch,
  renewMembership,
  type MembershipActionState,
} from '@/app/(app)/members/[id]/membership-actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import {
  SaleDiscountFields,
  useSaleDiscount,
} from '@/components/coupons/sale-coupon-field'
import { PaymentMethodFields } from '@/components/memberships/payment-method-fields'
import {
  PaymentStatusChoice,
  type PaymentStatus,
} from '@/components/memberships/payment-status-choice'
import {
  SplitPaymentFields,
  splitAmounts,
  startSplit,
  type SplitLine,
} from '@/components/memberships/split-payment-fields'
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
import { Textarea } from '@/components/ui/textarea'
import { formatDate, formatMoney, todayInTimezone } from '@/lib/format'
import { continueFromDate } from '@/lib/renewal-start'
import {
  feeQuote,
  paisaOrZero,
  planTerm,
  rupees,
  type CatalogueFee,
  planFreeze,
} from '@/lib/plan-pricing'
import type { PaymentMethod } from '@/lib/members'

type Branch = { id: string; name: string }
type PlanOption = Awaited<ReturnType<typeof loadPlansForBranch>>['plans'][number]

export function RenewForm({
  memberId,
  branches,
  defaultBranchId,
  isFirstMembership,
  currentEndDate,
  lastMembership,
  onSuccess,
}: {
  memberId: string
  branches: Branch[]
  defaultBranchId: string
  isFirstMembership: boolean
  currentEndDate: string | null
  /** The newest non-cancelled membership, to prefill the plan and the start. */
  lastMembership: { plan_id: string; end_date: string | null } | null
  onSuccess: (message: string, document?: { href: string; label: string }) => void
}) {
  const [state, formAction, pending] = useActionState<MembershipActionState, FormData>(
    renewMembership,
    {}
  )

  const [branchId, setBranchId] = useState(defaultBranchId)
  const [plans, setPlans] = useState<PlanOption[]>([])
  const [fees, setFees] = useState<CatalogueFee[]>([])
  const [catalogueEnabled, setCatalogueEnabled] = useState(false)
  const [standardFee, setStandardFee] = useState(0)
  const [planId, setPlanId] = useState('')
  // Not the transition's own pending flag: React holds that until every running
  // Server Action is done, so the coupon lookup would keep the plan list locked.
  const [, startLoadingPlans] = useTransition()
  const [plansFor, setPlansFor] = useState<string | null>(null)
  const loadingPlans = plansFor !== branchId
  const [paid, setPaid] = useState('')
  const [method, setMethod] = useState<PaymentMethod>('cash')
  const [payment, setPayment] = useState<PaymentStatus>('full')
  // Two methods for one sale (cash + QR). Off by default; see SplitPaymentFields.
  const [split, setSplit] = useState(false)
  const [splitLines, setSplitLines] = useState<SplitLine[]>(() => startSplit('cash'))
  const continueFrom = currentEndDate
    ? null
    : continueFromDate(lastMembership?.end_date ?? null, todayInTimezone())
  const [startMode, setStartMode] = useState<'continue' | 'today'>('continue')

  useEffect(() => {
    startLoadingPlans(async () => {
      const result = await loadPlansForBranch(branchId)
      setPlansFor(branchId)
      setPlans(result.plans)
      setFees(result.fees)
      setCatalogueEnabled(result.catalogueEnabled)
      setStandardFee(result.standardSignupFeePaisa)
      setPlanId((current) => {
        if (result.plans.some((plan) => plan.id === current)) return current
        // First load: offer the plan they were on, if it is still sold here.
        const last = result.plans.find((plan) => plan.id === lastMembership?.plan_id)
        return last ? last.id : ''
      })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchId])

  useEffect(() => {
    if (state.success) onSuccess(state.success, state.document)
  }, [state.success, state.document, onSuccess])

  const plan = plans.find((item) => item.id === planId) ?? null
  // The fee lines this sale carries. A renewal is the common case for a fee
  // taken back off: a once-fee applied when the member joined, so it is not
  // charged again -- and the member should see that.
  const quote = feeQuote({
    plan,
    fees,
    catalogueEnabled,
    standardSignupFeePaisa: standardFee,
    isFirstMembership,
  })
  const subtotal = plan ? plan.price_paisa + quote.chargedPaisa : 0
  const discount = useSaleDiscount({
    subtotalPaisa: subtotal,
    planId: plan?.id ?? '',
    branchId,
    memberId,
    refusal: state.fieldErrors?.couponCode,
  })
  const discountPaisa = discount.discountPaisa
  const total = subtotal - discountPaisa
  const splitting = split && payment !== 'unpaid'
  const splitPaid = splitting
    ? splitAmounts(splitLines, payment, total).reduce((sum, value) => sum + value, 0)
    : 0
  const paidPaisa =
    payment === 'unpaid'
      ? 0
      : splitting
        ? Math.min(splitPaid, total)
        : payment === 'full'
          ? total
          : Math.min(paisaOrZero(paid), total)
  const dueAfter = total - paidPaisa

  /** Turn the split on, keeping what is already typed as the first row. */
  function startSplitting() {
    const lines = startSplit(method)
    if (payment === 'part') lines[0].amount = paid
    setSplitLines(lines)
    setSplit(true)
  }

  /** The amount follows the choice; see PaymentStatusChoice for why it exists. */
  function choosePayment(next: PaymentStatus) {
    // Leaving paid in full: the first split row stops being the remainder, so
    // it keeps the number it was showing rather than going blank.
    if (split && payment === 'full' && next === 'part') {
      const [first] = splitAmounts(splitLines, 'full', total)
      setSplitLines((lines) => [{ ...lines[0], amount: first > 0 ? rupees(first) : '' }, lines[1]])
    }
    setPayment(next)
    // Part starts from the full price for the cashier to correct.
    if (payment === 'full' && next === 'part') setPaid(plan ? rupees(total) : '')
    if (next === 'unpaid') setPaid('')
  }

  const selectedBranch = branches.find((branch) => branch.id === branchId)

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <input type="hidden" name="memberId" value={memberId} />
      <AuthFormMessage error={state.error} />

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="renew-branch">Branch</Label>
          <Select name="branchId" value={branchId} onValueChange={(value) => setBranchId(String(value))}>
            <SelectTrigger id="renew-branch" className="w-full">
              <SelectValue>{selectedBranch?.name ?? 'Pick a branch'}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {branches.map((branch) => (
                <SelectItem key={branch.id} value={branch.id}>
                  {branch.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError messages={state.fieldErrors?.branchId} />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="renew-plan">Plan</Label>
          <Select
            name="planId"
            value={planId}
            onValueChange={(value) => setPlanId(String(value ?? ''))}
            disabled={loadingPlans || plans.length === 0}
          >
            <SelectTrigger id="renew-plan" className="w-full">
              <SelectValue>
                {loadingPlans
                  ? 'Loading plans...'
                  : plan
                    ? plan.name
                    : plans.length === 0
                      ? 'No plans sold here'
                      : 'Pick a plan'}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {plans.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name} · {planTerm(item)} · {formatMoney(item.price_paisa)}
                  {planFreeze(item) ? ` · ${planFreeze(item)}` : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldError messages={state.fieldErrors?.planId} />
        </div>

        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label htmlFor="renew-start">Start date (optional)</Label>
          {continueFrom ? (
            <>
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    checked={startMode === 'continue'}
                    onChange={() => setStartMode('continue')}
                  />
                  Continue from {formatDate(continueFrom)}
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    checked={startMode === 'today'}
                    onChange={() => setStartMode('today')}
                  />
                  Start today
                </label>
              </div>
              <input
                type="hidden"
                name="startDate"
                value={startMode === 'continue' ? continueFrom : ''}
              />
              <p className="text-xs text-muted-foreground">
                {startMode === 'continue'
                  ? `The last plan ended ${formatDate(lastMembership?.end_date ?? continueFrom)}; this one picks up the next day so there is no gap.`
                  : 'The days since the last plan ended stay uncovered.'}
              </p>
            </>
          ) : (
            <>
              <Input id="renew-start" name="startDate" type="date" />
              <p className="text-xs text-muted-foreground">
                {currentEndDate
                  ? `Leave blank to start the day after the current plan ends (${formatDate(currentEndDate)}).`
                  : 'Leave blank to start today.'}
              </p>
            </>
          )}
          <FieldError messages={state.fieldErrors?.startDate} />
        </div>

        <SaleDiscountFields
          discount={discount}
          idPrefix="renew"
          names={{
            amount: 'discountPaisa',
            reason: 'discountReason',
            note: 'discountNote',
            coupon: 'couponCode',
            couponAmount: 'couponDiscountPaisa',
          }}
          amountInput={{ type: 'number', min: 0, step: '1' }}
          fieldErrors={state.fieldErrors}
        />

        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label>Payment</Label>
          <PaymentStatusChoice
            value={payment}
            onChange={choosePayment}
            idPrefix="renew"
          />
        </div>

        {payment === 'unpaid' ? (
          // Unmounted, so nothing is submitted: the invoice is raised in full
          // and the whole amount stands as a due.
          <p className="text-sm text-muted-foreground sm:col-span-2">
            The invoice is raised in full and the whole amount shows as due.
            Record the payment from this profile when it comes in.
          </p>
        ) : splitting ? (
          <>
            <SplitPaymentFields
              lines={splitLines}
              onLinesChange={setSplitLines}
              status={payment}
              totalPaisa={total}
              idPrefix="renew"
              errors={state.fieldErrors?.splitPayments}
            />
            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto justify-self-start px-0 sm:col-span-2"
              onClick={() => {
                setSplit(false)
                if (payment === 'part') setPaid(rupees(splitPaid))
              }}
            >
              Use one method
            </Button>
          </>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <Label htmlFor="renew-paid">Paid now (NPR)</Label>
              <Input
                id="renew-paid"
                name="amountPaidPaisa"
                type="number"
                inputMode="decimal"
                min={0}
                step="1"
                readOnly={payment === 'full'}
                value={payment === 'full' ? (plan ? rupees(total) : '') : paid}
                onChange={(event) => setPaid(event.target.value)}
                placeholder="0"
              />
              <FieldError messages={state.fieldErrors?.amountPaidPaisa} />
            </div>

            <PaymentMethodFields
              idPrefix="renew"
              method={method}
              onMethodChange={setMethod}
              referenceRequired={paidPaisa > 0}
              fieldErrors={state.fieldErrors}
            />

            <Button
              type="button"
              variant="link"
              size="sm"
              className="h-auto justify-self-start px-0 sm:col-span-2"
              disabled={!plan}
              onClick={startSplitting}
            >
              Paid by two methods? Split it
            </Button>
          </>
        )}

        <div className="flex flex-col gap-2 sm:col-span-2">
          <Label htmlFor="renew-notes">Notes (optional)</Label>
          <Textarea id="renew-notes" name="notes" rows={2} maxLength={2000} />
          <FieldError messages={state.fieldErrors?.notes} />
        </div>
      </div>

      <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm">
        {plan ? (
          <>
            <div className="flex justify-between gap-3">
              <span className="min-w-0 break-words text-muted-foreground">
                {plan.name}
                {quote.rows
                  .filter((row) => row.chargedPaisa > 0)
                  .map((row) => ` + ${row.name.toLowerCase()} ${formatMoney(row.chargedPaisa)}`)
                  .join('')}
                {quote.rows
                  .filter((row) => row.waivedPaisa > 0)
                  .map((row) => ` · ${row.name.toLowerCase()} ${formatMoney(row.waivedPaisa)} off`)
                  .join('')}
                {discountPaisa > 0 ? ` − ${discount.label ?? 'discount'} ${formatMoney(discountPaisa)}` : ''}
              </span>
              <span className="shrink-0 font-medium">Total {formatMoney(total)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Due after payment</span>
              <span className={dueAfter > 0 ? 'font-semibold text-destructive' : 'font-medium'}>
                {formatMoney(dueAfter)}
              </span>
            </div>
          </>
        ) : (
          <span className="text-muted-foreground">Pick a plan to see the total.</span>
        )}
      </div>

      <div className="flex justify-end">
        <Button type="submit" disabled={pending || !plan}>
          {pending ? 'Saving...' : 'Sell membership'}
        </Button>
      </div>
    </form>
  )
}

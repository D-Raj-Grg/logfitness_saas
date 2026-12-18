'use client'

import { useEffect, useRef } from 'react'

import { FieldError } from '@/components/auth/auth-form-message'
import { PAYMENT_METHODS } from '@/components/memberships/payment-method-fields'
import type { PaymentStatus } from '@/components/memberships/payment-status-choice'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { formatMoney } from '@/lib/format'
import {
  PAYMENT_METHOD_LABELS,
  methodNeedsReference,
  type PaymentMethod,
} from '@/lib/members'
import { paisaOrZero, rupees } from '@/lib/plan-pricing'

/**
 * One sale paid by two methods: "Rs 4,000 cash and the rest by FonePay". Each
 * row becomes its own payments row in the sale RPC (`p_payments`), so the
 * drawer, the daily collection by method and the invoice all show both.
 *
 * Paid in full: the first row is the remainder of the total and is not typed --
 * the desk types the second amount and the first follows, the same way the
 * single "Paid now" box fills itself. Part paid: both are typed and together
 * must come to less than the total.
 *
 * Submitted as `splitPayment` = 'true' plus `split{0,1}Amount|Method|Reference`;
 * see readSplitPayments for the server side.
 */
export type SplitLine = { amount: string; method: PaymentMethod; reference: string }

/** Cash plus the QR is the common pair at the desk. */
export function otherMethod(first: PaymentMethod): PaymentMethod {
  return first === 'cash' ? 'fonepay' : 'cash'
}

export function startSplit(method: PaymentMethod): SplitLine[] {
  return [
    { amount: '', method, reference: '' },
    { amount: '', method: otherMethod(method), reference: '' },
  ]
}

/** The amounts as they will be sent: row one is derived when paid in full. */
export function splitAmounts(lines: SplitLine[], status: PaymentStatus, totalPaisa: number) {
  const second = paisaOrZero(lines[1].amount)
  const first = status === 'full' ? Math.max(totalPaisa - second, 0) : paisaOrZero(lines[0].amount)
  return [first, second] as const
}

/** What is wrong with the split, in words for the desk, or null. */
export function splitProblem(lines: SplitLine[], status: PaymentStatus, totalPaisa: number) {
  const [first, second] = splitAmounts(lines, status, totalPaisa)
  if (lines[0].method === lines[1].method) return 'Pick two different methods.'
  if (status === 'full') {
    if (second <= 0) return 'Enter the second amount.'
    if (first <= 0) return `The second amount must be less than the total, ${formatMoney(totalPaisa)}.`
    return null
  }
  if (first <= 0 || second <= 0) return 'Enter both amounts.'
  if (first + second >= totalPaisa) {
    return `That covers the whole ${formatMoney(totalPaisa)}. Choose Paid in full instead.`
  }
  return null
}

export function SplitPaymentFields({
  lines,
  onLinesChange,
  status,
  totalPaisa,
  idPrefix,
  errors,
}: {
  lines: SplitLine[]
  onLinesChange: (lines: SplitLine[]) => void
  status: Exclude<PaymentStatus, 'unpaid'>
  totalPaisa: number
  idPrefix: string
  /** The server's refusals for the split, if any. */
  errors?: string[]
}) {
  const amounts = splitAmounts(lines, status, totalPaisa)
  const problem = splitProblem(lines, status, totalPaisa)
  const paid = amounts[0] + amounts[1]

  // The browser's own validation blocks the submit while the split does not add
  // up, and points at the first amount with the same sentence shown below.
  const firstAmount = useRef<HTMLInputElement>(null)
  const secondAmount = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const target = status === 'full' ? secondAmount.current : firstAmount.current
    const other = status === 'full' ? firstAmount.current : secondAmount.current
    target?.setCustomValidity(problem ?? '')
    other?.setCustomValidity('')
  }, [problem, status])

  function update(index: number, patch: Partial<SplitLine>) {
    onLinesChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)))
  }

  return (
    <div className="flex flex-col gap-3 sm:col-span-2">
      <input type="hidden" name="splitPayment" value="true" />
      {lines.map((line, index) => {
        const derived = status === 'full' && index === 0
        const value = derived ? (amounts[0] > 0 ? rupees(amounts[0]) : '') : line.amount
        return (
          <div key={index} className="grid gap-2 sm:grid-cols-3">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${idPrefix}-split${index}-amount`}>
                {index === 0 ? 'Amount (NPR)' : 'Second amount (NPR)'}
              </Label>
              <Input
                ref={index === 0 ? firstAmount : secondAmount}
                id={`${idPrefix}-split${index}-amount`}
                name={`split${index}Amount`}
                inputMode="decimal"
                placeholder="0"
                readOnly={derived}
                value={value}
                onChange={(event) => update(index, { amount: event.target.value })}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${idPrefix}-split${index}-method`}>Method</Label>
              <Select
                value={line.method}
                onValueChange={(next) => update(index, { method: next as PaymentMethod })}
              >
                <SelectTrigger id={`${idPrefix}-split${index}-method`} className="w-full">
                  <SelectValue>{PAYMENT_METHOD_LABELS[line.method]}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {PAYMENT_METHODS.map((method) => (
                    <SelectItem key={method} value={method}>
                      {PAYMENT_METHOD_LABELS[method]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <input type="hidden" name={`split${index}Method`} value={line.method} />
            </div>
            {methodNeedsReference(line.method) ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${idPrefix}-split${index}-reference`}>Reference no.</Label>
                <Input
                  id={`${idPrefix}-split${index}-reference`}
                  name={`split${index}Reference`}
                  required
                  maxLength={120}
                  placeholder="Transaction ID"
                  value={line.reference}
                  onChange={(event) => update(index, { reference: event.target.value })}
                />
              </div>
            ) : null}
          </div>
        )
      })}

      <p
        className={problem ? 'text-sm text-destructive' : 'text-sm text-muted-foreground'}
        aria-live="polite"
      >
        {problem ??
          `${formatMoney(amounts[0])} ${PAYMENT_METHOD_LABELS[lines[0].method]} + ${formatMoney(amounts[1])} ${PAYMENT_METHOD_LABELS[lines[1].method]} = ${formatMoney(paid)}${
            status === 'full' ? ', the full amount.' : `. ${formatMoney(totalPaisa - paid)} still due.`
          }`}
      </p>
      <FieldError messages={errors} />
    </div>
  )
}

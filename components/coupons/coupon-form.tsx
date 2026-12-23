'use client'

import Link from 'next/link'
import { useActionState, useEffect, useRef, useState } from 'react'

import { createCoupon, updateCoupon, type CouponFormState } from '@/app/(app)/coupons/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { rulesFromDraft, type CouponDraft } from '@/components/coupons/coupon-draft'
import {
  audienceText,
  branchesText,
  couponSentence,
  days,
  discountText,
  plansText,
  type CouponNames,
} from '@/components/coupons/coupon-rules'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  COUPON_AUDIENCE_LABELS,
  type CouponAudience,
  type CouponKind,
} from '@/lib/coupons'
import { formatMoney } from '@/lib/format'
import { cn } from '@/lib/utils'

export type CouponFormOptions = {
  plans: {
    id: string
    name: string
    pricePaisa: number
    durationDays: number | null
    onSale: boolean
  }[]
  branches: { id: string; name: string }[]
  names: CouponNames
  /** True for a manager: "every branch" is the owner's to give. */
  mustPickBranch: boolean
}

type TextField = {
  [Key in keyof CouponDraft]: CouponDraft[Key] extends string
    ? string extends CouponDraft[Key]
      ? Key
      : never
    : never
}[keyof CouponDraft]

type PlanMode = CouponDraft['planMode']

const PRESSED =
  'aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:hover:bg-primary/90'

const KINDS: { value: CouponKind; label: string }[] = [
  { value: 'fixed', label: 'Fixed amount' },
  { value: 'percent', label: 'Percent' },
]

const PLAN_MODES: { value: PlanMode; label: string }[] = [
  { value: 'any', label: 'Any plan' },
  { value: 'chosen', label: 'Chosen plans' },
]

const AUDIENCES = (Object.keys(COUPON_AUDIENCE_LABELS) as CouponAudience[]).map((value) => ({
  value,
  label: COUPON_AUDIENCE_LABELS[value],
}))

const AUDIENCE_HINTS: Record<CouponAudience, string> = {
  anyone: 'New and old members alike.',
  new: 'People who have never had a plan here.',
  renewing: 'People who have had a plan here before, ended or still running.',
  expired:
    'Counted on the day they pay. Leave the second box empty, so a member who comes a few days after your message still gets it.',
}

export function CouponForm({
  initial,
  options,
  saved,
}: {
  initial: CouponDraft
  options: CouponFormOptions
  /** Set when an existing coupon is being edited. */
  saved?: { id: string; everUsed: boolean; uses: number }
}) {
  const [draft, setDraft] = useState(initial)
  const [state, formAction, pending] = useActionState<CouponFormState, FormData>(
    saved ? updateCoupon : createCoupon,
    {}
  )
  const formRef = useRef<HTMLFormElement>(null)
  const errors = state.fieldErrors
  const locked = saved?.everUsed ?? false

  // The form is taller than the screen and Save is always in view, so the field
  // that was refused may not be.
  useEffect(() => {
    if (state.fieldErrors) {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
    }
  }, [state])

  function set(changes: Partial<CouponDraft>) {
    setDraft((current) => ({ ...current, ...changes }))
  }

  function toggle(field: 'planIds' | 'branchIds', id: string, checked: boolean) {
    setDraft((current) => ({
      ...current,
      [field]: checked
        ? [...current[field], id]
        : current[field].filter((picked) => picked !== id),
    }))
  }

  const field = (name: TextField) => ({
    id: `coupon-${name}`,
    name,
    value: draft[name],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
      set({ [name]: event.target.value }),
    'aria-invalid': errors?.[name] ? true : undefined,
    'aria-describedby': `coupon-${name}-note`,
  })

  const rules = rulesFromDraft(draft)
  const sentence =
    draft.planMode === 'chosen' && draft.planIds.length === 0
      ? null
      : couponSentence(rules, options.names)

  // Nothing to choose with a single branch: an owner's coupon is for all of
  // them, and a manager's carries the one they have.
  const showBranches = options.branches.length > 1

  return (
    <form
      ref={formRef}
      action={formAction}
      noValidate
      className="flex flex-col gap-6 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start"
    >
      {saved ? <input type="hidden" name="couponId" value={saved.id} /> : null}
      {locked ? <input type="hidden" name="locked" value="true" /> : null}
      <input type="hidden" name="isActive" value={String(draft.isActive)} />

      <div className="flex min-w-0 flex-col gap-6">
        <Group title="Offer">
          {locked ? null : (
            <Field
              label="Code"
              name="code"
              errors={errors}
              hint="4 to 20 letters and digits. This is what the desk types."
            >
              <Input
                {...field('code')}
                onChange={(event) =>
                  set({ code: event.target.value.toUpperCase().replace(/\s/g, '') })
                }
                maxLength={20}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="DASHAIN20"
                className="font-mono sm:max-w-64"
              />
            </Field>
          )}

          <Field label="Name" name="name" errors={errors} hint="Only staff see this.">
            <Input {...field('name')} maxLength={80} placeholder="Dashain offer" />
          </Field>

          {locked ? (
            <LockedRules
              couponId={saved!.id}
              rows={[
                ['Code', <span key="code" className="font-mono">{draft.code}</span>],
                ['Discount', discountText(rules)],
                ['Who', audienceText(rules)],
                ['Plans', capital(plansText(rules, options.names))],
                ...(Object.keys(options.names.branches).length > 1
                  ? [['Branches', capital(branchesText(rules, options.names))] as const]
                  : []),
              ]}
            />
          ) : (
            <>
              <Choice
                label="Discount"
                name="kind"
                options={KINDS}
                value={draft.kind}
                onChange={(kind) => set({ kind })}
              />
              {draft.kind === 'fixed' ? (
                <Field
                  label="Amount off (NPR)"
                  name="amount"
                  errors={errors}
                  hint="Never more than the plan costs. Joining and card fees are not discounted."
                >
                  <Input {...field('amount')} inputMode="decimal" className="sm:max-w-40" />
                </Field>
              ) : (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Percent off" name="percent" errors={errors} hint="Of the plan price.">
                    <Input {...field('percent')} inputMode="numeric" maxLength={3} />
                  </Field>
                  <Field
                    label="At most (NPR, optional)"
                    name="maxDiscount"
                    errors={errors}
                    hint="Empty means no maximum."
                  >
                    <Input {...field('maxDiscount')} inputMode="decimal" />
                  </Field>
                </div>
              )}
            </>
          )}
        </Group>

        {locked ? null : (
          <>
            <Group title="Who">
              <Choice
                label="Who can use it"
                name="audience"
                options={AUDIENCES}
                value={draft.audience}
                onChange={(audience) => set({ audience })}
              />
              {draft.audience === 'expired' ? (
                <div className="flex flex-col gap-1.5">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <Label htmlFor="coupon-expiredMinDays">Expired for at least</Label>
                    <Input
                      {...field('expiredMinDays')}
                      aria-describedby="coupon-audience-note"
                      inputMode="numeric"
                      maxLength={4}
                      className="w-20"
                    />
                    <Label htmlFor="coupon-expiredMaxDays">and at most</Label>
                    <Input
                      {...field('expiredMaxDays')}
                      aria-describedby="coupon-audience-note"
                      inputMode="numeric"
                      maxLength={4}
                      className="w-20"
                    />
                    <span>days</span>
                  </div>
                  <FieldError messages={errors?.expiredMinDays ?? errors?.expiredMaxDays} />
                </div>
              ) : null}
              <p id="coupon-audience-note" className="text-xs text-muted-foreground">
                {AUDIENCE_HINTS[draft.audience]}
              </p>
            </Group>

            <Group title="Plans">
              <Choice
                label="Which plans"
                name="planMode"
                options={PLAN_MODES}
                value={draft.planMode}
                onChange={(planMode) => set({ planMode })}
              />
              {draft.planMode === 'chosen' ? (
                <div className="flex flex-col gap-2">
                  <CheckList
                    label="Plans"
                    items={options.plans.map((plan) => ({
                      id: plan.id,
                      name: plan.name,
                      detail: [
                        plan.pricePaisa ? formatMoney(plan.pricePaisa) : null,
                        plan.durationDays ? days(plan.durationDays) : null,
                        plan.onSale ? null : 'not on sale',
                      ]
                        .filter(Boolean)
                        .join(', '),
                    }))}
                    picked={draft.planIds}
                    invalid={Boolean(errors?.planIds)}
                    onToggle={(id, checked) => toggle('planIds', id, checked)}
                  />
                  {draft.planIds.map((id) => (
                    <input key={id} type="hidden" name="planIds" value={id} />
                  ))}
                  <FieldError messages={errors?.planIds} />
                </div>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Shortest plan (days, optional)"
                  name="minDurationDays"
                  errors={errors}
                  hint="180 means 6 months or longer."
                >
                  <Input {...field('minDurationDays')} inputMode="numeric" maxLength={4} />
                </Field>
                <Field
                  label="Lowest plan price (NPR, optional)"
                  name="minPrice"
                  errors={errors}
                  hint="Keeps it off day passes."
                >
                  <Input {...field('minPrice')} inputMode="decimal" />
                </Field>
              </div>
            </Group>

            {showBranches ? (
              <Group title="Branches">
                <p className="text-sm text-muted-foreground">
                  {options.mustPickBranch
                    ? 'Pick at least one of your branches.'
                    : 'Leave empty for every branch.'}
                </p>
                <CheckList
                  label="Branches"
                  items={options.branches}
                  picked={draft.branchIds}
                  invalid={Boolean(errors?.branchIds)}
                  onToggle={(id, checked) => toggle('branchIds', id, checked)}
                />
                <FieldError messages={errors?.branchIds} />
              </Group>
            ) : null}
            {draft.branchIds.map((id) => (
              <input key={id} type="hidden" name="branchIds" value={id} />
            ))}
          </>
        )}

        <Group title="Dates">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="First day" name="startsOn" errors={errors}>
              <Input {...field('startsOn')} type="date" />
            </Field>
            <Field
              label="Last day (optional)"
              name="endsOn"
              errors={errors}
              hint="It still works on this day. Empty means no last day."
            >
              <Input {...field('endsOn')} type="date" min={draft.startsOn || undefined} />
            </Field>
          </div>
        </Group>

        <Group title="Limits">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Uses per member"
              name="maxUsesPerMember"
              errors={errors}
              hint="Empty means no limit."
            >
              <Input {...field('maxUsesPerMember')} inputMode="numeric" maxLength={4} />
            </Field>
            <Field
              label="Uses in all"
              name="maxUses"
              errors={errors}
              hint={
                saved && saved.uses > 0
                  ? `Used ${saved.uses} so far. Empty means no limit.`
                  : 'Empty means no limit.'
              }
            >
              <Input {...field('maxUses')} inputMode="numeric" maxLength={7} />
            </Field>
          </div>
        </Group>

        {saved ? (
          <label className="flex items-start gap-3 text-sm" htmlFor="coupon-active">
            <Switch
              id="coupon-active"
              checked={draft.isActive}
              onCheckedChange={(isActive) => set({ isActive })}
            />
            <span>
              <span className="block font-medium">Switched on</span>
              <span className="block text-muted-foreground">
                Off stops new uses at once. Sales already made keep their discount.
              </span>
            </span>
          </label>
        ) : null}
      </div>

      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex flex-col gap-3 border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:top-6 lg:bottom-auto lg:m-0 lg:gap-4 lg:border-0 lg:p-0">
        <div className="flex flex-col gap-1 lg:rounded-xl lg:border lg:bg-muted/40 lg:p-4">
          <h2 className="text-sm font-medium max-lg:sr-only">In words</h2>
          <p
            aria-live="polite"
            className={cn('text-sm text-pretty lg:text-base', !sentence && 'text-muted-foreground')}
          >
            {sentence ??
              (discountText(rules)
                ? 'Pick at least one plan to read the coupon here in words.'
                : 'Type the discount to read the coupon here in words.')}
          </p>
        </div>
        <AuthFormMessage
          error={state.error ?? (errors ? 'Check the parts marked in red.' : undefined)}
        />
        <div className="flex gap-2">
          <Button type="submit" size="lg" className="flex-1" disabled={pending}>
            {pending ? 'Saving…' : saved ? 'Save coupon' : 'Create coupon'}
          </Button>
          <Link
            href={saved ? `/coupons/${saved.id}` : '/coupons'}
            className={cn(buttonVariants({ variant: 'outline', size: 'lg' }))}
          >
            Cancel
          </Link>
        </div>
      </div>
    </form>
  )
}

function capital(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle role="heading" aria-level={2}>
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  )
}

/** The error takes the hint's place, so both are what the input is described by. */
function Field({
  label,
  name,
  hint,
  errors,
  children,
}: {
  label: string
  name: TextField
  hint?: string
  errors: CouponFormState['fieldErrors']
  children: React.ReactNode
}) {
  const messages = errors?.[name]
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`coupon-${name}`}>{label}</Label>
      {children}
      <div id={`coupon-${name}-note`}>
        {messages ? (
          <FieldError messages={messages} />
        ) : hint ? (
          <p className="text-xs text-muted-foreground">{hint}</p>
        ) : null}
      </div>
    </div>
  )
}

function Choice<Value extends string>({
  label,
  name,
  options,
  value,
  onChange,
}: {
  label: string
  name: string
  options: { value: Value; label: string }[]
  value: Value
  onChange: (value: Value) => void
}) {
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <ToggleGroup
        variant="outline"
        size="sm"
        spacing={1}
        className="flex-wrap"
        aria-label={label}
        value={[value]}
        onValueChange={(values) => {
          // Pressing the picked one again keeps it.
          const next = values[0] as Value | undefined
          if (next) onChange(next)
        }}
      >
        {options.map((option) => (
          <ToggleGroupItem key={option.value} value={option.value} className={PRESSED}>
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </>
  )
}

function CheckList({
  label,
  items,
  picked,
  invalid,
  onToggle,
}: {
  label: string
  items: { id: string; name: string; detail?: string }[]
  picked: string[]
  invalid: boolean
  onToggle: (id: string, checked: boolean) => void
}) {
  return (
    <div role="group" aria-label={label} className="grid gap-x-4 gap-y-2.5 sm:grid-cols-2">
      {items.map((item) => (
        <label
          key={item.id}
          htmlFor={`coupon-pick-${item.id}`}
          className="flex items-start gap-2 text-sm"
        >
          <Checkbox
            id={`coupon-pick-${item.id}`}
            className="mt-0.5"
            checked={picked.includes(item.id)}
            aria-invalid={invalid || undefined}
            onCheckedChange={(checked) => onToggle(item.id, checked)}
          />
          <span className="min-w-0 break-words">
            {item.name}
            {item.detail ? (
              <span className="block text-xs text-muted-foreground tabular-nums">
                {item.detail}
              </span>
            ) : null}
          </span>
        </label>
      ))}
    </div>
  )
}

function LockedRules({
  couponId,
  rows,
}: {
  couponId: string
  rows: (readonly [string, React.ReactNode])[]
}) {
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-muted/40 p-3 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-muted-foreground">
        Members have used this coupon, so these stay as they are.{' '}
        <Link
          href={`/coupons/new?from=${couponId}`}
          className="text-foreground underline underline-offset-2"
        >
          Duplicate it
        </Link>{' '}
        to change them under a new code.
      </p>
    </div>
  )
}

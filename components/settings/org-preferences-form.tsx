'use client'

import { useActionState } from 'react'

import {
  updateOrgPreferences,
  type SettingsFormState,
} from '@/app/(app)/settings/actions'
import { AuthFormMessage, FieldError } from '@/components/auth/auth-form-message'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { Json } from '@/lib/types/database'
import { useSuccessToast } from '@/hooks/use-success-toast'

const DEFAULT_CANCELLATION_WINDOW_MINUTES = 120

function readSettings(settings: Json) {
  const bag =
    settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {}

  const window = bag.class_cancellation_window_minutes
  const locale = bag.notification_locale

  return {
    windowMinutes:
      typeof window === 'number' && Number.isInteger(window) && window >= 0
        ? window
        : DEFAULT_CANCELLATION_WINDOW_MINUTES,
    locale: locale === 'ne' ? 'ne' : 'en',
    // Off unless the owner turned it on.
    trackCheckOut: bag.track_check_out === true,
    // On unless the owner turned it off.
    freezeEnabled: bag.freeze_enabled !== false,
    // Off unless the owner turned it on.
    pinResetAutoSms: bag.pin_reset_auto_sms === true,
    balanceUrl: typeof bag.balance_url === 'string' ? bag.balance_url : '',
  }
}

export function OrgPreferencesForm({
  settings,
  defaultBalanceLink,
}: {
  settings: Json
  /** The console's own public balance page for this gym, used when balance_url is empty. */
  defaultBalanceLink: string
}) {
  const [state, formAction, pending] = useActionState<SettingsFormState, FormData>(
    updateOrgPreferences,
    {}
  )
  useSuccessToast(state)
  const current = readSettings(settings)

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <AuthFormMessage error={state.error} />

      <Card>
        <CardHeader>
          <CardTitle>Preferences</CardTitle>
          <CardDescription>
            How class cancellations are handled, which language automatic messages use,
            whether check-out is recorded, whether memberships can be frozen, whether a
            forgotten app PIN is texted automatically, and where the QR on a printed card
            points.
          </CardDescription>
        </CardHeader>

        <CardContent className="grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-2">
            <Label htmlFor="classCancellationWindowMinutes">
              Class cancellation window (minutes)
            </Label>
            <Input
              id="classCancellationWindowMinutes"
              name="classCancellationWindowMinutes"
              type="number"
              inputMode="numeric"
              min={0}
              max={10080}
              step={1}
              required
              defaultValue={current.windowMinutes}
            />
            <p className="text-xs text-muted-foreground">
              Members cannot cancel a booking this close to the class start. 0 to 10080.
            </p>
            <FieldError messages={state.fieldErrors?.classCancellationWindowMinutes} />
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="notificationLocale">Notification language</Label>
            <select
              id="notificationLocale"
              name="notificationLocale"
              defaultValue={current.locale}
              className="h-9 rounded-md border border-input bg-transparent px-3 text-sm"
            >
              <option value="en">English</option>
              <option value="ne">Nepali</option>
            </select>
            <FieldError messages={state.fieldErrors?.notificationLocale} />
          </div>

          <div className="flex flex-col gap-2 sm:col-span-2">
            <div className="flex items-start gap-3">
              <input
                id="trackCheckOut"
                name="trackCheckOut"
                type="checkbox"
                defaultChecked={current.trackCheckOut}
                className="mt-1 size-4 rounded border-input accent-primary"
              />
              <div className="flex flex-col gap-1">
                <Label htmlFor="trackCheckOut">Record when members leave (check-out)</Label>
                <p className="text-xs text-muted-foreground">
                  Turn this on only if your gym has a way to check people out, such as an exit
                  reader. While it is off, the Check out button, the &ldquo;In the gym now&rdquo;
                  list, and the Out and Duration columns are hidden, because without check-outs
                  everyone who came in would look like they never left. Visits are still recorded
                  either way.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:col-span-2">
            <div className="flex items-start gap-3">
              <input
                id="freezeEnabled"
                name="freezeEnabled"
                type="checkbox"
                defaultChecked={current.freezeEnabled}
                className="mt-1 size-4 rounded border-input accent-primary"
              />
              <div className="flex flex-col gap-1">
                <Label htmlFor="freezeEnabled">Allow freezing memberships</Label>
                <p className="text-xs text-muted-foreground">
                  A freeze pauses a membership for 7 days and adds those days to its end date.
                  Turn this off to remove the Freeze button. Freezes already running still end
                  on their resume date.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:col-span-2">
            <div className="flex items-start gap-3">
              <input
                id="pinResetAutoSms"
                name="pinResetAutoSms"
                type="checkbox"
                defaultChecked={current.pinResetAutoSms}
                className="mt-1 size-4 rounded border-input accent-primary"
              />
              <div className="flex flex-col gap-1">
                <Label htmlFor="pinResetAutoSms">
                  Auto-send a new PIN by SMS when a member asks
                </Label>
                <p className="text-xs text-muted-foreground">
                  Uses your SIM or SMS gateway. The PIN goes only to the phone on the
                  member&apos;s record, at most once a day per member. Off: requests wait for
                  the desk.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-2 sm:col-span-2">
            <Label htmlFor="balanceUrl">Card balance link</Label>
            <Input
              id="balanceUrl"
              name="balanceUrl"
              type="url"
              inputMode="url"
              autoComplete="off"
              maxLength={200}
              placeholder="https://lordofgyms.com/balance"
              defaultValue={current.balanceUrl}
            />
            <p className="text-xs text-muted-foreground">
              Where the QR on a printed card points, e.g. https://lordofgyms.com/balance. Each
              card&apos;s own random code is added to it as <code>?c=0004_k3x9q2mf</code>, so
              a card number on its own opens nothing. Leave empty to use this
              console&apos;s own balance page:{' '}
              <code className="break-all">{defaultBalanceLink}</code>
            </p>
            <FieldError messages={state.fieldErrors?.balanceUrl} />
          </div>
        </CardContent>
      </Card>

      <div>
        <Button type="submit" disabled={pending}>
          {pending ? 'Saving...' : 'Save preferences'}
        </Button>
      </div>
    </form>
  )
}

/**
 * A send error in words the desk can act on. `last_error` holds whatever the
 * modem, gateway or database said ("+CMS ERROR: 38"); keep that raw text in a
 * `title` beside this. First match wins, so the specific causes come before
 * the "gave up" wrappers that carry them.
 */
const RULES: [RegExp, string][] = [
  [/opted out/i, 'The member has opted out of messages.'],
  [/credit balance|insufficient (credit|balance)/i, 'The SMS account is out of credit.'],
  [/no usable (sms|email) address/i, 'No usable phone number or email on the record.'],
  [
    /invalid (phone )?number|invalid phone|not a valid phone|unassigned|\+CMS ERROR:\s*1(?!\d)/i,
    'The phone number is not valid. Check it on the member’s record.',
  ],
  [/barred|\+CMS ERROR:\s*21(?!\d)/i, 'The network refused this number.'],
  [
    /\+CMS ERROR:\s*(38|41|42|47)(?!\d)|network out of order|temporary failure|congestion|SIM paused/i,
    'The mobile network refused it. Try again later.',
  ],
  [
    /SIM offline|SIM modem did not report|not inserted|\+CMS ERROR:\s*(310|331)(?!\d)|no network service/i,
    'The gym’s SMS phone was offline or had no signal.',
  ],
  [/no gateway response/i, 'No reply from the sending service. It may not have gone.'],
  [/no gateway/i, 'SMS or email sending is not set up.'],
  [/not delivered/i, 'The network could not deliver it to the phone.'],
  [/cancelled/i, 'Cancelled before it was sent.'],
  [/\+CM[SE] ERROR|timeout|no carrier|no \+CMGS|no > prompt/i, 'The SMS could not be sent.'],
  [/gave up/i, 'Gave up after repeated tries.'],
]

export function plainSendError(raw: string | null | undefined): string | null {
  const text = raw?.trim()
  if (!text) return null
  return RULES.find(([pattern]) => pattern.test(text))?.[1] ?? text
}

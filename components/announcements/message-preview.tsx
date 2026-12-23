const SAMPLE_NAME = 'Sample Member'

/**
 * Fills the message in the way `render_notification_template` does: the values
 * one after another, then anything left in {{braces}} dropped and runs of
 * spaces closed up. A preview only -- the database writes the real one.
 */
function fillIn(body: string, values: [key: string, value: string][]) {
  return values
    .reduce((text, [key, value]) => text.replaceAll(`{{${key}}}`, () => value), body)
    .replace(/\{\{[a-z_]+\}\}/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
}

/** The message as it lands on a phone, with sample values filled in. */
export function MessagePreview({
  title,
  body,
  gymName,
  branchName,
}: {
  title: string
  body: string
  gymName: string
  branchName: string
}) {
  // In the order the database goes through them (jsonb keys: shortest first),
  // which only shows when a title holds a placeholder of its own.
  const text = fillIn(body, [
    ['name', SAMPLE_NAME],
    ['title', title.trim()],
    ['gym_name', gymName],
    ['branch_name', branchName],
    ['member_name', SAMPLE_NAME],
    ['visitor_name', SAMPLE_NAME],
  ])

  return (
    <section
      aria-label="Preview"
      className="flex flex-col gap-3 rounded-xl border bg-background p-3"
    >
      <div className="flex items-baseline justify-between gap-2 border-b pb-2">
        <h2 className="text-sm font-medium">Preview</h2>
        <span className="text-xs text-muted-foreground">Text message</span>
      </div>
      {text ? (
        <p className="max-h-60 w-fit max-w-[90%] overflow-y-auto rounded-2xl rounded-bl-sm bg-muted px-3 py-2 text-sm break-words whitespace-pre-wrap">
          {text}
        </p>
      ) : (
        <p className="py-2 text-sm text-muted-foreground">
          Your message shows here as you write it.
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        “{SAMPLE_NAME}” stands in for each person’s own name.
      </p>
    </section>
  )
}

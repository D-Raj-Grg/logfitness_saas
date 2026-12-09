/**
 * Put a {{placeholder}} into text at the cursor with a space on each side
 * unless one is already there, so it never glues onto a word -- the database
 * refuses an invite whose {{pin}} touches a letter, digit or other placeholder.
 */
export function insertPlaceholder(text: string, token: string, start = text.length, end = start) {
  const before = text.slice(0, start)
  const after = text.slice(end)
  const lead = before === '' || /\s$/.test(before) ? '' : ' '
  const trail = after === '' || /^\s/.test(after) ? '' : ' '
  const inserted = `${lead}${token}${trail}`
  return { text: before + inserted + after, cursor: before.length + inserted.length }
}

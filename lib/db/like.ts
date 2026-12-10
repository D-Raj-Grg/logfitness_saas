/**
 * Typed search text inside an ILIKE pattern, taken literally. Without this `%`
 * and `_` are wildcards. A NUL (`?q=%00`) is dropped: Postgres refuses it.
 */
export function escapeLike(term: string) {
  return term.replaceAll('\u0000', '').replace(/[\\%_]/g, '\\$&')
}

/**
 * An ILIKE operand for a PostgREST `or()` string. Quoted, so `, ( ) " .` are
 * part of the value and cannot add conditions of their own. PostgREST reads `*`
 * as `%` even when quoted, so it is matched as "any one character".
 */
export function orIlike(term: string, match: 'contains' | 'starts') {
  const literal = escapeLike(term).replaceAll('*', '_')
  const pattern = match === 'contains' ? `%${literal}%` : `${literal}%`
  return `"${pattern.replace(/[\\"]/g, '\\$&')}"`
}

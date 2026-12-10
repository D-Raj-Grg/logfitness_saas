export type Outcome<T> = { ok: true; data: T } | { ok: false }

/**
 * One request at a time, newest term wins. Server actions run one after another
 * in Next, so firing on every pause would queue stale searches in front of the
 * one the desk is waiting for.
 */
export function latestOnly<T>(
  run: (term: string) => Promise<T>,
  onDone: (term: string, outcome: Outcome<T>) => void
) {
  let wanted: string | null = null
  let busy = false

  async function pump() {
    busy = true
    while (wanted !== null) {
      const term = wanted
      let outcome: Outcome<T>
      try {
        outcome = { ok: true, data: await run(term) }
      } catch {
        outcome = { ok: false }
      }
      if (wanted === term) wanted = null
      onDone(term, outcome)
    }
    busy = false
  }

  return (term: string) => {
    wanted = term
    if (!busy) void pump()
  }
}

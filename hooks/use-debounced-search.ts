'use client'

import { useEffect, useRef, useState } from 'react'

import { latestOnly, type Outcome } from '@/lib/search/latest-only'

/**
 * Type-ahead against a server action: waits for a pause, never has more than one
 * request out, and only ever shows the answer for the text on screen.
 *
 * `loading` is true from the first keystroke until that answer lands, so the
 * list can show a skeleton instead of the previous term's rows.
 */
export function useDebouncedSearch<T>(
  search: (term: string) => Promise<T>,
  {
    delay = 250,
    minLength = 2,
    accepts,
  }: { delay?: number; minLength?: number; accepts?: (term: string) => boolean } = {}
) {
  const [term, setTerm] = useState('')
  const [answer, setAnswer] = useState<{ term: string; outcome: Outcome<T> } | null>(null)

  const [round, setRound] = useState(0)

  const cleaned = term.trim()
  const searchable = cleaned.length >= minLength && (accepts?.(cleaned) ?? true)
  const current = searchable && answer?.term === cleaned ? answer.outcome : null

  const searchRef = useRef(search)
  const send = useRef<((term: string) => void) | null>(null)
  useEffect(() => {
    searchRef.current = search
  })

  useEffect(() => {
    if (!searchable) return
    send.current ??= latestOnly(
      (next) => searchRef.current(next),
      (done, outcome) => setAnswer({ term: done, outcome })
    )
    const timer = setTimeout(() => send.current?.(cleaned), delay)
    return () => clearTimeout(timer)
  }, [cleaned, searchable, delay, round])

  function reset() {
    setTerm('')
    setAnswer(null)
  }

  return {
    term,
    setTerm,
    reset,
    searchable,
    loading: searchable && current === null,
    results: current?.ok ? current.data : null,
    failed: current?.ok === false,
    /** Forget the cached answer and ask for the same text again. */
    refresh() {
      setAnswer(null)
      setRound((value) => value + 1)
    },
  }
}

'use client'

import { Search } from 'lucide-react'
import { useRouter } from 'next/navigation'

import { Input } from '@/components/ui/input'

/** Name or part of a number; submits to ?q= so the server filters the list. */
export function ConversationSearch({ q, activeMsisdn }: { q: string; activeMsisdn: string | null }) {
  const router = useRouter()

  return (
    <form
      role="search"
      className="relative"
      onSubmit={(event) => {
        event.preventDefault()
        const value = String(new FormData(event.currentTarget).get('q') ?? '').trim()
        const params = new URLSearchParams()
        if (activeMsisdn) params.set('n', activeMsisdn)
        if (value) params.set('q', value)
        const query = params.toString()
        router.push(query ? `/phone?${query}` : '/phone', { scroll: false })
      }}
    >
      <label htmlFor="phone-search" className="sr-only">
        Search conversations
      </label>
      <Search
        aria-hidden
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        id="phone-search"
        name="q"
        type="search"
        defaultValue={q}
        placeholder="Name or number"
        className="pl-9"
        autoComplete="off"
      />
    </form>
  )
}

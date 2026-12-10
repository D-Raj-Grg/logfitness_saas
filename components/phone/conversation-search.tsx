import { SearchBox } from '@/components/app/url-search'

/** Name or part of a number; ?q= filters the list and keeps the open thread. */
export function ConversationSearch({ q }: { q: string }) {
  return (
    <SearchBox
      id="phone-search"
      q={q}
      label="Search conversations"
      hideLabel
      placeholder="Name or number"
      // phoneQuerySchema drops anything longer.
      maxLength={60}
      className="min-w-0"
    />
  )
}

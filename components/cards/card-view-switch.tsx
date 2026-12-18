'use client'

import Link from 'next/link'
import { useOptimistic } from 'react'

import { usePendingNav } from '@/components/app/pending-nav'
import { Spinner } from '@/components/app/spinner'
import { cn } from '@/lib/utils'

type CardView = 'stock' | 'in-use'

const VIEWS: { value: CardView; label: string; href: string }[] = [
  { value: 'in-use', label: 'Cards in use', href: '/cards?view=in-use' },
  { value: 'stock', label: 'Printed stock', href: '/cards' },
]

/**
 * The two card lists. Real links (prefetched, and a middle-click still opens a
 * tab), but a plain click runs in the page's <PendingNavScope>: the pill moves on the click
 * and the list below turns to its skeleton until the server answers.
 */
export function CardViewSwitch({ view }: { view: CardView }) {
  const { pending, navigate } = usePendingNav()
  const [shown, setShown] = useOptimistic(view)

  return (
    <div className="flex items-center gap-3">
      <nav aria-label="Card views" className="flex w-max gap-1 rounded-full bg-muted p-1">
        {VIEWS.map((item) => (
          <Link
            key={item.value}
            href={item.href}
            scroll={false}
            aria-current={shown === item.value ? 'page' : undefined}
            // Only for a plain click: a modified click opens a tab as usual.
            onNavigate={(event) => {
              event.preventDefault()
              if (item.value === shown) return
              navigate(item.href, { optimistic: () => setShown(item.value) })
            }}
            className={cn(
              'rounded-full px-4 py-1.5 text-sm transition-colors',
              shown === item.value
                ? 'bg-background font-medium shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {pending ? <Spinner label="Loading" /> : null}
    </div>
  )
}

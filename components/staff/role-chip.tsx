import { cn } from '@/lib/utils'

import { roleColor } from '@/components/staff/role-types'

/** A role's name on its colour. Plain markup, so Server and Client Components can both use it. */
export function RoleChip({
  name,
  color,
  className,
}: {
  name: string
  color: string
  className?: string
}) {
  const palette = roleColor(color)
  return (
    <span
      className={cn(
        'inline-flex h-5 max-w-full items-center gap-1.5 rounded-3xl px-2 text-xs font-medium whitespace-nowrap',
        palette.chip,
        className
      )}
    >
      <span className={cn('size-1.5 shrink-0 rounded-full', palette.dot)} aria-hidden />
      <span className="truncate">{name}</span>
    </span>
  )
}
